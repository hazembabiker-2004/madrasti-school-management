// Persisted write queue for the operations the app already performs:
// saving an attendance register, closing it, and notification state.
// When the network fails, the operation is stored under its
// user+organization scope and replayed when connectivity returns.
//
// Rules, deliberately explicit:
// - A newer save of the same register replaces the queued marks in place
//   (coalesce): only the latest كشف is ever sent, at its original queue
//   position, so a queued close still happens after it. A save that
//   arrives while its twin is actually being sent becomes a new
//   operation behind it — merging into an in-flight operation and then
//   deleting it on success would silently lose the newer marks.
// - Notification state merges field-wise, but never across a queued
//   mark-all-read (in either direction): merging across it would replay
//   the user's actions in the wrong order and reverse their last intent.
// - A close is never sent while any save of the same session is still
//   unsent — pending, backing off, failed, or conflicted. Closing a
//   register whose marks were rejected would seal it without them.
//   The one exception is a rested save superseded by a newer queued
//   save of the same session: the newer marks are the user's intent
//   wholesale, so the older rested twin is dropped (as on the conflict
//   path) instead of blocking the close forever or being resent by an
//   explicit retry after the newer marks. A rested save with no newer
//   twin still blocks the close until retried or discarded.
// - One close per session: a repeated close coalesces with the queued
//   one even across an intervening save (the close waits for every
//   save of the session wherever it sits, so merging cannot seal
//   unsent marks), and duplicate closes already persisted collapse to
//   one on load.
// - A server rejection (not a transport failure) stops that operation
//   as "conflict" — visible, kept, never retried automatically. The
//   server is the authority; replaying a rejected write cannot fix it.
// - Transport failures retry with exponential backoff up to a cap, then
//   rest as "failed" — visible and kept, never silently deleted. Only an
//   explicit retry or discard by the user resolves them.
// - A pending operation whose intent is older than MAX_QUEUE_AGE_MS
//   expires the same way: it rests as "failed" with an expiry note,
//   visible and kept, and is never replayed automatically. Replaying a
//   week-old register close or mark-all-read under today's session
//   would act on a world the user no longer sees; an explicit retry is
//   a fresh authorization and restarts the window. markAllRead also
//   carries the cutoff time of the user's action, so even a prompt
//   replay can never mark notifications created after that action.
// - Corrupt or invalid stored entries are quarantined under a `.corrupt`
//   sibling key and counted visibly — never silently overwritten, never
//   executed. Only an explicit discard removes the quarantine.
// - Retention is bounded: operations older than QUEUE_TTL_MS are never
//   replayed (they move to quarantine), and quarantine entries expire
//   after QUARANTINE_TTL_MS.
// - A queue is only ever flushed under the exact scope that created it:
//   flushing checks the current scope before every operation, and the
//   executor re-checks it around the actual send (offline-store/api).
// - Enqueue/counts never wait for network execution: the internal chain
//   is held only for short load-modify-save sections, never while an
//   operation is being sent.

import type { Mark } from "./logic";
import {
  describeError,
  encodeSegment,
  isNetworkError,
  QueueFullError,
  ScopeChangedError,
  utf8Bytes,
  type OfflineScope,
} from "./offline-core";
import type { KeyValueStore } from "./secure-storage";

export type QueuedOpKind =
  "saveRegister" | "closeRegister" | "setNotificationState" | "markAllRead";

export type QueuedOpPayload =
  | { kind: "saveRegister"; sessionId: string; marks: Mark[] }
  | { kind: "closeRegister"; sessionId: string }
  | {
      kind: "setNotificationState";
      notificationId: string;
      read: boolean | null;
      archived: boolean | null;
    }
  | {
      kind: "markAllRead";
      /**
       * Epoch ms of the user's action. Replay marks only notifications
       * created at or before this instant — never ones that arrived
       * while the operation sat in the queue. Filled by enqueue when
       * the caller omits it; legacy stored ops normalize to createdAt.
       */
      cutoffAt?: number;
    };

export type QueuedOpStatus = "pending" | "failed" | "conflict";

export type QueuedOp = {
  id: string;
  userId: string;
  orgId: string;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: QueuedOpStatus;
  lastError: string | null;
  payload: QueuedOpPayload;
};

export type QueueLimits = {
  maxOps: number;
  maxAttempts: number;
  backoffBaseMs: number;
  backoffCapMs: number;
  /** Total UTF-8 bytes of this scope's persisted queue. */
  maxBytes?: number;
  /** Total UTF-8 bytes of every scope's queue on the device. */
  globalMaxBytes?: number;
  /** Pending intent older than this rests as failed instead of replaying. */
  maxAgeMs?: number;
};

/** One week: past this, queued intent needs explicit re-authorization. */
export const MAX_QUEUE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const DEFAULT_QUEUE_LIMITS: QueueLimits = {
  maxOps: 200,
  // Generous on purpose: with the backoff below, an operation retries
  // for roughly eight hours of app-open time before resting as failed,
  // so an ordinary long outage never burns the budget. (Backgrounded
  // apps do not run timers, so real elapsed time is far longer.)
  maxAttempts: 24,
  backoffBaseMs: 15_000,
  backoffCapMs: 1_800_000,
  maxBytes: 4_000_000,
  globalMaxBytes: 8_000_000,
  maxAgeMs: MAX_QUEUE_AGE_MS,
};

const QUARANTINE_MAX_ENTRIES = 50;
/**
 * Sanity bound for a stored nextAttemptAt. Legitimate backoff never
 * exceeds backoffCapMs (30 minutes by default) from the failure, so a
 * retry scheduled more than a day ahead can only be corruption, clock
 * tampering, or a forged entry that would block its session's close
 * for years with no retry path. Such entries are quarantined visibly,
 * never executed and never silently corrected.
 */
export const MAX_NEXT_ATTEMPT_AHEAD_MS = 24 * 60 * 60 * 1000;
const QUARANTINE_MAX_BYTES = 1_000_000;
/**
 * Retention bound for queued writes: an operation older than this is
 * never replayed (a month-old attendance كشف landing silently is a
 * data-integrity hazard, and the payload is personal data at rest).
 * Expired operations move to the visible quarantine instead of being
 * deleted silently, and quarantine entries themselves expire after
 * QUARANTINE_TTL_MS. Explicit discard remains available sooner.
 */
export const QUEUE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const QUARANTINE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Delay before retry number `attempts` (1-based), capped. */
export function backoffMs(attempts: number, limits: QueueLimits = DEFAULT_QUEUE_LIMITS): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(limits.backoffCapMs, limits.backoffBaseMs * 2 ** exponent);
}

/** Identity an operation coalesces under. */
export function coalesceKey(payload: QueuedOpPayload): string {
  switch (payload.kind) {
    case "saveRegister":
      return `saveRegister:${payload.sessionId}`;
    case "closeRegister":
      return `closeRegister:${payload.sessionId}`;
    case "setNotificationState":
      return `setNotificationState:${payload.notificationId}`;
    case "markAllRead":
      return "markAllRead";
  }
}

function mergePayload(existing: QueuedOpPayload, next: QueuedOpPayload): QueuedOpPayload {
  if (existing.kind === "setNotificationState" && next.kind === "setNotificationState") {
    return {
      kind: "setNotificationState",
      notificationId: next.notificationId,
      read: next.read ?? existing.read,
      archived: next.archived ?? existing.archived,
    };
  }
  // Attendance: the newest marks replace the queued ones wholesale —
  // the register is one كشف, not a stream of edits to reconcile.
  return next;
}

const QUEUE_PREFIX = "madrasti.offline.v1.queue.";

function queueKey(scope: OfflineScope): string {
  return `${QUEUE_PREFIX}${encodeSegment(scope.userId)}.${encodeSegment(scope.orgId)}`;
}

// ------------------------------------------------------------ validation

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

const MARK_STATUSES = new Set(["present", "absent", "late", "excused"]);

function validPayload(value: unknown): QueuedOpPayload | null {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case "saveRegister": {
      if (!isId(value.sessionId) || !Array.isArray(value.marks) || value.marks.length > 10_000) {
        return null;
      }
      const marks: Mark[] = [];
      for (const mark of value.marks) {
        if (
          !isRecord(mark) ||
          !isId(mark.studentId) ||
          !(mark.status === null || MARK_STATUSES.has(mark.status as string)) ||
          typeof mark.minutesLate !== "string" ||
          mark.minutesLate.length > 10
        ) {
          return null;
        }
        marks.push({
          studentId: mark.studentId,
          status: mark.status as Mark["status"],
          minutesLate: mark.minutesLate,
        });
      }
      return { kind: "saveRegister", sessionId: value.sessionId, marks };
    }
    case "closeRegister":
      return isId(value.sessionId) ? { kind: "closeRegister", sessionId: value.sessionId } : null;
    case "setNotificationState":
      return isId(value.notificationId) &&
        (typeof value.read === "boolean" || value.read === null) &&
        (typeof value.archived === "boolean" || value.archived === null)
        ? {
            kind: "setNotificationState",
            notificationId: value.notificationId,
            read: value.read,
            archived: value.archived,
          }
        : null;
    case "markAllRead":
      return value.cutoffAt === undefined || isTimestamp(value.cutoffAt)
        ? { kind: "markAllRead", cutoffAt: value.cutoffAt as number | undefined }
        : null;
    default:
      // Unknown kinds are never executed and never counted as sent.
      return null;
  }
}

/**
 * Full structural validation of a stored operation, normalized to the
 * known fields. Returns null for anything malformed — the caller
 * quarantines it visibly instead of executing or silently dropping it.
 */
function validOp(
  value: unknown,
  scope: OfflineScope,
  at: number,
  maxAttempts: number,
): QueuedOp | null {
  if (!isRecord(value)) return null;
  const payload = validPayload(value.payload);
  if (
    !payload ||
    !isId(value.id) ||
    value.userId !== scope.userId ||
    value.orgId !== scope.orgId ||
    !isTimestamp(value.createdAt) ||
    value.createdAt > at + CLOCK_SKEW_MS ||
    !isTimestamp(value.updatedAt) ||
    value.updatedAt > at + CLOCK_SKEW_MS ||
    !isTimestamp(value.nextAttemptAt) ||
    value.nextAttemptAt > at + MAX_NEXT_ATTEMPT_AHEAD_MS ||
    typeof value.attempts !== "number" ||
    !Number.isInteger(value.attempts) ||
    value.attempts < 0 ||
    // Legitimate attempts never pass the retry budget: reaching it
    // rests the operation as failed, and reviving resets the count.
    // Anything above it is forged/corrupt and is quarantined.
    value.attempts > maxAttempts ||
    (value.status !== "pending" && value.status !== "failed" && value.status !== "conflict") ||
    !(typeof value.lastError === "string" || value.lastError === null)
  ) {
    return null;
  }
  if (payload.kind === "markAllRead") {
    // Legacy ops predate the cutoff: their creation time is the action
    // time. A cutoff past creation (forged/clock jump) clamps back to
    // creation so replay can never swallow later notifications.
    const createdAt = value.createdAt as number;
    payload.cutoffAt = Math.min(payload.cutoffAt ?? createdAt, createdAt + CLOCK_SKEW_MS);
  }
  return {
    id: value.id,
    userId: scope.userId,
    orgId: scope.orgId,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    attempts: value.attempts,
    nextAttemptAt: value.nextAttemptAt,
    status: value.status,
    lastError: typeof value.lastError === "string" ? value.lastError.slice(0, 200) : null,
    payload,
  };
}

/** Structurally an operation, but sealed to a different user/org. */
function isForeignOp(value: unknown, scope: OfflineScope): boolean {
  return (
    isRecord(value) &&
    typeof value.userId === "string" &&
    typeof value.orgId === "string" &&
    (value.userId !== scope.userId || value.orgId !== scope.orgId)
  );
}

export type FlushSummary = {
  sent: number;
  conflicted: number;
  /** True when flushing stopped because the transport is still down. */
  stoppedOffline: boolean;
  /** True when flushing stopped because the signed-in scope changed. */
  stoppedScopeChange: boolean;
  remaining: number;
};

export type QueueCounts = { pending: number; failed: number; conflict: number; corrupt: number };

let idCounter = 0;
function newOpId(now: number): string {
  idCounter += 1;
  return `op-${now.toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * One scope's persisted queue. Every mutation is written through to the
 * store before returning, and flushing persists after each operation, so
 * killing the app mid-sync loses nothing and resends nothing already
 * acknowledged. Short mutations serialize on an internal chain; network
 * execution happens outside it, so enqueueing during a long flush is
 * immediate. One instance per scope is the contract (offline-store's
 * queue map guarantees it in the app).
 */
export function createOfflineQueue(
  store: KeyValueStore,
  scope: OfflineScope,
  limits: QueueLimits = DEFAULT_QUEUE_LIMITS,
  now: () => number = Date.now,
) {
  const maxBytes = limits.maxBytes ?? DEFAULT_QUEUE_LIMITS.maxBytes ?? 4_000_000;
  const globalMaxBytes = limits.globalMaxBytes ?? DEFAULT_QUEUE_LIMITS.globalMaxBytes ?? 8_000_000;
  let chain: Promise<unknown> = Promise.resolve();
  const inFlight = new Set<string>();
  let flushPromise: Promise<FlushSummary> | null = null;

  function serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = chain.then(work, work);
    chain = run.catch(() => undefined);
    return run;
  }

  function quarantineKey(): string {
    return `${queueKey(scope)}.corrupt`;
  }

  async function readQuarantine(): Promise<{ at: number; raw: unknown }[]> {
    const raw = await store.getItem(quarantineKey()).catch(() => null);
    if (raw === null) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const entries = parsed.filter(
          (entry): entry is { at: number; raw: unknown } =>
            isRecord(entry) && typeof entry.at === "number" && "raw" in entry,
        );
        // Quarantine TTL: expired entries are deleted, not kept
        // forever. at=0 is the corrupt-quarantine sentinel below and
        // legacy entries without a real stamp; those are kept until
        // explicit discard rather than vanishing uncounted.
        const kept = entries.filter(
          (entry) => entry.at === 0 || entry.at > now() - QUARANTINE_TTL_MS,
        );
        if (kept.length !== entries.length) {
          if (kept.length === 0) await store.removeItem(quarantineKey()).catch(() => undefined);
          else await store.setItem(quarantineKey(), JSON.stringify(kept)).catch(() => undefined);
        }
        return kept;
      }
    } catch {
      // The quarantine itself is corrupt: count it as one visible item.
    }
    return [{ at: 0, raw }];
  }

  /**
   * Preserve corrupt bytes before the queue key is rewritten. Throws if
   * the quarantine cannot be written, so the original bytes stay put
   * and the failure is visible instead of a silent overwrite.
   */
  async function quarantine(items: unknown[]): Promise<void> {
    if (items.length === 0) return;
    const entries = await readQuarantine();
    for (const raw of items) entries.push({ at: now(), raw });
    // Bounded so corruption cannot fill the device; the newest entries
    // (the ones a user might still recover) are kept, and the count
    // stays visible in the banner until explicitly discarded.
    while (
      entries.length > 1 &&
      (entries.length > QUARANTINE_MAX_ENTRIES ||
        utf8Bytes(JSON.stringify(entries)) > QUARANTINE_MAX_BYTES)
    ) {
      entries.shift();
    }
    await store.setItem(quarantineKey(), JSON.stringify(entries));
  }

  async function save(ops: QueuedOp[]): Promise<void> {
    if (ops.length === 0) await store.removeItem(queueKey(scope));
    else await store.setItem(queueKey(scope), JSON.stringify(ops));
  }

  /**
   * Drop operations a newer queued intent has superseded, so they can
   * neither block a close forever nor be resent after newer marks:
   * - a rested (failed/conflict) save with a later pending/failed save
   *   of the same session — the newer marks replace it wholesale;
   * - duplicate closes of one session collapse to one (the earliest
   *   due pending close, else the latest rested one). Closes of a
   *   session with a close currently being sent are all kept: a close
   *   queued during that send, behind a newer save, is still needed
   *   after the save, and the sent outcome cleans up true duplicates.
   * A rested save with no newer twin is untouched and still blocks.
   */
  function pruneSuperseded(ops: QueuedOp[]): QueuedOp[] {
    const keepClose = new Map<string, string>();
    const inFlightCloseSessions = new Set<string>();
    for (const op of ops) {
      if (op.payload.kind !== "closeRegister") continue;
      if (inFlight.has(op.id)) inFlightCloseSessions.add(op.payload.sessionId);
    }
    for (const op of ops) {
      if (op.payload.kind !== "closeRegister") continue;
      const sessionId = op.payload.sessionId;
      const keptId = keepClose.get(sessionId);
      const kept = keptId ? ops.find((entry) => entry.id === keptId) : undefined;
      if (!kept) {
        keepClose.set(sessionId, op.id);
      } else if (kept.status !== "pending" && op.status === "pending") {
        keepClose.set(sessionId, op.id);
      } else if (
        kept.status === "pending" &&
        op.status === "pending" &&
        op.nextAttemptAt < kept.nextAttemptAt
      ) {
        keepClose.set(sessionId, op.id);
      } else if (kept.status !== "pending" && op.status !== "pending") {
        keepClose.set(sessionId, op.id);
      }
    }
    return ops.filter((op, index) => {
      if (op.payload.kind === "closeRegister") {
        const sessionId = op.payload.sessionId;
        return inFlightCloseSessions.has(sessionId) || keepClose.get(sessionId) === op.id;
      }
      if (op.payload.kind === "saveRegister" && op.status !== "pending") {
        const sessionId = op.payload.sessionId;
        const superseded = ops.some(
          (entry, entryIndex) =>
            entryIndex > index &&
            entry.status !== "conflict" &&
            entry.payload.kind === "saveRegister" &&
            entry.payload.sessionId === sessionId,
        );
        if (superseded) return false;
      }
      return true;
    });
  }

  /**
   * Load and validate. Invalid entries are quarantined (visible count),
   * foreign-scope entries are dropped without quarantine (their owner's
   * original lives under their own key; copying them here would retain
   * another user's data under this scope), and the cleaned queue is
   * written back only after quarantine succeeded.
   */
  async function load(): Promise<QueuedOp[]> {
    const raw = await store.getItem(queueKey(scope));
    if (raw === null) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    if (!Array.isArray(parsed)) {
      await quarantine([raw]);
      await save([]);
      return [];
    }
    const ops: QueuedOp[] = [];
    const corrupt: unknown[] = [];
    const seenIds = new Set<string>();
    let droppedForeign = false;
    for (const entry of parsed) {
      if (isForeignOp(entry, scope)) {
        droppedForeign = true;
        continue;
      }
      const op = validOp(entry, scope, now(), limits.maxAttempts);
      if (!op || seenIds.has(op.id)) {
        corrupt.push(entry);
        continue;
      }
      seenIds.add(op.id);
      // Queue TTL: too old to replay safely. Quarantined visibly
      // (counted in the banner, discardable), never sent and never
      // silently deleted.
      if (now() - op.createdAt > QUEUE_TTL_MS) {
        corrupt.push({ expired: true, op });
        continue;
      }
      ops.push(op);
    }
    if (corrupt.length > 0) await quarantine(corrupt);
    const pruned = pruneSuperseded(ops);
    // Expiry: stale pending intent rests as failed (visible, kept,
    // explicit retry re-authorizes). An operation being sent right now
    // is exempt — its outcome is already being decided.
    const maxAgeMs = limits.maxAgeMs ?? MAX_QUEUE_AGE_MS;
    let expiredAny = false;
    for (const op of pruned) {
      if (op.status === "pending" && !inFlight.has(op.id) && now() - op.updatedAt > maxAgeMs) {
        op.status = "failed";
        op.lastError = "expired: queued intent older than the replay window";
        expiredAny = true;
      }
    }
    if (corrupt.length > 0 || droppedForeign || pruned.length !== ops.length || expiredAny) {
      await save(pruned);
    }
    return pruned;
  }

  async function checkLimits(ops: QueuedOp[]): Promise<void> {
    if (ops.length > limits.maxOps) throw new QueueFullError(limits.maxOps);
    const bytes = utf8Bytes(JSON.stringify(ops));
    if (bytes > maxBytes) throw new QueueFullError(maxBytes);
    if (store.getAllKeys) {
      // Shared-device cap across every scope's queue. Quarantine bytes
      // are bounded separately and not counted here.
      try {
        const keys = await store.getAllKeys();
        let total = bytes;
        for (const key of keys) {
          if (!key.startsWith(QUEUE_PREFIX) || key.endsWith(".corrupt")) continue;
          if (key === queueKey(scope)) continue;
          const other = await store.getItem(key).catch(() => null);
          if (other) total += utf8Bytes(other);
        }
        if (total > globalMaxBytes) throw new QueueFullError(globalMaxBytes);
      } catch (err) {
        if (err instanceof QueueFullError) throw err;
        // Enumeration failure must not block saving attendance; the
        // per-scope caps above still hold.
      }
    }
  }

  /**
   * Whether a queued twin may absorb a new payload. Merging must never
   * cross an operation that would change the meaning of the order:
   * notification state vs mark-all (both directions). Attendance
   * merges across its own session's save/close in both directions:
   * the close waits for every unsent save of the session wherever it
   * sits in the queue, so a repeated close absorbed by the earlier
   * queued close still lands after the intervening save — and only
   * one close is ever sent.
   */
  function mayCoalesce(ops: QueuedOp[], candidateIndex: number, payload: QueuedOpPayload): boolean {
    for (let i = candidateIndex + 1; i < ops.length; i += 1) {
      const between = ops[i]?.payload;
      if (!between) continue;
      if (payload.kind === "setNotificationState" && between.kind === "markAllRead") return false;
      if (payload.kind === "markAllRead" && between.kind === "setNotificationState") return false;
    }
    return true;
  }

  function applyEnqueue(
    ops: QueuedOp[],
    payload: QueuedOpPayload,
    at: number,
  ): { op: QueuedOp; coalesced: boolean } {
    if (payload.kind === "markAllRead" && payload.cutoffAt === undefined) {
      payload = { ...payload, cutoffAt: at };
    }
    const key = coalesceKey(payload);
    for (let i = ops.length - 1; i >= 0; i -= 1) {
      const existing = ops[i] as QueuedOp;
      if (coalesceKey(existing.payload) !== key) continue;
      // An operation being sent right now cannot absorb new intent:
      // its success would delete marks that were never sent.
      if (inFlight.has(existing.id)) continue;
      if (!mayCoalesce(ops, i, payload)) continue;
      existing.payload = mergePayload(existing.payload, payload);
      existing.updatedAt = at;
      // Fresh intent revives a rested operation and makes a pending
      // one due now; its position and attempt history stay.
      if (existing.status !== "pending") {
        existing.status = "pending";
        existing.attempts = 0;
        existing.lastError = null;
      }
      existing.nextAttemptAt = Math.min(existing.nextAttemptAt, at);
      return { op: existing, coalesced: true };
    }
    const op: QueuedOp = {
      id: newOpId(at),
      userId: scope.userId,
      orgId: scope.orgId,
      createdAt: at,
      updatedAt: at,
      attempts: 0,
      nextAttemptAt: at,
      status: "pending",
      lastError: null,
      payload,
    };
    ops.push(op);
    return { op, coalesced: false };
  }

  async function enqueueAll(
    payloads: QueuedOpPayload[],
  ): Promise<{ op: QueuedOp; coalesced: boolean }[]> {
    const ops = await load();
    const at = now();
    const results = payloads.map((payload) => applyEnqueue(ops, payload, at));
    // Atomic: limits are checked against the whole batch before any of
    // it is persisted, so save+close either both queue or neither does.
    await checkLimits(ops);
    await save(ops);
    return results;
  }

  /** Ordering constraints: which unsent operations block a candidate. */
  function isBlocked(ops: QueuedOp[], index: number): boolean {
    const candidate = ops[index] as QueuedOp;
    const payload = candidate.payload;
    for (let i = 0; i < ops.length; i += 1) {
      if (i === index) continue;
      const other = ops[i] as QueuedOp;
      const earlier = i < index;
      if (payload.kind === "closeRegister") {
        // Never close over unsent marks, wherever the save sits: a
        // save queued after the close (edited while the close was
        // pending) must land first, and a rested save blocks until
        // the user retries or discards it.
        if (
          other.payload.kind === "saveRegister" &&
          other.payload.sessionId === payload.sessionId
        ) {
          return true;
        }
      } else if (payload.kind === "saveRegister") {
        // FIFO per session: an earlier unsent save (pending or rested)
        // must resolve first, or its retry would overwrite newer marks.
        if (
          earlier &&
          other.payload.kind === "saveRegister" &&
          other.payload.sessionId === payload.sessionId
        ) {
          return true;
        }
      } else if (payload.kind === "markAllRead") {
        // A pending notification change or earlier mark-all must land
        // first; rested ones are the user's to retry/discard and a
        // later mark-all is their newer intent.
        if (
          earlier &&
          other.status === "pending" &&
          (other.payload.kind === "setNotificationState" || other.payload.kind === "markAllRead")
        ) {
          return true;
        }
      } else if (payload.kind === "setNotificationState") {
        if (
          earlier &&
          other.status === "pending" &&
          (other.payload.kind === "markAllRead" ||
            (other.payload.kind === "setNotificationState" &&
              other.payload.notificationId === payload.notificationId))
        ) {
          return true;
        }
      }
    }
    return false;
  }

  return {
    scope,

    list(): Promise<QueuedOp[]> {
      return serialized(load);
    },

    counts(): Promise<QueueCounts> {
      return serialized(async () => {
        const ops = await load();
        const corrupt = (await readQuarantine()).length;
        return {
          pending: ops.filter((op) => op.status === "pending").length,
          failed: ops.filter((op) => op.status === "failed").length,
          conflict: ops.filter((op) => op.status === "conflict").length,
          corrupt,
        };
      });
    },

    /**
     * Add an operation, coalescing with a queued twin when one exists.
     * Throws QueueFullError past the limit — the caller must surface it;
     * an attendance save is never dropped silently.
     */
    enqueue(payload: QueuedOpPayload): Promise<{ op: QueuedOp; coalesced: boolean }> {
      return serialized(async () => {
        const [result] = await enqueueAll([payload]);
        return result as { op: QueuedOp; coalesced: boolean };
      });
    },

    /**
     * Add several operations atomically (attendance save + close):
     * either the whole batch is persisted or QueueFullError is thrown
     * and nothing is — never a queued save whose close was refused.
     */
    enqueueMany(payloads: QueuedOpPayload[]): Promise<{ op: QueuedOp; coalesced: boolean }[]> {
      return serialized(() => enqueueAll(payloads));
    },

    /**
     * Replay due operations through `execute`, respecting the ordering
     * constraints in isBlocked. The scope is re-checked before every
     * operation (`shouldContinue`); a ScopeChangedError from the
     * executor leaves the operation untouched and stops the flush, so
     * one user's operations are never sent under another's session.
     * Stops at the first transport failure (still offline); server
     * rejections mark that op conflict and flushing continues with the
     * next unblocked operation. Rested failed/conflict ops are skipped,
     * and a not-yet-due operation blocks only its dependents, not the
     * whole queue.
     */
    flush(
      execute: (op: QueuedOp) => Promise<void>,
      shouldContinue?: () => boolean,
      // Called after each operation's outcome is persisted, with a
      // snapshot of the running summary, so the sync strip can show
      // cards actually advancing instead of a count frozen until the
      // whole flush ends. Best-effort: a throwing listener must never
      // break the flush.
      onProgress?: (summary: FlushSummary) => void,
    ): Promise<FlushSummary> {
      if (flushPromise) return flushPromise;
      const run = (async (): Promise<FlushSummary> => {
        const summary: FlushSummary = {
          sent: 0,
          conflicted: 0,
          stoppedOffline: false,
          stoppedScopeChange: false,
          remaining: 0,
        };
        for (;;) {
          const selection = await serialized(async () => {
            const ops = await load();
            summary.remaining = ops.filter((op) => op.status === "pending").length;
            if (shouldContinue && !shouldContinue()) return { stop: "scope" as const };
            for (let i = 0; i < ops.length; i += 1) {
              const op = ops[i] as QueuedOp;
              if (op.status !== "pending" || inFlight.has(op.id)) continue;
              if (op.nextAttemptAt > now()) continue;
              if (isBlocked(ops, i)) continue;
              inFlight.add(op.id);
              // Snapshot: the executor must send exactly what was
              // selected, whatever enqueue does meanwhile.
              const snapshot: QueuedOp = {
                ...op,
                payload: JSON.parse(JSON.stringify(op.payload)) as QueuedOpPayload,
              };
              return { stop: null, op: snapshot };
            }
            return { stop: "done" as const };
          });
          if (selection.stop === "scope") {
            summary.stoppedScopeChange = true;
            break;
          }
          if (selection.stop === "done" || !selection.op) break;
          const op = selection.op;
          let outcome: "sent" | "transport" | "conflict" | "scope" = "sent";
          let failure: unknown = null;
          try {
            await execute(op);
          } catch (err) {
            failure = err;
            outcome =
              err instanceof ScopeChangedError
                ? "scope"
                : isNetworkError(err)
                  ? "transport"
                  : "conflict";
          }
          try {
            await serialized(async () => {
              const ops = await load();
              const index = ops.findIndex((entry) => entry.id === op.id);
              if (index >= 0) {
                const current = ops[index] as QueuedOp;
                if (outcome === "sent") {
                  const sentPayload = current.payload;
                  ops.splice(index, 1);
                  summary.sent += 1;
                  if (sentPayload.kind === "closeRegister") {
                    // A duplicate close of the same session must not be
                    // sent again — unless a save queued after the sent
                    // close still needs its own close behind it.
                    for (let i = ops.length - 1; i >= 0; i -= 1) {
                      const entry = ops[i] as QueuedOp;
                      if (
                        entry.payload.kind !== "closeRegister" ||
                        entry.payload.sessionId !== sentPayload.sessionId
                      ) {
                        continue;
                      }
                      const saveBetween =
                        i >= index &&
                        ops
                          .slice(index, i)
                          .some(
                            (between) =>
                              between.payload.kind === "saveRegister" &&
                              between.payload.sessionId === sentPayload.sessionId,
                          );
                      if (!saveBetween) ops.splice(i, 1);
                    }
                  }
                } else if (outcome === "scope") {
                  // Untouched: no attempt burned, no conflict recorded.
                } else if (outcome === "transport") {
                  current.lastError = describeError(failure);
                  current.updatedAt = now();
                  current.attempts = Math.min(current.attempts + 1, limits.maxAttempts);
                  if (current.attempts >= limits.maxAttempts) {
                    // Exhausted. A newer queued save of the same session
                    // supersedes this one exactly as on the conflict
                    // path: dropping it unblocks the newer save and its
                    // close, and the old marks are never resent after
                    // the newer ones. Without a newer twin it rests as
                    // failed, visible, blocking the close.
                    const superseded =
                      current.payload.kind === "saveRegister" &&
                      ops.some(
                        (entry, entryIndex) =>
                          entryIndex > index &&
                          entry.status !== "conflict" &&
                          entry.payload.kind === "saveRegister" &&
                          entry.payload.sessionId ===
                            (current.payload as { sessionId: string }).sessionId,
                      );
                    if (superseded) ops.splice(index, 1);
                    else current.status = "failed";
                  } else {
                    current.nextAttemptAt = now() + backoffMs(current.attempts, limits);
                  }
                } else {
                  summary.conflicted += 1;
                  // A rejected save superseded by a newer queued save
                  // of the same session is removed: the newer marks are
                  // the user's intent, and keeping the rested twin
                  // would block the close forever. The conflict is
                  // still counted in the summary.
                  const superseded =
                    current.payload.kind === "saveRegister" &&
                    ops.some(
                      (entry, entryIndex) =>
                        entryIndex > index &&
                        entry.status === "pending" &&
                        entry.payload.kind === "saveRegister" &&
                        entry.payload.sessionId ===
                          (current.payload as { sessionId: string }).sessionId,
                    );
                  if (superseded) ops.splice(index, 1);
                  else {
                    current.lastError = describeError(failure);
                    current.updatedAt = now();
                    current.status = "conflict";
                  }
                }
                await save(ops);
              }
              summary.remaining = ops.filter((entry) => entry.status === "pending").length;
            });
          } finally {
            inFlight.delete(op.id);
          }
          try {
            onProgress?.({ ...summary });
          } catch {
            // Progress display is never worth losing a send over.
          }
          if (outcome === "transport") {
            summary.stoppedOffline = true;
            break;
          }
          if (outcome === "scope") {
            summary.stoppedScopeChange = true;
            break;
          }
        }
        return summary;
      })();
      flushPromise = run.finally(() => {
        flushPromise = null;
      });
      return flushPromise;
    },

    /**
     * Explicit user action: pending operations waiting out a backoff
     * (or a far-future retry time within the sanity bound) become due
     * now, so a blocked pending operation always has a visible retry
     * path instead of waiting out its schedule. Ordering constraints
     * still apply: a close behind an unsent save stays behind it.
     */
    retryPending(): Promise<number> {
      return serialized(async () => {
        const ops = await load();
        const at = now();
        let madeDue = 0;
        for (const op of ops) {
          if (op.status === "pending" && op.nextAttemptAt > at) {
            op.nextAttemptAt = at;
            madeDue += 1;
          }
        }
        if (madeDue > 0) await save(ops);
        return madeDue;
      });
    },

    /** Explicit user action: rested operations become due again. */
    retryRested(): Promise<number> {
      return serialized(async () => {
        const ops = await load();
        let revived = 0;
        for (const op of ops) {
          if (op.status === "pending") continue;
          op.status = "pending";
          op.attempts = 0;
          op.nextAttemptAt = now();
          // Explicit retry is fresh authorization: restart the expiry
          // window (a markAllRead cutoff stays the original action
          // time, so future notifications are still never swallowed).
          op.updatedAt = now();
          op.lastError = null;
          revived += 1;
        }
        if (revived > 0) await save(ops);
        return revived;
      });
    },

    /** Explicit user action only: discard rested operations. */
    discardRested(): Promise<number> {
      return serialized(async () => {
        const ops = await load();
        const kept = ops.filter((op) => op.status === "pending");
        if (kept.length !== ops.length) await save(kept);
        return ops.length - kept.length;
      });
    },

    /** Explicit user action only: discard quarantined corrupt entries. */
    discardCorrupt(): Promise<number> {
      return serialized(async () => {
        const count = (await readQuarantine()).length;
        if (count > 0) await store.removeItem(quarantineKey());
        return count;
      });
    },
  };
}

export type OfflineQueue = ReturnType<typeof createOfflineQueue>;

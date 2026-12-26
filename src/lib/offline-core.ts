/**
 * Pure offline logic: the on-device read cache and the durable write
 * queue, over an injected key/value store so every rule (isolation,
 * TTL, coalescing, backoff, purge) is unit-testable without a browser.
 *
 * Security contract (wave318, building on the earlier PWA rule):
 * - The service worker still caches static assets only. This layer is
 *   separate, in-page storage for the signed-in person's own data.
 * - Every key carries user id AND organization id, and every stored
 *   envelope repeats that identity inside the bytes: copied bytes under
 *   a neighbouring key are never served. Signing out (or a different
 *   user appearing) purges everything except — on a same-user purge —
 *   that user's quarantined corrupt queue bytes, which stay visible
 *   for explicit export/discard and are never silently erased.
 * - No session tokens, passwords, or secrets are ever stored here:
 *   callers pass only allowlisted read scopes and attendance marks.
 * - Size is capped per entry and in total (UTF-8 bytes). A queue write
 *   is verified by reading it back: quota/blocked storage surfaces as
 *   a thrown QueuePersistError, never as a false "saved on device".
 * - Queue entries carry a generation. Coalescing a re-save bumps the
 *   generation (and adopts the new id), so a flush that was already
 *   sending the older marks can only remove/park the exact generation
 *   it sent — newer marks queued mid-send survive for the next flush.
 */

export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
  /** Resolves once async hydration (IndexedDB) has merged in. */
  whenReady?: Promise<void>;
  /**
   * Resolves once in-flight deletions are durably confirmed (bounded
   * wait). Sign-out awaits this so a purge is proven, not merely
   * issued; stores with synchronous deletes omit it.
   */
  flushDeletes?: () => Promise<void>;
}

/** In-memory store for tests and for environments without localStorage. */
export function createMemoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
    keys: () => [...map.keys()],
  };
}

/**
 * localStorage adapter. Storage can throw (private mode, quota, blocked
 * cookies); reads degrade to "no cache", and writes are verified by
 * the callers that must not lose data (saveQueue reads back and throws
 * on mismatch) instead of breaking the app here.
 */
export function createLocalStorageStore(): KeyValueStore {
  const storage = (): Storage | null => {
    try {
      if (typeof window === "undefined") return null;
      const candidate = window.localStorage;
      candidate.getItem("__madrasti_storage_probe__");
      return candidate;
    } catch {
      return null;
    }
  };
  return {
    get(key) {
      try {
        return storage()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        storage()?.setItem(key, value);
      } catch {
        // Quota or blocked storage: verified callers detect the loss.
      }
    },
    remove(key) {
      try {
        storage()?.removeItem(key);
      } catch {
        // Same best-effort contract as set(); saveQueue verifies.
      }
    },
    keys() {
      try {
        const candidate = storage();
        if (!candidate) return [];
        return Array.from({ length: candidate.length }, (_, i) => candidate.key(i)).filter(
          (key): key is string => key !== null,
        );
      } catch {
        return [];
      }
    },
  };
}

export const OFFLINE_PREFIX = "madrasti.offline.v1";

/** Read-cache budgets: one entry, and the whole cache on this device. */
export const MAX_READ_ENTRY_BYTES = 512 * 1024;
export const MAX_READ_TOTAL_BYTES = 2 * 1024 * 1024;
/** No read copy may claim a lifetime longer than this, forged or not. */
export const MAX_READ_TTL_MS = 8 * 24 * 60 * 60 * 1000;
/** Queue budgets per user+org: entries and UTF-8 bytes. Overflow is visible. */
export const MAX_QUEUE_ENTRIES = 50;
export const MAX_QUEUE_BYTES = 1024 * 1024;
export const MAX_MARKS_PER_ENTRY = 1000;
/** Quarantined corrupt payloads kept per user+org for explicit recovery. */
export const MAX_QUARANTINE_BYTES = 1024 * 1024;
/** Automatic retries before an entry parks as `failed` (never deleted). */
export const MAX_SYNC_ATTEMPTS = 24;
/** Queued writes older than this are quarantined, never replayed. */
export const QUEUE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Clock-skew allowance when sanity-checking stored timestamps. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export type OfflineIdentity = { userId: string; orgId: string };

function segment(value: string): string {
  return encodeURIComponent(value);
}

/**
 * Key shape: madrasti.offline.v1:<user>:<org>:<kind>:<scope>
 * Segments are URI-encoded so ids/scopes containing ":" cannot forge a
 * neighbouring identity's key. The quarantine key appends ":corrupt".
 */
export function offlineKey(
  identity: OfflineIdentity,
  kind: "read" | "queue",
  scope: string,
): string {
  return [
    OFFLINE_PREFIX,
    segment(identity.userId),
    segment(identity.orgId),
    kind,
    segment(scope),
  ].join(":");
}

export type ParsedOfflineKey = {
  userId: string;
  orgId: string;
  kind: string;
  scope: string;
  quarantined: boolean;
};

export function parseOfflineKey(key: string): ParsedOfflineKey | null {
  const parts = key.split(":");
  const quarantined = parts.length === 6 && parts[5] === "corrupt";
  if ((parts.length !== 5 && !quarantined) || parts[0] !== OFFLINE_PREFIX) return null;
  try {
    return {
      userId: decodeURIComponent(parts[1] ?? ""),
      orgId: decodeURIComponent(parts[2] ?? ""),
      kind: parts[3] ?? "",
      scope: decodeURIComponent(parts[4] ?? ""),
      quarantined,
    };
  } catch {
    return null;
  }
}

/**
 * Remove offline entries. With `keepUserId`, that user's entries —
 * including quarantined corrupt queue bytes awaiting explicit
 * recovery — survive (used when a session is observed: another
 * person's leftovers on a shared device are purged, the current
 * user's queue and quarantine are kept). Without it (sign-out),
 * everything goes, quarantine included, by explicit policy.
 */
export function purgeOffline(store: KeyValueStore, keepUserId?: string): number {
  let removed = 0;
  for (const key of store.keys()) {
    if (!key.startsWith(`${OFFLINE_PREFIX}:`)) continue;
    const parsed = parseOfflineKey(key);
    if (keepUserId && parsed && parsed.userId === keepUserId) continue;
    store.remove(key);
    removed += 1;
  }
  return removed;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

// ---------------------------------------------------------------------------
// Read cache
// ---------------------------------------------------------------------------

export type CachedRead<T> = { data: T; savedAt: number; expiresAt: number };

type StoredRead = {
  v: 2;
  userId: string;
  orgId: string;
  scope: string;
  savedAt: number;
  expiresAt: number;
  data: unknown;
};

/**
 * Scopes that must never enter the read cache even if a caller asks:
 * identity/session material. The allowlist lives at the call sites;
 * this is the fail-closed backstop.
 */
const FORBIDDEN_SCOPE = /token|password|secret|session|auth/i;

export function writeReadCache<T>(
  store: KeyValueStore,
  identity: OfflineIdentity,
  scope: string,
  data: T,
  ttlMs: number,
  now: number,
): boolean {
  if (!identity.userId || !identity.orgId || FORBIDDEN_SCOPE.test(scope)) return false;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false;
  let serialized: string;
  try {
    serialized = JSON.stringify({
      v: 2,
      userId: identity.userId,
      orgId: identity.orgId,
      scope,
      savedAt: now,
      expiresAt: now + Math.min(ttlMs, MAX_READ_TTL_MS),
      data,
    } satisfies StoredRead);
  } catch {
    return false; // Circular / BigInt payloads are not cacheable.
  }
  if (byteLength(serialized) > MAX_READ_ENTRY_BYTES) return false;
  const key = offlineKey(identity, "read", scope);
  store.set(key, serialized);
  if (store.get(key) !== serialized) return false; // Quota: not kept.
  pruneReadCache(store, key);
  return true;
}

/** Oldest-first eviction until the read cache fits its total budget. */
function pruneReadCache(store: KeyValueStore, keepKey: string): void {
  const entries = store
    .keys()
    .filter((key) => parseOfflineKey(key)?.kind === "read")
    .map((key) => {
      const raw = store.get(key) ?? "";
      let savedAt: number;
      try {
        savedAt = (JSON.parse(raw) as StoredRead).savedAt ?? 0;
      } catch {
        savedAt = 0;
      }
      return { key, bytes: byteLength(raw), savedAt };
    })
    .sort((a, b) => a.savedAt - b.savedAt);
  let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  for (const entry of entries) {
    if (total <= MAX_READ_TOTAL_BYTES) break;
    if (entry.key === keepKey) continue;
    store.remove(entry.key);
    total -= entry.bytes;
  }
}

export function readReadCache<T>(
  store: KeyValueStore,
  identity: OfflineIdentity,
  scope: string,
  now: number,
  maxAgeMs?: number,
): CachedRead<T> | null {
  if (!identity.userId || !identity.orgId || FORBIDDEN_SCOPE.test(scope)) return null;
  const key = offlineKey(identity, "read", scope);
  const raw = store.get(key);
  if (raw === null) return null;
  let parsed: StoredRead;
  try {
    parsed = JSON.parse(raw) as StoredRead;
  } catch {
    store.remove(key);
    return null;
  }
  // The envelope must prove it belongs to this exact user+org+scope
  // (bytes copied under a neighbouring key are never served; legacy
  // identity-less envelopes are dropped, losing only a cache copy),
  // and its timestamps must be sane: a forged far-future expiry or a
  // saved-at in the future is not a copy we may serve.
  const sane =
    parsed.v === 2 &&
    parsed.userId === identity.userId &&
    parsed.orgId === identity.orgId &&
    parsed.scope === scope &&
    typeof parsed.savedAt === "number" &&
    Number.isFinite(parsed.savedAt) &&
    typeof parsed.expiresAt === "number" &&
    Number.isFinite(parsed.expiresAt) &&
    parsed.savedAt <= now + CLOCK_SKEW_MS &&
    parsed.expiresAt > parsed.savedAt &&
    parsed.expiresAt - parsed.savedAt <= MAX_READ_TTL_MS + CLOCK_SKEW_MS &&
    "data" in parsed;
  if (!sane) {
    store.remove(key);
    return null;
  }
  if (now >= parsed.expiresAt) {
    // Expired copies are deleted, not served: stale beyond TTL is
    // indistinguishable from wrong for attendance/grades.
    store.remove(key);
    return null;
  }
  if (maxAgeMs !== undefined && now - parsed.savedAt >= maxAgeMs) {
    // Caller-side ceiling tighter than the stored expiry (shared-
    // device mode, shortened TTLs): a copy written under a longer
    // lifetime must not outlive the current policy. Delete it so the
    // sensitive bytes do not rest on the device any longer.
    store.remove(key);
    return null;
  }
  return { data: parsed.data as T, savedAt: parsed.savedAt, expiresAt: parsed.expiresAt };
}

// ---------------------------------------------------------------------------
// Error classification + timeout
// ---------------------------------------------------------------------------

export class OfflineTimeoutError extends Error {
  readonly code = "OFFLINE_TIMEOUT";
  constructor(ms: number) {
    super(`Request timed out after ${ms}ms`);
    this.name = "OfflineTimeoutError";
  }
}

/**
 * Race a request against a deadline. The underlying request may still
 * land after the deadline — callers use this only where a retry is
 * safe (reads, idempotent attendance save/close).
 */
export function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new OfflineTimeoutError(ms)), ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        // Reject with the original value: backend errors are plain
        // objects whose code/message drive classification and i18n.
        reject(error);
      },
    );
  });
}

function errorField(error: unknown, field: string): string {
  if (error && typeof error === "object" && field in error) {
    const value = (error as Record<string, unknown>)[field];
    return typeof value === "string" ? value : "";
  }
  return "";
}

function errorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  for (const field of ["status", "statusCode"]) {
    const value = (error as Record<string, unknown>)[field];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && /^\d{3}$/.test(value)) return Number(value);
  }
  return null;
}

/** Transport-level codes that really do mean "no answer arrived". */
const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ERR_NETWORK",
  "ERR_INTERNET_DISCONNECTED",
]);

/**
 * A backend/PostgREST/SQLSTATE code (PGRST301, 42501, 57014, P0001…)
 * or a known RPC tag (SESSION_NOT_OPEN) means the server answered and
 * refused. That verdict is decisive: it wins over any fetch-flavoured
 * message, abort name, or gateway status riding along on the object.
 */
function hasBackendCode(error: unknown): boolean {
  const code = errorField(error, "code");
  if (code && code !== "OFFLINE_TIMEOUT" && !NETWORK_CODES.has(code)) return true;
  const message = errorField(error, "message");
  // ALL-CAPS RPC tags, excluding browser ERR_* transport tags.
  const tag = message.match(/\b[A-Z][A-Z0-9_]{3,}\b/)?.[0];
  return Boolean(tag && !tag.startsWith("ERR_"));
}

/**
 * True when a failure means "the network did not answer" (offline,
 * dropped connection, gateway 502/503/504, 429/408, our timeout)
 * rather than "the backend answered and refused". Backend refusals
 * are deterministic and must surface, never be masked by stale cache
 * or queued for blind retry; a generic programming TypeError is not
 * a network failure either — only the known fetch shapes are.
 */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof OfflineTimeoutError) return true;
  const code = errorField(error, "code");
  if (code === "OFFLINE_TIMEOUT" || NETWORK_CODES.has(code)) return true;
  if (hasBackendCode(error)) return false;
  const status = errorStatus(error);
  if (status !== null) {
    // Gateway/rate-limit/timeout statuses are transport failures and
    // retry; any other HTTP status is a server answer that surfaces.
    return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
  }
  const name = errorField(error, "name");
  if (name === "AbortError" || name === "TimeoutError") return true;
  const message = errorField(error, "message");
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet_disconnected|err_network|err_connection/i.test(
    message,
  );
}

/** Backend error code/message tag kept on a parked queue entry. */
export function syncErrorTag(error: unknown): string {
  const code = errorField(error, "code");
  const message = errorField(error, "message");
  const known = message.match(/[A-Z][A-Z_]{3,}/);
  return (known?.[0] ?? code ?? "UNKNOWN").slice(0, 64) || "UNKNOWN";
}

// ---------------------------------------------------------------------------
// Write queue (attendance save/close)
// ---------------------------------------------------------------------------

export type QueuedMark = {
  studentId: string;
  status: string | null;
  minutesLate: string;
  note: string;
};

export type QueueEntryKind = "attendance-save" | "attendance-close";
export type QueueEntryStatus = "pending" | "failed" | "conflict";

export type QueueEntry = {
  id: string;
  userId: string;
  orgId: string;
  kind: QueueEntryKind;
  sessionId: string;
  /** Marks for attendance-save; empty for attendance-close. */
  marks: QueuedMark[];
  createdAt: number;
  updatedAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: QueueEntryStatus;
  lastError: string | null;
  /**
   * Bumped on every coalescing re-save/re-close. A flush may only
   * remove or park the exact (id, generation) it sent, so marks
   * queued while that send was in flight are never silently dropped.
   */
  generation: number;
};

export class QueueFullError extends Error {
  readonly code = "OFFLINE_QUEUE_FULL";
  constructor() {
    super("Offline queue is full");
    this.name = "QueueFullError";
  }
}

/** The queue could not be durably written (quota / blocked storage). */
export class QueuePersistError extends Error {
  readonly code = "OFFLINE_QUEUE_PERSIST_FAILED";
  constructor() {
    super("Offline queue could not be saved on this device");
    this.name = "QueuePersistError";
  }
}

const QUEUE_SCOPE = "attendance";
const MARK_STATUSES = new Set(["present", "absent", "late", "excused"]);

function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isValidMark(value: unknown): value is QueuedMark {
  if (!value || typeof value !== "object") return false;
  const mark = value as QueuedMark;
  return (
    isBoundedString(mark.studentId, 128) &&
    (mark.status === null || MARK_STATUSES.has(mark.status)) &&
    typeof mark.minutesLate === "string" &&
    mark.minutesLate.length <= 10 &&
    typeof mark.note === "string" &&
    mark.note.length <= 500
  );
}

/**
 * Full shape validation for a stored entry. Anything forged or corrupt
 * (unknown status/kind, non-numeric timestamps, oversized marks, a
 * next-attempt parked in the far future…) is rejected here so it can
 * be quarantined visibly instead of blocking its session forever or
 * hiding from the parked-entry counters. Entries written before the
 * generation field existed are accepted and normalized to 0.
 */
export function isValidQueueEntry(
  value: unknown,
  identity: OfflineIdentity,
  now: number,
): value is QueueEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as QueueEntry;
  const generation = (entry as { generation?: unknown }).generation;
  return (
    isBoundedString(entry.id, 128) &&
    entry.userId === identity.userId &&
    entry.orgId === identity.orgId &&
    (entry.kind === "attendance-save" || entry.kind === "attendance-close") &&
    isBoundedString(entry.sessionId, 128) &&
    Array.isArray(entry.marks) &&
    entry.marks.length <= MAX_MARKS_PER_ENTRY &&
    entry.marks.every(isValidMark) &&
    (entry.kind !== "attendance-close" || entry.marks.length === 0) &&
    typeof entry.createdAt === "number" &&
    Number.isFinite(entry.createdAt) &&
    entry.createdAt > 0 &&
    entry.createdAt <= now + CLOCK_SKEW_MS &&
    entry.createdAt > now - QUEUE_TTL_MS &&
    typeof entry.updatedAt === "number" &&
    Number.isFinite(entry.updatedAt) &&
    entry.updatedAt >= entry.createdAt - CLOCK_SKEW_MS &&
    entry.updatedAt <= now + CLOCK_SKEW_MS &&
    Number.isInteger(entry.attempts) &&
    entry.attempts >= 0 &&
    entry.attempts <= MAX_SYNC_ATTEMPTS &&
    typeof entry.nextAttemptAt === "number" &&
    Number.isFinite(entry.nextAttemptAt) &&
    entry.nextAttemptAt >= 0 &&
    entry.nextAttemptAt <= now + MAX_READ_TTL_MS &&
    (entry.status === "pending" || entry.status === "failed" || entry.status === "conflict") &&
    (entry.lastError === null ||
      (typeof entry.lastError === "string" && entry.lastError.length <= 64)) &&
    (generation === undefined || (Number.isInteger(generation) && (generation as number) >= 0))
  );
}

function normalizeEntry(entry: QueueEntry): QueueEntry {
  return { ...entry, generation: entry.generation ?? 0 };
}

/**
 * True when a stored item names a different user or organization
 * than the identity whose queue bytes it sits in. Foreign entries are
 * never flushed and never quarantined under this identity, where the
 * quarantine export would expose another scope's marks and notes.
 */
function isForeignQueueEntry(value: unknown, identity: OfflineIdentity): boolean {
  if (!value || typeof value !== "object") return false;
  const entry = value as QueueEntry;
  return (
    typeof entry.userId === "string" &&
    typeof entry.orgId === "string" &&
    (entry.userId !== identity.userId || entry.orgId !== identity.orgId)
  );
}

export function quarantineKey(identity: OfflineIdentity): string {
  return `${offlineKey(identity, "queue", QUEUE_SCOPE)}:corrupt`;
}

/** Quarantined corrupt payloads (raw strings) for explicit recovery. */
export function loadQuarantine(store: KeyValueStore, identity: OfflineIdentity): string[] {
  if (!identity.userId || !identity.orgId) return [];
  const raw = store.get(quarantineKey(identity));
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((item) => typeof item === "string");
  } catch {
    // A legacy/raw quarantine payload is itself the recovered bytes.
  }
  return [raw];
}

/**
 * Append a corrupt payload to the quarantine, verified by read-back.
 * Returns false when storage cannot keep it — callers must then leave
 * the original bytes where they are instead of overwriting them.
 */
export function quarantinePayload(
  store: KeyValueStore,
  identity: OfflineIdentity,
  raw: string,
): boolean {
  const existing = loadQuarantine(store, identity);
  if (existing.includes(raw)) return true;
  const next = [...existing, raw];
  const serialized = JSON.stringify(next);
  if (byteLength(serialized) > MAX_QUARANTINE_BYTES) return false;
  const key = quarantineKey(identity);
  store.set(key, serialized);
  return store.get(key) === serialized;
}

/** Explicit user discard of quarantined bytes (never automatic). */
export function discardQuarantine(store: KeyValueStore, identity: OfflineIdentity): boolean {
  const key = quarantineKey(identity);
  store.remove(key);
  return store.get(key) === null;
}

export function loadQueue(
  store: KeyValueStore,
  identity: OfflineIdentity,
  now: number = Date.now(),
): QueueEntry[] {
  if (!identity.userId || !identity.orgId) return [];
  const key = offlineKey(identity, "queue", QUEUE_SCOPE);
  const raw = store.get(key);
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) throw new Error("queue is not an array");
  } catch {
    // Corrupt queue bytes are quarantined for explicit export/discard
    // instead of being silently deleted. If the quarantine write
    // itself cannot be kept (quota), the original bytes stay put and
    // the next load retries — nothing is overwritten blind.
    if (quarantinePayload(store, identity, raw)) store.remove(key);
    return [];
  }
  const valid: QueueEntry[] = [];
  const invalid: unknown[] = [];
  const seenIds = new Set<string>();
  const seenSlots = new Set<string>();
  for (const item of parsed) {
    if (isValidQueueEntry(item, identity, now)) {
      const slot = `${item.sessionId}:${item.kind}`;
      if (seenIds.has(item.id) || seenSlots.has(slot)) {
        invalid.push(item); // Duplicate id/slot: forged or torn write.
        continue;
      }
      seenIds.add(item.id);
      seenSlots.add(slot);
      valid.push(normalizeEntry(item));
    } else if (isForeignQueueEntry(item, identity)) {
      // Another identity's entry copied here: never flushed, and never
      // quarantined under this identity where export would expose it.
      continue;
    } else {
      invalid.push(item);
    }
  }
  if (invalid.length > 0) {
    // Malformed entries are quarantined visibly, not erased by the
    // next save. Only rewrite the live queue once the quarantine
    // copy is verified kept; otherwise leave the stored bytes alone.
    if (quarantinePayload(store, identity, JSON.stringify(invalid))) {
      try {
        writeQueue(store, identity, valid);
      } catch {
        // Valid entries still return; stored bytes retry next load.
      }
    }
  }
  return valid;
}

/**
 * Persist the queue, verified by read-back. Throws QueueFullError
 * past the byte budget and QueuePersistError when storage refuses
 * (quota/blocked) — callers must surface that instead of claiming
 * the work was saved on the device.
 */
/**
 * True when the stored queue bytes contain corruption that has not
 * been quarantined yet (unparseable, or malformed same-identity
 * entries). Used so corruption stays visible even when the
 * quarantine write itself is refused by quota.
 */
export function queueHasCorruption(
  store: KeyValueStore,
  identity: OfflineIdentity,
  now: number = Date.now(),
): boolean {
  const raw = store.get(offlineKey(identity, "queue", QUEUE_SCOPE));
  if (raw === null) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return true;
    return parsed.some(
      (item) => !isValidQueueEntry(item, identity, now) && !isForeignQueueEntry(item, identity),
    );
  } catch {
    return true;
  }
}

export function saveQueue(
  store: KeyValueStore,
  identity: OfflineIdentity,
  queue: readonly QueueEntry[],
): void {
  const key = offlineKey(identity, "queue", QUEUE_SCOPE);
  // Never overwrite corrupt stored bytes that could not be
  // quarantined (quota): refuse visibly instead of erasing them.
  const existing = store.get(key);
  if (existing !== null && queueHasCorruption(store, identity)) {
    let payload = existing;
    try {
      const parsed = JSON.parse(existing) as unknown;
      if (Array.isArray(parsed)) {
        // Only this identity's malformed entries are quarantined
        // here. A foreign entry rewritten into these bytes between
        // load and save (another tab, copied bytes) must not land in
        // this identity's quarantine, where export would expose its
        // marks and notes — same exclusion loadQueue applies.
        payload = JSON.stringify(
          parsed.filter(
            (item) =>
              !isValidQueueEntry(item, identity, Date.now()) &&
              !isForeignQueueEntry(item, identity),
          ),
        );
      }
    } catch {
      // payload stays the raw corrupt bytes.
    }
    if (!quarantinePayload(store, identity, payload)) throw new QueuePersistError();
  }
  writeQueue(store, identity, queue);
}

function writeQueue(
  store: KeyValueStore,
  identity: OfflineIdentity,
  queue: readonly QueueEntry[],
): void {
  const key = offlineKey(identity, "queue", QUEUE_SCOPE);
  if (queue.length === 0) {
    store.remove(key);
    if (store.get(key) !== null) throw new QueuePersistError();
    return;
  }
  const serialized = JSON.stringify(queue);
  if (byteLength(serialized) > MAX_QUEUE_BYTES) throw new QueueFullError();
  store.set(key, serialized);
  if (store.get(key) !== serialized) throw new QueuePersistError();
}

export function queueByteLength(queue: readonly QueueEntry[]): number {
  return byteLength(JSON.stringify(queue));
}

/**
 * Insert or coalesce an entry. Rules:
 * - A save for a session that already has a queued save replaces its
 *   marks in place (FIFO position kept) under the NEW entry id with a
 *   bumped generation, and re-arms it: a flush still sending the older
 *   generation cannot delete or park these newer marks.
 * - A close for a session that already has a queued close coalesces
 *   the same way (re-armed if it had parked).
 * - A save queued while only a close is waiting is inserted BEFORE
 *   the close, so the close still counts the newest marks.
 * - Overflow (count or bytes) throws QueueFullError: nothing dropped.
 */
export function enqueueEntry(
  queue: readonly QueueEntry[],
  entry: QueueEntry,
  now: number,
): QueueEntry[] {
  const next = queue.map((existing) => ({ ...existing }));
  const sameKind = next.find(
    (existing) => existing.sessionId === entry.sessionId && existing.kind === entry.kind,
  );
  if (sameKind) {
    sameKind.id = entry.id;
    sameKind.marks = entry.marks;
    sameKind.updatedAt = now;
    sameKind.status = "pending";
    sameKind.attempts = 0;
    sameKind.nextAttemptAt = now;
    sameKind.lastError = null;
    sameKind.generation = (sameKind.generation ?? 0) + 1;
  } else {
    if (next.length >= MAX_QUEUE_ENTRIES) throw new QueueFullError();
    if (entry.kind === "attendance-save") {
      const closeIndex = next.findIndex(
        (existing) =>
          existing.sessionId === entry.sessionId && existing.kind === "attendance-close",
      );
      if (closeIndex >= 0) next.splice(closeIndex, 0, { ...entry });
      else next.push({ ...entry });
    } else {
      next.push({ ...entry });
    }
  }
  if (queueByteLength(next) > MAX_QUEUE_BYTES) throw new QueueFullError();
  return next;
}

/**
 * Atomically enqueue several entries (save-then-close): either every
 * entry lands or QueueFullError is thrown with the queue untouched,
 * so a close never half-queues behind a save at the capacity edge.
 */
export function enqueueEntries(
  queue: readonly QueueEntry[],
  entries: readonly QueueEntry[],
  now: number,
): QueueEntry[] {
  let next = queue.map((existing) => ({ ...existing }));
  for (const entry of entries) next = enqueueEntry(next, entry, now);
  return next;
}

/** Exponential backoff: 5s, 10s, 20s, … capped at 30 minutes, so a
 * queue survives days of disconnection before parking as `failed`. */
export function backoffMs(attempts: number): number {
  const exponent = Math.max(0, Math.min(attempts - 1, 10));
  return Math.min(5_000 * 2 ** exponent, 1_800_000);
}

/**
 * Record a flush failure on an entry (pure: returns the next entry).
 * Network failures (incl. gateway 502/503/504 and 429) stay pending
 * with backoff until MAX_SYNC_ATTEMPTS, then park as `failed` — a
 * gateway outage never freezes an entry as a permanent conflict.
 * Backend refusals park immediately as `conflict`. Parked entries
 * are never auto-deleted; the person retries or discards explicitly.
 */
export function applySyncFailure(entry: QueueEntry, error: unknown, now: number): QueueEntry {
  const attempts = Math.min(entry.attempts + 1, MAX_SYNC_ATTEMPTS);
  if (!isNetworkError(error)) {
    return {
      ...entry,
      attempts,
      updatedAt: now,
      status: "conflict",
      lastError: syncErrorTag(error),
    };
  }
  if (attempts >= MAX_SYNC_ATTEMPTS) {
    return { ...entry, attempts, updatedAt: now, status: "failed", lastError: "NETWORK" };
  }
  return {
    ...entry,
    attempts,
    updatedAt: now,
    status: "pending",
    nextAttemptAt: now + backoffMs(attempts),
    lastError: "NETWORK",
  };
}

function isSameGeneration(candidate: QueueEntry, sent: QueueEntry): boolean {
  return candidate.id === sent.id && (candidate.generation ?? 0) === (sent.generation ?? 0);
}

/**
 * Remove a successfully flushed entry — only the exact generation
 * that was sent. Marks re-queued mid-send (newer generation) stay.
 */
export function removeFlushedEntry(queue: readonly QueueEntry[], sent: QueueEntry): QueueEntry[] {
  return queue.filter((candidate) => !isSameGeneration(candidate, sent));
}

/**
 * Apply a flush failure to the exact generation that was sent. If the
 * entry was re-queued mid-send, the newer marks are untouched (still
 * pending and due) and `applied` is false so the driver re-sends
 * them instead of parking work the server never judged.
 */
export function applyFlushFailure(
  queue: readonly QueueEntry[],
  sent: QueueEntry,
  error: unknown,
  now: number,
): { queue: QueueEntry[]; applied: boolean } {
  let applied = false;
  const next = queue.map((candidate) => {
    if (!isSameGeneration(candidate, sent)) return candidate;
    applied = true;
    return applySyncFailure(candidate, error, now);
  });
  return { queue: next, applied };
}

/** Re-arm a parked entry for an explicit user retry. */
export function rearmEntry(entry: QueueEntry, now: number): QueueEntry {
  return { ...entry, status: "pending", attempts: 0, nextAttemptAt: now, lastError: null };
}

/**
 * The next entry to flush: strict FIFO, but a parked (failed/conflict)
 * head must not block unrelated sessions forever — it blocks only its
 * own session's later entries (a close must never overtake its save).
 * A pending entry still inside its backoff window likewise blocks
 * only its own session.
 */
export function nextDueEntry(queue: readonly QueueEntry[], now: number): QueueEntry | null {
  const blockedSessions = new Set<string>();
  for (const entry of queue) {
    if (blockedSessions.has(entry.sessionId)) continue;
    if (entry.status === "pending" && entry.nextAttemptAt <= now) return entry;
    blockedSessions.add(entry.sessionId);
  }
  return null;
}

export type QueueSummary = { pending: number; failed: number; conflict: number; total: number };

export function summarizeQueue(queue: readonly QueueEntry[]): QueueSummary {
  return {
    pending: queue.filter((entry) => entry.status === "pending").length,
    failed: queue.filter((entry) => entry.status === "failed").length,
    conflict: queue.filter((entry) => entry.status === "conflict").length,
    total: queue.length,
  };
}

/**
 * Unsent work for one user across every organization on this device
 * (queue entries + quarantined payloads), for the sign-out warning:
 * signing out purges all of it, so the person is told first.
 */
export function countOfflineWorkForUser(store: KeyValueStore, userId: string): number {
  let total = 0;
  for (const key of store.keys()) {
    const parsed = parseOfflineKey(key);
    if (!parsed || parsed.userId !== userId || parsed.kind !== "queue") continue;
    const identity = { userId: parsed.userId, orgId: parsed.orgId };
    total += parsed.quarantined
      ? loadQuarantine(store, identity).length
      : loadQueue(store, identity).length;
  }
  return total;
}

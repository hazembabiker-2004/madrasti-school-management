import { closeSession, saveMarks } from "@/lib/attendance-api";
import type { MarkDraft } from "@/lib/attendance";
import {
  applyFlushFailure,
  isNetworkError,
  nextDueEntry,
  removeFlushedEntry,
  withTimeout,
  type QueueEntry,
} from "@/lib/offline-core";
import {
  WRITE_TIMEOUT_MS,
  enqueueOfflineForToken,
  enqueueOfflineManyForToken,
  getOfflineIdentity,
  offlineIdentityToken,
  persistQueueForIdentity,
  queueForIdentity,
  refreshOfflineSnapshot,
  setSyncing,
} from "@/lib/offline";
import { db } from "@/lib/phase-db";
import { unwrap } from "@/lib/session";

/**
 * Flush driver for the durable attendance queue, plus the
 * save-or-queue helpers the attendance sheet calls.
 *
 * Flush triggers: the browser `online` event, a 30s periodic attempt
 * while the shell is mounted, and immediately after enqueueing. Each
 * entry runs FIFO (per-session blocking only, see nextDueEntry) with
 * a weak-network deadline; failures park visibly and are never
 * silently deleted.
 *
 * Race rules (wave318 retest):
 * - The flush captures the identity it started under and re-checks it
 *   before every entry: a user switch stops the flush instead of
 *   sending the previous user's marks under the new session, and an
 *   organization switch stops it and re-triggers for the new org.
 * - Success/failure is applied to the exact (id, generation) sent:
 *   marks re-saved while a send was in flight survive and flush next.
 * - A save/close captures its full identity token (generation, user,
 *   organization) before sending. A network failure after an
 *   organization switch queues under the captured organization,
 *   never the new one; after a user switch it fails visibly instead
 *   of queueing under the new session.
 * - If persisting the outcome fails (quota/blocked), the flush stops
 *   instead of re-executing the same entry forever; the banner shows
 *   the storage failure.
 */

let invalidator: ((orgId: string) => void) | null = null;

/** AppShell registers query invalidation for flushed attendance. */
export function setSyncInvalidator(fn: ((orgId: string) => void) | null): void {
  invalidator = fn;
}

function newEntryId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `q-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

async function executeEntry(entry: QueueEntry): Promise<void> {
  if (entry.kind === "attendance-save") {
    await saveMarks(entry.sessionId, entry.marks as MarkDraft[]);
    return;
  }
  // Close is idempotent from the queue's point of view: if an earlier
  // attempt landed but its response was lost (timeout), the sheet is
  // already closed/approved and the goal state is reached. Only a
  // still-open sheet is closed again; anything else surfaces.
  const rows = unwrap(
    await db
      .from("attendance_sessions")
      .select("id,status")
      .eq("organization_id", entry.orgId)
      .eq("id", entry.sessionId),
  ) as Array<{ id: string; status: string }>;
  const status = rows[0]?.status;
  if (status === "closed" || status === "approved") return;
  if (!status) throw new Error("SESSION_NOT_FOUND");
  await closeSession(entry.sessionId);
}

let flushing = false;

/** Flush every due entry for the current user+org. Safe to re-call. */
export async function flushOfflineQueue(): Promise<void> {
  if (flushing) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const identity = getOfflineIdentity();
  if (!identity) return;
  flushing = true;
  setSyncing(true);
  let identityChanged = false;
  try {
    // Hard iteration bound: with generation checks + persist-failure
    // breaks the loop always makes progress, but never trust that.
    for (let step = 0; step < 500; step += 1) {
      const current = getOfflineIdentity();
      if (!current || current.userId !== identity.userId || current.orgId !== identity.orgId) {
        identityChanged = true;
        break;
      }
      const entry = nextDueEntry(queueForIdentity(identity), Date.now());
      if (!entry) break;
      try {
        await withTimeout(executeEntry(entry), WRITE_TIMEOUT_MS);
        // Remove only the generation that was sent; a re-save queued
        // mid-send (newer generation) stays and flushes next round.
        const remaining = removeFlushedEntry(queueForIdentity(identity), entry);
        if (!persistQueueForIdentity(identity, remaining)) break; // storage refused: stop
        invalidator?.(entry.orgId);
      } catch (error) {
        const { queue, applied } = applyFlushFailure(
          queueForIdentity(identity),
          entry,
          error,
          Date.now(),
        );
        if (!persistQueueForIdentity(identity, queue)) break; // no progress possible
        if (!applied) continue; // newer marks queued mid-send: send those
        // A network failure will hit every next entry too; stop and
        // let backoff + the next trigger retry. A backend conflict
        // parks only its own session; other sessions keep flushing.
        if (isNetworkError(error)) break;
      }
    }
  } finally {
    flushing = false;
    setSyncing(false);
    refreshOfflineSnapshot();
    // The identity moved mid-flush (org/user switch): the new
    // scope's queue gets its flush now, not at the next periodic
    // attempt.
    const nowIdentity = getOfflineIdentity();
    if (
      nowIdentity &&
      (identityChanged ||
        nowIdentity.userId !== identity.userId ||
        nowIdentity.orgId !== identity.orgId)
    )
      void flushOfflineQueue();
  }
}

let driverStarted = false;

/**
 * Start the online/periodic flush driver (AppShell mount). Returns a
 * stop function; starting twice is a no-op so remounts cannot stack
 * intervals.
 */
export function startOfflineSync(): () => void {
  if (driverStarted || typeof window === "undefined") return () => undefined;
  driverStarted = true;
  const onOnline = () => {
    refreshOfflineSnapshot();
    void flushOfflineQueue();
  };
  const onOffline = () => refreshOfflineSnapshot();
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  const interval = window.setInterval(() => void flushOfflineQueue(), 30_000);
  void flushOfflineQueue();
  return () => {
    driverStarted = false;
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    window.clearInterval(interval);
  };
}

export type SaveOutcome = "saved" | "queued";

function saveEntry(sessionId: string, marks: readonly MarkDraft[]) {
  const now = Date.now();
  return {
    id: newEntryId(),
    kind: "attendance-save" as const,
    sessionId,
    marks: marks.map((mark) => ({ ...mark })),
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    nextAttemptAt: now,
    status: "pending" as const,
    lastError: null,
  };
}

function closeEntry(sessionId: string) {
  const now = Date.now();
  return {
    id: newEntryId(),
    kind: "attendance-close" as const,
    sessionId,
    marks: [],
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    nextAttemptAt: now,
    status: "pending" as const,
    lastError: null,
  };
}

const browserOffline = () => typeof navigator !== "undefined" && !navigator.onLine;

/**
 * Save attendance marks now, or durably queue them when the network
 * does not answer. Backend refusals throw (visible, not queued);
 * queue overflow / storage refusal throws visibly and nothing is
 * claimed saved. A timed-out save may have landed server-side;
 * re-sending the same marks is idempotent, so queueing is safe.
 */
export async function saveAttendanceOrQueue(
  sessionId: string,
  marks: readonly MarkDraft[],
): Promise<SaveOutcome> {
  const token = offlineIdentityToken();
  if (browserOffline()) {
    enqueueOfflineForToken(token, saveEntry(sessionId, marks));
    return "queued";
  }
  try {
    await withTimeout(saveMarks(sessionId, marks), WRITE_TIMEOUT_MS);
    return "saved";
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    // Queue under the captured user+organization: an organization
    // switch mid-send keeps the marks in their own organization's
    // queue, and a user switch throws instead of queueing under the
    // new session.
    enqueueOfflineForToken(token, saveEntry(sessionId, marks));
    return "queued";
  }
}

/**
 * Close a sheet, persisting unsaved marks first (marks=null when the
 * sheet is already saved). Offline or network failure queues
 * save-then-close ATOMICALLY: at the capacity edge either both land
 * or neither does and the error says so. If the marks already landed
 * online but the close itself cannot be queued, a distinct
 * OFFLINE_CLOSE_NOT_QUEUED error tells the person the marks are
 * saved and only the close still needs doing. Backend refusals throw.
 */
export async function closeAttendanceOrQueue(
  sessionId: string,
  marks: readonly MarkDraft[] | null,
): Promise<SaveOutcome> {
  const token = offlineIdentityToken();
  const queueBoth = (): SaveOutcome => {
    // Captured-identity queueing, as in saveAttendanceOrQueue: the
    // pair lands atomically in the organization it started under.
    enqueueOfflineManyForToken(
      token,
      marks ? [saveEntry(sessionId, marks), closeEntry(sessionId)] : [closeEntry(sessionId)],
    );
    return "queued";
  };
  if (browserOffline()) return queueBoth();
  let marksSaved = marks === null;
  try {
    if (marks) {
      await withTimeout(saveMarks(sessionId, marks), WRITE_TIMEOUT_MS);
      marksSaved = true;
    }
    await withTimeout(closeSession(sessionId), WRITE_TIMEOUT_MS);
    return "saved";
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    if (marksSaved) {
      // Marks landed: queue only the close, under the captured
      // organization, so the flush does not re-save into a sheet our
      // own close may have shut. If even that cannot be stored (or
      // the user changed mid-close), say exactly what is and is not
      // saved.
      try {
        enqueueOfflineForToken(token, closeEntry(sessionId));
      } catch {
        const partial = new Error("OFFLINE_CLOSE_NOT_QUEUED") as Error & { code: string };
        partial.code = "OFFLINE_CLOSE_NOT_QUEUED";
        throw partial;
      }
      return "queued";
    }
    return queueBoth();
  }
}

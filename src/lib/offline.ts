import { isSharedDevice } from "@/lib/device-security";
import {
  countOfflineWorkForUser,
  discardQuarantine,
  enqueueEntries,
  isNetworkError,
  loadQuarantine,
  loadQueue,
  offlineKey,
  purgeOffline,
  QueuePersistError,
  queueHasCorruption,
  readReadCache,
  rearmEntry,
  saveQueue,
  summarizeQueue,
  withTimeout,
  writeReadCache,
  type KeyValueStore,
  type OfflineIdentity,
  type QueueEntry,
  type QueueSummary,
} from "@/lib/offline-core";
import { createIndexedDbStore } from "@/lib/idb-store";

/**
 * Runtime half of the offline layer: who is signed in (set by
 * RequireAuth), which organization is current (set by AppShell), the
 * stale-read notice, and the queue status the shell indicator renders.
 *
 * Everything fails closed: with no known user, reads are not cached
 * and nothing is queued. Observing a user purges every other user's
 * leftovers on this device; signing out purges everything, including
 * a pending queue (the indicator + sign-out confirmation show the
 * pending work before that).
 *
 * Identity generation: every user change / sign-out bumps a counter
 * captured before any await. A read that resolves after the identity
 * changed is never written under the previous user's key (and a ctx
 * whose user_id disagrees with the captured user is never served to
 * the previous caller), and clearOfflineData zeroes the identity so
 * nothing can re-create a queue under the signed-out user. The
 * identity token also carries the organization captured when a write
 * started: an organization switch by the same user queues that write
 * under its original organization, never under the new one, while a
 * user switch makes the token unusable.
 */

/** Weak-network deadlines: past these, a request counts as network. */
export const READ_TIMEOUT_MS = 15_000;
export const WRITE_TIMEOUT_MS = 20_000;

/**
 * Read-cache lifetimes per data kind: schools may lose internet for
 * days, so copies live up to a week (MAX_READ_TTL_MS ceiling in
 * offline-core); shared-device mode below caps every copy to minutes.
 */
export const READ_TTL_MS = {
  /** Memberships/account shell + org permissions (UI only; DB enforces). */
  identity: 7 * 24 * 60 * 60 * 1000,
  /** Dashboard / org home. */
  dashboard: 7 * 24 * 60 * 60 * 1000,
  /** Attendance sheet, roster and school reference lists. */
  attendance: 7 * 24 * 60 * 60 * 1000,
  timetable: 7 * 24 * 60 * 60 * 1000,
  grades: 7 * 24 * 60 * 60 * 1000,
  notifications: 2 * 24 * 60 * 60 * 1000,
} as const;

/**
 * Shared-device ceiling: on a shared office computer every read copy
 * dies within minutes, whatever its normal TTL, and copies written
 * before the mode was switched on are refused (and deleted) past it.
 */
export const SHARED_DEVICE_READ_TTL_MS = 15 * 60 * 1000;

export function effectiveReadTtlMs(ttlMs: number): number {
  return isSharedDevice() ? Math.min(ttlMs, SHARED_DEVICE_READ_TTL_MS) : ttlMs;
}

const store: KeyValueStore = createIndexedDbStore();
// Hydration may surface another person's IndexedDB-only leftovers
// after the first purge already ran; purge again once it lands.
void store.whenReady?.then(() => {
  if (!identityObserved) return;
  if (currentUserId) purgeOffline(store, currentUserId);
  else purgeOffline(store);
  emit();
});

let currentUserId: string | null = null;
let identityObserved = false;
let currentOrgId: string | null = null;
/** Bumped whenever the signed-in user changes or data is cleared. */
let identityGeneration = 0;
/** Last queue-persist failure, surfaced in the banner until a write lands. */
let persistFailed = false;

export type StaleNotice = { scope: string; savedAt: number };

export type OfflineSnapshot = {
  online: boolean;
  queue: QueueSummary;
  /** Oldest saved-at among reads currently served from cache, if any. */
  staleSince: number | null;
  syncing: boolean;
  /** Quarantined corrupt queue payloads awaiting export/discard. */
  quarantined: number;
  /** A queue write could not be kept on this device (quota/blocked). */
  persistFailed: boolean;
};

type ScopedStale = { userId: string; orgId: string; savedAt: number };
const staleNotices = new Map<string, ScopedStale>();
let syncing = false;
let snapshot: OfflineSnapshot = computeSnapshot();
const listeners = new Set<() => void>();

function identity(): OfflineIdentity | null {
  return currentUserId && currentOrgId ? { userId: currentUserId, orgId: currentOrgId } : null;
}

function computeSnapshot(): OfflineSnapshot {
  const id = identity();
  const queue = id ? summarizeQueue(loadQueue(store, id)) : summarizeQueue([]);
  const stale = [...staleNotices.values()].filter(
    (notice) =>
      notice.userId === currentUserId && (notice.orgId === currentOrgId || notice.orgId === "self"),
  );
  return {
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    queue,
    staleSince: stale.length > 0 ? Math.min(...stale.map((notice) => notice.savedAt)) : null,
    syncing,
    quarantined: id
      ? Math.max(loadQuarantine(store, id).length, queueHasCorruption(store, id) ? 1 : 0)
      : 0,
    persistFailed,
  };
}

function emit(): void {
  snapshot = computeSnapshot();
  for (const listener of listeners) listener();
}

export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOfflineSnapshot(): OfflineSnapshot {
  return snapshot;
}

/** Called by RequireAuth on every observed session identity. */
export function setOfflineUser(userId: string | null): void {
  identityObserved = true;
  if (userId === currentUserId) return;
  identityGeneration += 1;
  currentUserId = userId;
  staleNotices.clear();
  persistFailed = false;
  if (userId) {
    // Another person's leftovers never survive a new sign-in; this
    // user's own queue + quarantine (queued before a reload) is kept.
    purgeOffline(store, userId);
  } else {
    purgeOffline(store);
    currentOrgId = null;
  }
  emit();
}

/** Called by AppShell whenever the current organization changes. */
export function setOfflineOrg(orgId: string | null): void {
  if (orgId === currentOrgId) return;
  currentOrgId = orgId;
  emit();
}

export function getOfflineIdentity(): OfflineIdentity | null {
  return identity();
}

export function getOfflineUserId(): string | null {
  return currentUserId;
}

/**
 * The shared on-device store for form drafts (src/lib/ux/drafts.ts),
 * handed out only while `userId` is the observed signed-in user: a
 * draft can never be written or read under a previous person's
 * identity after a user switch, and sign-out purge (purgeOffline
 * covers the draft kind) removes drafts with everything else.
 */
export function draftStoreFor(userId: string): KeyValueStore | null {
  return userId !== "" && currentUserId === userId ? store : null;
}

/**
 * Opaque token for "the identity a write started under": generation,
 * user AND organization. Capture it before an await. The strict
 * current check fails after any user or organization switch; queueing
 * by token (below) is the one deliberate exception — it stamps the
 * captured organization so a same-user organization switch mid-write
 * can never re-home the entry under the new organization.
 */
export function offlineIdentityToken(): string {
  return [
    identityGeneration,
    encodeURIComponent(currentUserId ?? ""),
    encodeURIComponent(currentOrgId ?? ""),
  ].join(":");
}

export function isCurrentIdentityToken(token: string): boolean {
  return token === offlineIdentityToken();
}

type CapturedIdentity = { generation: number; userId: string; orgId: string };

function parseIdentityToken(token: string): CapturedIdentity | null {
  const parts = token.split(":");
  if (parts.length !== 3) return null;
  const generation = Number(parts[0]);
  if (!Number.isInteger(generation) || generation < 0) return null;
  try {
    return {
      generation,
      userId: decodeURIComponent(parts[1] ?? ""),
      orgId: decodeURIComponent(parts[2] ?? ""),
    };
  } catch {
    return null;
  }
}

function identityChangedError(): Error & { code: string } {
  const error = new Error("OFFLINE_IDENTITY_CHANGED") as Error & { code: string };
  error.code = "OFFLINE_IDENTITY_CHANGED";
  return error;
}

/**
 * Full purge for sign-out: read cache, queue and quarantine, every
 * identity — and the identity itself is zeroed, so a late enqueue or
 * read resolution cannot re-create data under the signed-out user.
 */
export async function clearOfflineData(): Promise<void> {
  identityGeneration += 1;
  currentUserId = null;
  currentOrgId = null;
  purgeOffline(store);
  staleNotices.clear();
  persistFailed = false;
  emit();
  // Deletion is proven, not just issued (pentest5): wait (bounded)
  // for the IndexedDB tombstones to commit before sign-out proceeds.
  // A synchronous witness already stands per key, so even a timeout
  // here cannot resurrect the purged data on the next load.
  await store.flushDeletes?.();
}

/** Unsent entries + quarantined payloads for the current user, all orgs. */
export function offlineWorkCount(): number {
  return currentUserId ? countOfflineWorkForUser(store, currentUserId) : 0;
}

export function setSyncing(value: boolean): void {
  if (syncing === value) return;
  syncing = value;
  emit();
}

/** Re-read queue/online state after external changes (flush, events). */
export function refreshOfflineSnapshot(): void {
  emit();
}

function staleKey(userId: string, orgId: string, scope: string): string {
  return `${userId}\n${orgId}\n${scope}`;
}

/**
 * Read through the on-device cache.
 *
 * Online: fetch with a weak-network deadline, cache the result under
 * user+org+scope, return it fresh. Network failure (offline, drop,
 * timeout, gateway): serve the cached copy if one exists inside its
 * TTL and raise the «saved data» notice with its saved-at time.
 * Backend refusals always throw — stale data must never mask a real
 * refusal.
 *
 * Identity safety: the user + generation are captured before the
 * fetch. If the signed-in user changed while it was in flight, the
 * result is not cached under the previous key, stale data is not
 * served across the switch, and a payload naming a different
 * user_id (ctx) is refused outright instead of poisoning the cache.
 * A read that started for the then-current organization and resolves
 * after switching away from it is likewise refused to the old caller
 * (OFFLINE_IDENTITY_CHANGED) instead of delivering the previous
 * organization's data into the new scope; the fresh copy is still
 * cached under its own correct user+org key. Reads that started
 * before their organization became current (initial shell mount) are
 * not refused when it is set to the organization they asked for.
 *
 * `sanitize` strips fields that must not rest on the device (phone
 * numbers, free-text notes) from the cached copy only; the fresh
 * return value is untouched.
 */
export async function offlineRead<T>(
  orgId: string,
  scope: string,
  ttlMs: number,
  fetcher: (signal?: AbortSignal) => PromiseLike<T>,
  sanitize?: (data: T) => T,
  signal?: AbortSignal,
): Promise<T> {
  const capturedUser = currentUserId;
  const capturedGeneration = identityGeneration;
  const capturedCurrentOrg = currentOrgId;
  const id: OfflineIdentity | null = capturedUser && orgId ? { userId: capturedUser, orgId } : null;
  const identityIntact = () =>
    identityGeneration === capturedGeneration && currentUserId === capturedUser;
  // The caller asked for the organization that was current when the
  // read started (or none was current yet, during shell mount), and
  // the shell has since settled on a different organization.
  // ("self" reads span organizations and are exempt.)
  const orgSwitchedAway = () =>
    orgId !== "self" &&
    ((capturedCurrentOrg === orgId && currentOrgId !== orgId) ||
      (capturedCurrentOrg === null && currentOrgId !== null && currentOrgId !== orgId));
  const cancelled = () => {
    const error = new Error("The request was cancelled.");
    error.name = "AbortError";
    return error;
  };
  try {
    if (signal?.aborted) throw cancelled();
    // Cancellation wins promptly even if the fetcher ignores the
    // signal; a cancelled read is never answered with the saved copy
    // (AbortError otherwise counts as a network error below).
    const data = await withTimeout(
      signal
        ? Promise.race([
            fetcher(signal),
            new Promise<never>((_resolve, reject) => {
              signal.addEventListener("abort", () => reject(cancelled()), { once: true });
            }),
          ])
        : fetcher(),
      READ_TIMEOUT_MS,
    );
    if (signal?.aborted) throw cancelled();
    const namedUser =
      data && typeof data === "object" && "user_id" in data
        ? (data as { user_id: unknown }).user_id
        : null;
    if (
      capturedUser &&
      (!identityIntact() || (typeof namedUser === "string" && namedUser !== capturedUser))
    ) {
      // The fetch ran under a different session than it started with:
      // never cache it under the captured key, never serve it here.
      throw identityChangedError();
    }
    if (id && identityIntact()) {
      // Correctly scoped even after an organization switch: the
      // envelope and key carry this read's own user+org.
      writeReadCache(
        store,
        id,
        scope,
        sanitize ? sanitize(data) : data,
        effectiveReadTtlMs(ttlMs),
        Date.now(),
      );
    }
    if (orgSwitchedAway()) {
      // Cached above under its own organization, but never delivered
      // to a caller whose scope has moved to another organization.
      throw identityChangedError();
    }
    if (
      capturedUser &&
      identityIntact() &&
      staleNotices.delete(staleKey(capturedUser, orgId, scope))
    )
      emit();
    return data;
  } catch (error) {
    if (signal?.aborted) throw cancelled();
    if (orgSwitchedAway() && isNetworkError(error)) {
      // Stale data for the previous organization is not served into
      // the new scope either; the refusal is visible to the caller.
      throw identityChangedError();
    }
    if (id && identityIntact() && isNetworkError(error)) {
      // Age ceiling = current policy, so enabling shared-device mode
      // (or a shortened TTL) immediately retires older copies.
      const cached = readReadCache<T>(store, id, scope, Date.now(), effectiveReadTtlMs(ttlMs));
      if (cached) {
        staleNotices.set(staleKey(id.userId, orgId, scope), {
          userId: id.userId,
          orgId,
          savedAt: cached.savedAt,
        });
        emit();
        return cached.data;
      }
    }
    throw error;
  }
}

/**
 * The ctx/permissions variant: the organization segment is the literal
 * "self" for ctx (memberships span organizations) — still keyed by
 * user, still purged on sign-out/user change. Callers must strip
 * anything that must not rest on the device before caching.
 */
export async function offlineReadSelf<T>(
  scope: string,
  ttlMs: number,
  fetcher: (signal?: AbortSignal) => PromiseLike<T>,
  sanitize?: (data: T) => T,
  signal?: AbortSignal,
): Promise<T> {
  return offlineRead("self", scope, ttlMs, fetcher, sanitize, signal);
}

/**
 * The saved copy, synchronously, for instant display while the real
 * query refreshes in the background (stale-while-revalidate). Pure:
 * no stale notice is raised here — if the background refresh then
 * fails as a network error, offlineRead raises it with the same
 * saved-at time. Identity is checked exactly as in offlineRead: no
 * known user, or a copy belonging to another user/organization,
 * yields nothing. The caller seeds TanStack `initialData` with
 * `savedAt` as `initialDataUpdatedAt`, so freshness math stays
 * honest and an old copy always triggers the background refresh.
 */
export function peekOfflineCache<T>(
  orgId: string,
  scope: string,
  ttlMs: number,
): { data: T; savedAt: number } | undefined {
  if (!currentUserId || !orgId) return undefined;
  const cached = readReadCache<T>(
    store,
    { userId: currentUserId, orgId },
    scope,
    Date.now(),
    effectiveReadTtlMs(ttlMs),
  );
  return cached ? { data: cached.data, savedAt: cached.savedAt } : undefined;
}

// ---------------------------------------------------------------------------
// Queue access for the sync driver and the indicator
// ---------------------------------------------------------------------------

export function currentQueue(): QueueEntry[] {
  const id = identity();
  return id ? loadQueue(store, id) : [];
}

export function queueForIdentity(id: OfflineIdentity): QueueEntry[] {
  return loadQueue(store, id);
}

/**
 * Persist a queue for a specific identity. Refuses (returns false)
 * when that user is no longer signed in, so a flush finishing after
 * a user switch/sign-out cannot resurrect the previous queue; an
 * organization switch by the same user still writes to the queue
 * the entries belong to. Storage refusal also returns false and is
 * surfaced in the snapshot — the caller must stop, not loop.
 */
export function persistQueueForIdentity(
  id: OfflineIdentity,
  queue: readonly QueueEntry[],
): boolean {
  if (currentUserId !== id.userId) return false;
  try {
    saveQueue(store, id, queue);
    persistFailed = false;
    emit();
    return true;
  } catch (error) {
    if (error instanceof QueuePersistError) persistFailed = true;
    emit();
    return false;
  }
}

export function persistQueue(queue: readonly QueueEntry[]): boolean {
  const id = identity();
  if (!id) return false;
  return persistQueueForIdentity(id, queue);
}

type NewQueueEntry = Omit<QueueEntry, "userId" | "orgId" | "generation"> &
  Partial<Pick<QueueEntry, "generation">>;

function enqueueForIdentity(id: OfflineIdentity, entries: readonly NewQueueEntry[]): QueueEntry[] {
  const next = enqueueEntries(
    loadQueue(store, id),
    entries.map((entry) => ({
      ...entry,
      generation: entry.generation ?? 0,
      userId: id.userId,
      orgId: id.orgId,
    })),
    Date.now(),
  );
  try {
    saveQueue(store, id, next);
  } catch (error) {
    if (error instanceof QueuePersistError) persistFailed = true;
    emit();
    throw error;
  }
  persistFailed = false;
  emit();
  return next;
}

/**
 * Atomically enqueue entries under the current identity. Throws
 * QueueFullError (capacity/bytes), QueuePersistError (quota/blocked
 * storage — nothing was saved, and the UI must say so), or
 * OFFLINE_NO_IDENTITY after sign-out/clear.
 */
export function enqueueOfflineMany(entries: readonly NewQueueEntry[]): QueueEntry[] {
  const id = identity();
  if (!id) throw new Error("OFFLINE_NO_IDENTITY");
  return enqueueForIdentity(id, entries);
}

/** Enqueue one entry under the current identity; throws visibly. */
export function enqueueOffline(entry: NewQueueEntry): QueueEntry[] {
  return enqueueOfflineMany([entry]);
}

/**
 * Atomically enqueue entries under the identity a write started
 * under (see offlineIdentityToken). An organization switch by the
 * same user mid-write queues under the captured organization — the
 * entries flush when that organization becomes current again — and
 * never under the organization switched to. A user change, sign-out
 * or clear since capture (generation moved) throws
 * OFFLINE_IDENTITY_CHANGED instead of queueing under whoever is
 * signed in now, and a token captured with no organization throws
 * OFFLINE_NO_IDENTITY rather than adopting the current one.
 */
export function enqueueOfflineManyForToken(
  token: string,
  entries: readonly NewQueueEntry[],
): QueueEntry[] {
  const captured = parseIdentityToken(token);
  if (
    !captured ||
    captured.generation !== identityGeneration ||
    captured.userId !== (currentUserId ?? "")
  )
    throw identityChangedError();
  if (!captured.userId || !captured.orgId) throw new Error("OFFLINE_NO_IDENTITY");
  return enqueueForIdentity({ userId: captured.userId, orgId: captured.orgId }, entries);
}

/** Enqueue one entry under a captured identity token; throws visibly. */
export function enqueueOfflineForToken(token: string, entry: NewQueueEntry): QueueEntry[] {
  return enqueueOfflineManyForToken(token, [entry]);
}

/** Explicit user retry of every parked entry in the current org. */
export function retryParkedEntries(): void {
  const now = Date.now();
  persistQueue(
    currentQueue().map((entry) => (entry.status === "pending" ? entry : rearmEntry(entry, now))),
  );
}

/** Explicit user discard of parked entries (never automatic). */
export function discardParkedEntries(): void {
  persistQueue(currentQueue().filter((entry) => entry.status === "pending"));
}

/** Quarantined payloads as a JSON export string, or null when none. */
export function exportQuarantinedQueue(): string | null {
  const id = identity();
  if (!id) return null;
  const payloads = loadQuarantine(store, id);
  return payloads.length > 0 ? JSON.stringify(payloads, null, 2) : null;
}

/** Explicit user discard of quarantined corrupt bytes. */
export function discardQuarantinedQueue(): void {
  const id = identity();
  if (!id) return;
  if (!discardQuarantine(store, id)) persistFailed = true;
  emit();
}

/** Queue entries waiting for one attendance session (sheet badge). */
export function queuedForSession(sessionId: string): QueueEntry[] {
  return currentQueue().filter((entry) => entry.sessionId === sessionId);
}

/** Exposed for tests/diagnostics: the exact storage key for a scope. */
export function offlineStorageKey(orgId: string, scope: string): string | null {
  return currentUserId ? offlineKey({ userId: currentUserId, orgId }, "read", scope) : null;
}

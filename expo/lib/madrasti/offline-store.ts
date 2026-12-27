// Runtime wiring for the offline layer: the AsyncStorage-backed cache
// and queue, the current user+organization scope, connectivity state,
// and periodic queue replay. The pure rules live in offline-core.ts and
// offline-queue.ts; api.ts registers how a queued operation is sent.
//
// Storage and platform triggers (app foreground, web online event) are
// injected/wired by session.tsx rather than imported here, so this
// module has no React Native dependency and stays loadable in unit
// tests and screen renders. Until injection, an in-memory store stands
// in — the app injects before any screen can call the API.
//
// Scope safety: every scope change (sign-in, org switch, sign-out) and
// every cache clear bumps a generation counter. Reads and cache patches
// capture the generation before awaiting and refuse to write cache
// afterwards if it moved — data fetched under one session can never be
// stored under another's key, and a clear can never be undone by a
// late-completing read. Queue flushing is per-scope and re-checks the
// current scope before every operation.

import {
  createOfflineCache,
  encodeSegment,
  isNetworkError,
  NO_ORG,
  ScopeChangedError,
  withTimeoutSignal,
  type OfflineCache,
  type OfflineScope,
} from "./offline-core";
import {
  createOfflineQueue,
  type OfflineQueue,
  type QueuedOp,
  type QueuedOpPayload,
} from "./offline-queue";
import type { KeyValueStore } from "./secure-storage";

/** Weak-connection deadlines: fail into cache/queue, never hang. */
export const READ_TIMEOUT_MS = 15_000;
export const WRITE_TIMEOUT_MS = 12_000;
const FLUSH_INTERVAL_MS = 30_000;

export type OfflineState = {
  connectivity: "online" | "offline";
  syncing: boolean;
  /** Queued operations waiting to send, current scope only. */
  pending: number;
  /** Operations that exhausted retries or were rejected by the server. */
  failed: number;
  /** Quarantined corrupt queue entries, current scope only. */
  corrupt: number;
  /** True while screens are showing cached data after a network failure. */
  servingStale: boolean;
  staleSince: number | null;
  scope: OfflineScope | null;
  /** Sent by the most recent finished flush of this scope (session). */
  lastFlushSent: number;
  lastFlushAt: number | null;
  /** SQLite unavailable: weaker fallback storage in use (Expo-9). */
  storageDegraded: boolean;
};

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
    getAllKeys: async () => [...data.keys()],
  };
}

let store: KeyValueStore = memoryStore();
let cache: OfflineCache = createOfflineCache(store);
const queues = new Map<string, OfflineQueue>();
let executor: ((op: QueuedOp) => Promise<void>) | null = null;
const flushInFlight = new Map<string, Promise<void>>();
let triggersInstalled = false;
/** Bumped on every scope change and cache clear; see header. */
let generation = 0;
/** Users whose cache was wiped (sign-out) until they sign in again. */
const sealedUsers = new Set<string>();
const clearListeners = new Set<(userId: string) => void>();

function initialConnectivity(): "online" | "offline" {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return nav && nav.onLine === false ? "offline" : "online";
}

let state: OfflineState = {
  connectivity: initialConnectivity(),
  syncing: false,
  pending: 0,
  failed: 0,
  corrupt: 0,
  servingStale: false,
  staleSince: null,
  scope: null,
  lastFlushSent: 0,
  lastFlushAt: null,
  storageDegraded: false,
};

const listeners = new Set<() => void>();

function setState(patch: Partial<OfflineState>): void {
  const next = { ...state, ...patch };
  if (
    next.connectivity === state.connectivity &&
    next.syncing === state.syncing &&
    next.pending === state.pending &&
    next.failed === state.failed &&
    next.corrupt === state.corrupt &&
    next.servingStale === state.servingStale &&
    next.staleSince === state.staleSince &&
    next.scope === state.scope &&
    next.lastFlushSent === state.lastFlushSent &&
    next.lastFlushAt === state.lastFlushAt &&
    next.storageDegraded === state.storageDegraded
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}

export function getOfflineState(): OfflineState {
  return state;
}

export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function scopeKeyOf(scope: OfflineScope): string {
  return `${scope.userId}\n${scope.orgId}`;
}

function isCurrentScope(scope: OfflineScope): boolean {
  return (
    state.scope !== null &&
    state.scope.userId === scope.userId &&
    state.scope.orgId === scope.orgId &&
    !sealedUsers.has(scope.userId)
  );
}

/**
 * Throw ScopeChangedError unless `scope` is exactly the signed-in
 * user+organization right now. The queue executor calls this before
 * and after every send, so an operation is never dispatched — or
 * counted as sent — under another user's session.
 */
export function assertOfflineScope(scope: OfflineScope): void {
  if (!isCurrentScope(scope)) throw new ScopeChangedError();
}

/** Inject the durable store (AsyncStorage) once, from session.tsx. */
export function initOfflineStore(next: KeyValueStore): void {
  store = next;
  cache = createOfflineCache(store);
  queues.clear();
  flushInFlight.clear();
  readsInFlight.clear();
  sealedUsers.clear();
  generation += 1;
  installTriggers();
  void refreshCounts();
}

/** Surface SQLite fallback in the banner instead of hiding it (Expo-9). */
export function noteStorageDegraded(): void {
  setState({ storageDegraded: true });
}

/**
 * SQLite opened again and fallback writes were reconciled (pentest5):
 * clear the degraded flag instead of warning for the whole process
 * after a transient failure.
 */
export function noteStorageRecovered(): void {
  setState({ storageDegraded: false });
}

function queueFor(scope: OfflineScope): OfflineQueue {
  const key = scopeKeyOf(scope);
  let queue = queues.get(key);
  if (!queue) {
    queue = createOfflineQueue(store, scope);
    queues.set(key, queue);
  }
  return queue;
}

async function refreshCounts(): Promise<void> {
  const scope = state.scope;
  if (!scope) {
    setState({ pending: 0, failed: 0, corrupt: 0 });
    return;
  }
  const counts = await queueFor(scope).counts();
  // A slow count for the previous scope must never overwrite the new
  // scope's indicators.
  if (!state.scope || scopeKeyOf(state.scope) !== scopeKeyOf(scope)) return;
  setState({
    pending: counts.pending,
    failed: counts.failed + counts.conflict,
    corrupt: counts.corrupt,
  });
}

/**
 * Point the layer at the signed-in user and chosen organization. Called
 * by the session layer on sign-in, org switch, and sign-out (null). The
 * previous scope's queue is left persisted under its own keys — never
 * flushed, shown, or sent under the new scope — and its in-flight flush
 * stops before its next operation. The new scope flushes immediately,
 * without waiting for the old scope's flush or the periodic timer.
 */
export function setOfflineScope(scope: OfflineScope | null): void {
  const same = state.scope?.userId === scope?.userId && state.scope?.orgId === scope?.orgId;
  if (same) return;
  generation += 1;
  if (scope) sealedUsers.delete(scope.userId);
  setState({
    scope,
    servingStale: false,
    staleSince: null,
    pending: 0,
    failed: 0,
    corrupt: 0,
    lastFlushSent: 0,
    lastFlushAt: null,
    syncing: scope !== null && flushInFlight.has(scopeKeyOf(scope)),
  });
  void refreshCounts().then(() => flushOfflineQueue());
}

export function getOfflineScope(): OfflineScope | null {
  return state.scope;
}

/**
 * Sign-out / user change: drop that user's cached reads everywhere and
 * seal the user so no in-flight read or patch can recreate them. Their
 * queued writes stay persisted under their own keys, resumed only if
 * the same user signs back in.
 */
export async function clearOfflineCacheForUser(userId: string): Promise<boolean> {
  generation += 1;
  sealedUsers.add(userId);
  for (const listener of clearListeners) listener(userId);
  if (state.scope?.userId === userId) {
    setState({ servingStale: false, staleSince: null });
  }
  try {
    await cache.clearUser(userId);
    return true;
  } catch {
    // Reported, not swallowed (wave335 Expo-6): the caller surfaces
    // that cached reads may remain on the device.
    return false;
  }
}

/**
 * Wipe-all sign-out (explicit user choice, e.g. shared/lost device):
 * delete every offline key on the device -- all users' cached reads,
 * queued writes and quarantine -- not only the current user's cache.
 * The session layer deletes the key material afterwards ONLY when
 * this reports true (pentest3-7 crypto-shredding): without key
 * enumeration, or if any deletion fails, completeness is unproven
 * and surviving ciphertext must keep its keys.
 */
export async function wipeAllOfflineData(): Promise<boolean> {
  generation += 1;
  queues.clear();
  flushInFlight.clear();
  readsInFlight.clear();
  if (state.scope) sealedUsers.add(state.scope.userId);
  setState({ pending: 0, failed: 0, corrupt: 0, servingStale: false, staleSince: null });
  if (!store.getAllKeys) return false;
  const keys = await store.getAllKeys().catch(() => null);
  if (!keys) return false;
  let complete = true;
  for (const key of keys) {
    if (!key.startsWith("madrasti.offline.v1.")) continue;
    try {
      await store.removeItem(key);
    } catch {
      complete = false;
    }
  }
  return complete;
}

/**
 * A fresh server context confirmed the user's active organizations:
 * purge cached reads of every other organization (removed/suspended),
 * so a removed org's data cannot be served from cache afterwards.
 * Returns the purged org ids. Queued writes stay sealed and unflushed
 * for non-active orgs (session never selects them), never silently
 * deleted. In-flight reads for a purged current scope are invalidated.
 */
export async function purgeRemovedOrgCache(
  userId: string,
  activeOrgIds: readonly string[],
): Promise<string[]> {
  const purged = await cache.clearOrgsExcept(userId, new Set(activeOrgIds));
  if (purged.length > 0) {
    for (const listener of clearListeners) listener(userId);
    if (state.scope?.userId === userId && purged.includes(state.scope.orgId)) {
      generation += 1;
      setState({ servingStale: false, staleSince: null });
    }
  }
  return purged;
}

/**
 * Pentest3-5 follow-up: purge specific cached reads of the CURRENT
 * user+organization only — e.g. a restricted screen's entries after
 * its permission was revoked, so data cached while permitted does not
 * outlive the permission on the device. Exact names plus name
 * prefixes (parameterized entries like `results:<section>:<term>`,
 * discovered by enumerating this scope's own cache keys; without key
 * enumeration only the exact names can be found and removed — the
 * app's stores both enumerate). Quarantined `.corrupt` siblings of a
 * purged entry go too: they hold the same payload bytes.
 *
 * Safety bounds: a stale screen naming another organization purges
 * nothing; other users'/organizations' keys are never matched (the
 * scope prefix embeds both ids, encoded); queue keys live under a
 * different prefix and are never touched, so queued writes survive.
 * Bumping the generation first means a fetch that started while the
 * permission still held cannot re-cache its result after the purge.
 * Returns how many entries actually existed and were removed.
 */
export async function purgeCachedEntries(
  orgId: string,
  exactNames: readonly string[],
  namePrefixes: readonly string[],
): Promise<number> {
  const scope = state.scope;
  if (!scope || scope.orgId !== orgId || sealedUsers.has(scope.userId)) return 0;
  generation += 1;
  // Cache key shape owned by offline-core's createOfflineCache.
  const scopePrefix = `madrasti.offline.v1.cache.${encodeSegment(scope.userId)}.${encodeSegment(scope.orgId)}.`;
  const names = new Set(exactNames);
  if (namePrefixes.length > 0 && store.getAllKeys) {
    const keys = (await store.getAllKeys().catch(() => null)) ?? [];
    for (const key of keys) {
      if (!key.startsWith(scopePrefix)) continue;
      let segment = key.slice(scopePrefix.length);
      if (segment === "__index") continue;
      if (segment.endsWith(".corrupt.at")) segment = segment.slice(0, -".corrupt.at".length);
      else if (segment.endsWith(".corrupt")) segment = segment.slice(0, -".corrupt".length);
      let name: string;
      try {
        name = decodeURIComponent(segment);
      } catch {
        continue;
      }
      if (namePrefixes.some((prefix) => name.startsWith(prefix))) names.add(name);
    }
  }
  let removed = 0;
  for (const name of names) {
    const entryKey = `${scopePrefix}${encodeSegment(name)}`;
    const existed =
      (await store.getItem(entryKey).catch(() => null)) !== null ||
      (await store.getItem(`${entryKey}.corrupt`).catch(() => null)) !== null;
    // cache.remove also drops the name from the scope index.
    await cache.remove(scope, name).catch(() => undefined);
    await store.removeItem(`${entryKey}.corrupt`).catch(() => undefined);
    await store.removeItem(`${entryKey}.corrupt.at`).catch(() => undefined);
    if (existed) removed += 1;
  }
  return removed;
}

/** Let api.ts drop its in-memory register keys when a user is wiped. */
export function registerOfflineClearListener(fn: (userId: string) => void): void {
  clearListeners.add(fn);
}

export function registerOfflineExecutor(fn: (op: QueuedOp) => Promise<void>): void {
  executor = fn;
}

export function noteNetworkSuccess(forGeneration?: number): void {
  if (forGeneration !== undefined && forGeneration !== generation) return;
  const wasOffline = state.connectivity === "offline";
  setState({ connectivity: "online", servingStale: false, staleSince: null });
  if (wasOffline && state.pending > 0) void flushOfflineQueue();
}

export function noteNetworkFailure(forGeneration?: number): void {
  if (forGeneration !== undefined && forGeneration !== generation) return;
  setState({ connectivity: "offline" });
}

export function isKnownOffline(): boolean {
  return state.connectivity === "offline";
}

function installTriggers(): void {
  if (triggersInstalled) return;
  triggersInstalled = true;
  // Periodic retry while the app is open; flush is a cheap no-op when
  // the queue is empty or nothing is due yet (backoff is respected).
  const timer = setInterval(() => void flushOfflineQueue(), FLUSH_INTERVAL_MS);
  // Node/bun timers can unref so tests and tooling are not held open;
  // React Native timers are plain numbers without unref.
  (timer as unknown as { unref?: () => void }).unref?.();
}

/**
 * Replay the current scope's queue now; safe to call from anywhere.
 * Flushes are per-scope: a previous scope's flush still winding down
 * never delays the current scope's, and it stops before its next
 * operation because its scope is no longer current.
 */
export function flushOfflineQueue(): Promise<void> {
  const scope = state.scope;
  if (!scope || !executor) return Promise.resolve();
  const key = scopeKeyOf(scope);
  const existing = flushInFlight.get(key);
  if (existing) return existing;
  const send = executor;
  const run = (async () => {
    if (state.scope && scopeKeyOf(state.scope) === key) setState({ syncing: true });
    try {
      // Live counts while sending: refresh after each persisted
      // outcome (coalesced — one count read in flight, one queued),
      // so pending actually falls card by card on the sync strip
      // instead of jumping from full to empty at the end.
      let counting = false;
      let recount = false;
      const onProgress = () => {
        if (counting) {
          recount = true;
          return;
        }
        counting = true;
        void refreshCounts().finally(() => {
          counting = false;
          if (recount) {
            recount = false;
            onProgress();
          }
        });
      };
      const summary = await queueFor(scope).flush(send, () => isCurrentScope(scope), onProgress);
      if (state.scope && scopeKeyOf(state.scope) === key) {
        if (summary.stoppedOffline) setState({ connectivity: "offline" });
        else if (summary.sent > 0) setState({ connectivity: "online" });
        // The honest «تم» stamp: only a flush that really sent.
        if (summary.sent > 0) {
          setState({ lastFlushSent: summary.sent, lastFlushAt: Date.now() });
        }
      }
    } catch {
      // Queue persistence errors must not crash the app; counts below
      // still reflect whatever is stored.
    } finally {
      flushInFlight.delete(key);
      if (state.scope && scopeKeyOf(state.scope) === key) {
        setState({ syncing: false });
        await refreshCounts();
      }
    }
  })();
  flushInFlight.set(key, run);
  return run;
}

/** Explicit user action from the banner: make pending operations due now and flush. */
export async function retryOfflinePending(): Promise<void> {
  const scope = state.scope;
  if (!scope) return;
  await queueFor(scope).retryPending();
  await refreshCounts();
  if (isCurrentScope(scope)) await flushOfflineQueue();
}

/** Explicit user action from the banner: retry rested operations. */
export async function retryOfflineRested(): Promise<void> {
  const scope = state.scope;
  if (!scope) return;
  await queueFor(scope).retryRested();
  await refreshCounts();
  if (isCurrentScope(scope)) await flushOfflineQueue();
}

/**
 * Explicit user action only: discard rested operations. When
 * `expectedScope` is given (the scope that armed the confirmation,
 * wave335 Expo-7) a scope change since arming refuses the discard
 * instead of deleting the new user's entries. Returns whether the
 * discard actually ran.
 */
export async function discardOfflineRested(expectedScope?: OfflineScope): Promise<boolean> {
  const scope = state.scope;
  if (!scope) return false;
  if (expectedScope && scopeKeyOf(expectedScope) !== scopeKeyOf(scope)) return false;
  await queueFor(scope).discardRested();
  await refreshCounts();
  // Discarding a rested save may unblock a queued close behind it.
  if (isCurrentScope(scope)) await flushOfflineQueue();
  return true;
}

/** Explicit user action only: discard quarantined corrupt entries. */
export async function discardOfflineCorrupt(expectedScope?: OfflineScope): Promise<boolean> {
  const scope = state.scope;
  if (!scope) return false;
  if (expectedScope && scopeKeyOf(expectedScope) !== scopeKeyOf(scope)) return false;
  await queueFor(scope).discardCorrupt();
  await refreshCounts();
  return true;
}

export type ReadMeta<T> = { data: T; stale: boolean; savedAt: number | null };

/** Stale indicators belong to the scope being viewed, not any scope. */
function staleApplicable(scope: OfflineScope): boolean {
  if (!state.scope || state.scope.userId !== scope.userId) return false;
  return state.scope.orgId === scope.orgId || scope.orgId === NO_ORG;
}

/**
 * A read that survives losing the connection: fresh data updates the
 * cache; a transport failure (including the weak-connection timeout)
 * serves the cached copy marked stale; a server answer is thrown as-is
 * and never masked by cache. Known-offline reads serve cache first
 * instead of waiting out a timeout, but still try the network when
 * nothing is cached — the connectivity guess may be wrong.
 *
 * If the scope changes while the network load is in flight, the result
 * is neither cached nor served from the old scope's cache: it may have
 * been fetched under the new session, and storing it under the old
 * scope's key would poison that cache. `validate` adds an identity
 * check on the payload itself (e.g. ctx.user_id) for the same reason.
 */
type CachedReadArgs<T, S> = {
  scope: OfflineScope | null;
  name: string;
  ttlMs: number;
  load: (signal: AbortSignal) => Promise<T>;
  serialize?: (value: T) => S;
  deserialize?: (stored: S) => T;
  validate?: (value: T) => boolean;
  timeoutMs?: number;
  /**
   * Instant paint (stale-while-revalidate): when a valid cached copy
   * exists it is handed to the screen immediately — marked stale in
   * the banner — while the network load below still runs and its
   * fresh result (or its server error) replaces it. The cache read
   * is the same scoped, validated, sealed-checked read as the
   * offline path; nothing new is stored and SQLite is untouched.
   * Never pass this for identity/permission reads: those must wait
   * for the server's current truth before rendering anything.
   */
  onCached?: (meta: ReadMeta<T>) => void;
  /**
   * Freshness window: a cached copy younger than this is served
   * without a network request at all. For reference data and the
   * unread badge, which several screens ask for in one open cycle
   * (badge + dashboard + «صفحتي» paid my_unread_notifications three
   * times). Never for identity/permissions or editable data.
   */
  freshMs?: number;
};

const readsInFlight = new Map<string, Promise<ReadMeta<unknown>>>();

/**
 * In-flight dedupe: concurrent reads of the same scope+name share
 * one network request (tab badge, dashboard and «صفحتي» asking for
 * the unread count together; INITIAL_SESSION racing startup). A
 * joiner still paints its cached copy instantly and still applies
 * its own validate to the shared result; the first caller's load,
 * serialize and TTL own the cache write, which is safe because one
 * cache name has one contract in api.ts/family-api.ts.
 */
export async function cachedReadMeta<T, S = T>(args: CachedReadArgs<T, S>): Promise<ReadMeta<T>> {
  const { scope, name } = args;
  if (!scope) return cachedReadMetaOnce(args);
  const key = `${scopeKeyOf(scope)}\n${name}`;
  const existing = readsInFlight.get(key);
  if (existing) {
    if (args.onCached && state.connectivity !== "offline") {
      const stored = await peekCachedValue<S>(scope, name).catch(() => null);
      if (stored !== null) {
        const deserialize = args.deserialize ?? ((value: S) => value as unknown as T);
        const data = deserialize(stored);
        if (!args.validate || args.validate(data)) {
          try {
            args.onCached({ data, stale: true, savedAt: null });
          } catch {
            // A screen that cannot paint must not break the read.
          }
        }
      }
    }
    const shared = (await existing) as ReadMeta<T>;
    if (args.validate && !args.validate(shared.data)) throw new ScopeChangedError();
    return shared;
  }
  const run = cachedReadMetaOnce(args) as Promise<ReadMeta<unknown>>;
  readsInFlight.set(key, run);
  try {
    return (await run) as ReadMeta<T>;
  } finally {
    if (readsInFlight.get(key) === run) readsInFlight.delete(key);
  }
}

async function cachedReadMetaOnce<T, S = T>(args: CachedReadArgs<T, S>): Promise<ReadMeta<T>> {
  const { scope, name, ttlMs, load } = args;
  const serialize = args.serialize ?? ((value: T) => value as unknown as S);
  const deserialize = args.deserialize ?? ((stored: S) => stored as unknown as T);
  const gen = generation;

  async function fromCache(markStale = true): Promise<ReadMeta<T> | null> {
    if (!scope || sealedUsers.has(scope.userId)) return null;
    const hit = await cache.get<S>(scope, name);
    if (!hit) return null;
    const data = deserialize(hit.data);
    if (args.validate && !args.validate(data)) {
      // Cached payload does not belong to this scope's identity:
      // remove it rather than ever serving it.
      await cache.remove(scope, name).catch(() => undefined);
      return null;
    }
    if (markStale && gen === generation && staleApplicable(scope)) {
      setState({ servingStale: true, staleSince: hit.savedAt });
    }
    return { data, stale: true, savedAt: hit.savedAt };
  }

  if (scope && state.connectivity === "offline") {
    const hit = await fromCache();
    if (hit) return hit;
  }
  let emittedSavedAt: number | null = null;
  if (scope && (args.onCached || args.freshMs)) {
    // One peek serves both: a copy inside its freshness window is
    // the answer (no request); otherwise it paints instantly while
    // revalidation continues below. A scope move during the peek
    // means the copy is no longer ours to show — drop it and let
    // the load decide.
    const hit = await fromCache(false).catch(() => null);
    if (hit && gen === generation) {
      if (args.freshMs && hit.savedAt !== null && Date.now() - hit.savedAt < args.freshMs) {
        return { data: hit.data, stale: false, savedAt: hit.savedAt };
      }
      if (args.onCached) {
        if (staleApplicable(scope)) {
          setState({ servingStale: true, staleSince: hit.savedAt });
        }
        emittedSavedAt = hit.savedAt;
        try {
          args.onCached(hit);
        } catch {
          // A screen that cannot paint must not break the read.
        }
      }
    }
  }
  try {
    const data = await withTimeoutSignal(
      (signal) => load(signal),
      args.timeoutMs ?? READ_TIMEOUT_MS,
    );
    if (args.validate && !args.validate(data)) throw new ScopeChangedError();
    noteNetworkSuccess(gen);
    if (scope && gen === generation && !sealedUsers.has(scope.userId)) {
      // Cache write failure (full storage) never fails the read.
      await cache.put(scope, name, serialize(data), ttlMs).catch(() => false);
    }
    return { data, stale: false, savedAt: Date.now() };
  } catch (err) {
    if (!isNetworkError(err)) {
      // The server answered and refused: the instantly-painted copy
      // is withdrawn by the screen, so the stale banner must not
      // keep claiming saved data is on show for this read.
      if (emittedSavedAt !== null && state.staleSince === emittedSavedAt) {
        setState({ servingStale: false, staleSince: null });
      }
      throw err;
    }
    noteNetworkFailure(gen);
    // Scope moved while loading: do not serve the old scope's cache to
    // a caller whose world has changed underneath it.
    if (gen !== generation) throw err;
    const hit = await fromCache();
    if (hit) return hit;
    throw err;
  }
}

export async function cachedRead<T, S = T>(
  args: Parameters<typeof cachedReadMeta<T, S>>[0],
): Promise<T> {
  return (await cachedReadMeta(args)).data;
}

/**
 * Patch a cached value in place (e.g. reflect a queued attendance save
 * or close in the cached register, so reopening it offline shows the
 * state the user just created). No-op when nothing is cached, when the
 * scope's user is no longer signed in, or when a clear/scope change
 * happened while patching — a patch must never resurrect wiped cache.
 */
/**
 * Read-only peek at a cached value: no network, no stale flag, no
 * writes. For the opening mosaic, which needs the signed-in school's
 * name from the local cache before the context load lands — and must
 * never show it once the user is sealed (signed out) or the scope has
 * moved to someone else.
 */
export async function peekCachedValue<T>(scope: OfflineScope, name: string): Promise<T | null> {
  if (sealedUsers.has(scope.userId)) return null;
  if (state.scope?.userId !== scope.userId) return null;
  const hit = await cache.get<T>(scope, name).catch(() => null);
  if (!hit) return null;
  if (sealedUsers.has(scope.userId) || state.scope?.userId !== scope.userId) return null;
  return hit.data;
}

export async function updateCachedValue<T>(
  scope: OfflineScope,
  name: string,
  ttlMs: number,
  patch: (value: T) => T,
): Promise<void> {
  const gen = generation;
  if (sealedUsers.has(scope.userId) || state.scope?.userId !== scope.userId) return;
  const hit = await cache.get<T>(scope, name);
  if (!hit) return;
  if (gen !== generation || sealedUsers.has(scope.userId)) return;
  if (state.scope?.userId !== scope.userId) return;
  await cache.put(scope, name, patch(hit.data), ttlMs).catch(() => false);
}

export type WriteOutcome<T> = { queued: boolean; value: T | null };

/**
 * Queue operations atomically under `scope` (save + close). The caller
 * asserts the scope is current when the user acts; if the user switches
 * while a send is failing, the batch still lands sealed under its
 * owner's scope rather than being lost or sent under the new session.
 * Throws QueueFullError — with nothing persisted — past the limits.
 */
export async function enqueueOfflineBatch(
  payloads: QueuedOpPayload[],
  scope: OfflineScope,
): Promise<void> {
  await queueFor(scope).enqueueMany(payloads);
  await refreshCounts();
}

/**
 * A write that survives losing the connection: sent now when possible;
 * on a transport failure (or when already known offline) it is persisted
 * in the current scope's queue and reported as queued, so the screen can
 * say «حُفظ محلياً وسيُزامن» instead of showing an error. A server
 * rejection is thrown — queueing it would only replay the rejection.
 * `expectedScope`, when given, must still be the signed-in scope or
 * nothing is sent or queued under the wrong organization.
 */
export async function writeOrQueue<T>(
  payload: QueuedOpPayload,
  send: (signal: AbortSignal) => Promise<T>,
  expectedScope?: OfflineScope,
): Promise<WriteOutcome<T>> {
  const scope = state.scope;
  if (expectedScope) assertOfflineScope(expectedScope);
  // No organization chosen yet: there is no queue this write could
  // belong to, so send directly and let failure surface honestly.
  if (!scope || scope.orgId === NO_ORG) {
    return {
      queued: false,
      value: await withTimeoutSignal((signal) => send(signal), WRITE_TIMEOUT_MS),
    };
  }
  const gen = generation;
  if (state.connectivity === "offline") {
    await queueFor(scope).enqueue(payload);
    await refreshCounts();
    return { queued: true, value: null };
  }
  try {
    assertOfflineScope(scope);
    const value = await withTimeoutSignal((signal) => send(signal), WRITE_TIMEOUT_MS);
    noteNetworkSuccess(gen);
    return { queued: false, value };
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    noteNetworkFailure(gen);
    // Queue under the scope that owned the write when it started, even
    // if the user switched meanwhile: the operation stays sealed to
    // its owner and is never sent under the new session.
    await queueFor(scope).enqueue(payload);
    await refreshCounts();
    return { queued: true, value: null };
  }
}

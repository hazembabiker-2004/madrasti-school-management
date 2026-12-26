// Offline core: pure, dependency-free building blocks for working without
// a connection. No React, no React Native, no network — the runtime wiring
// (AsyncStorage, AppState, connectivity state) lives in offline-store.ts,
// and everything here is unit-tested in offline.test.ts.
//
// Two rules shape the whole layer:
// 1. Every cached read and every queued write is scoped to one
//    user + organization pair, in the storage key AND inside the stored
//    envelope, so one account's data can never be served to another.
// 2. Only transport failures (no connection, timeout, gateway 5xx) are
//    "offline". A server answer — RLS denial, validation, conflict — is
//    final and is never queued, retried forever, or hidden behind cache.

import type { KeyValueStore } from "./secure-storage";

export type OfflineScope = { userId: string; orgId: string };

/** Scope for reads that precede organization choice (my_context). */
export const NO_ORG = "_";

const PREFIX = "madrasti.offline.v1";

/**
 * Encode one storage-key segment. encodeURIComponent leaves "." alone,
 * which is our segment separator — without escaping it, scopes "a.b/c"
 * and "a/b.c" collide on one key. The reserved index/orgs segment names
 * are escaped too so a scope or entry literally named "__index" cannot
 * alias the bookkeeping keys. UUIDs and ordinary names are unaffected,
 * so existing keys keep working.
 */
export function encodeSegment(segment: string): string {
  const encoded = encodeURIComponent(segment).replace(/\./g, "%2E");
  if (encoded === "__index" || encoded === "__orgs") {
    return `%5F%5F${encoded.slice(2)}`;
  }
  return encoded;
}

/** Real UTF-8 byte length (Arabic text is 2 bytes per character). */
export function utf8Bytes(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      // High surrogate: the pair encodes one 4-byte code point. A lone
      // surrogate encodes as the 3-byte replacement character.
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

// ---------------------------------------------------------------- errors

export class NetworkTimeoutError extends Error {
  readonly code = "offline_timeout";
  constructor(ms: number) {
    super(`Request timed out after ${ms}ms`);
    this.name = "NetworkTimeoutError";
  }
}

export class QueueFullError extends Error {
  readonly code = "offline_queue_full";
  constructor(limit: number) {
    super(`Offline queue is full (${limit} operations)`);
    this.name = "QueueFullError";
  }
}

/**
 * The signed-in user/organization changed while work for the previous
 * scope was in flight. Never a network failure and never a server
 * rejection: the operation stays queued, untouched, for its owner.
 */
export class ScopeChangedError extends Error {
  readonly code = "offline_scope_changed";
  constructor() {
    super("Offline scope changed during the operation");
    this.name = "ScopeChangedError";
  }
}

const NETWORK_MESSAGE =
  /network request failed|failed to fetch|fetch failed|network error|appears to be offline|connection (was )?(lost|reset|refused|closed)|socket|enotfound|econnreset|econnrefused|etimedout|eai_again|dns/i;

// Codes that describe the transport itself, not a server answer.
const TRANSPORT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EPIPE",
]);

function recordOf(err: unknown): Record<string, unknown> | null {
  return typeof err === "object" && err !== null ? (err as Record<string, unknown>) : null;
}

/**
 * True only for transport failures: no connection, our own timeout, an
 * aborted fetch, or a transient gateway status (0/408/429/502/503/504).
 * Classification order is deliberate:
 * 1. A non-empty server code (PostgREST/SQLSTATE/auth) is decisive —
 *    the database answered, whatever the status or message text says
 *    (a 503 carrying PGRST301, or an AbortError carrying a code, is a
 *    server answer, not offline).
 * 2. An HTTP status is decisive next: gateway statuses are transport,
 *    every other 4xx/5xx (including 500/501) is a server answer.
 * 3. Only then do the error name and message get a say.
 * Unknown errors default to server errors: showing an error the user can
 * retry beats silently queueing something that will never succeed.
 */
export function isNetworkError(err: unknown): boolean {
  if (err instanceof NetworkTimeoutError) return true;
  if (err instanceof ScopeChangedError) return false;
  const rec = recordOf(err);
  if (!rec) return false;
  if (typeof rec.code === "string" && rec.code.length > 0) {
    return TRANSPORT_CODES.has(rec.code.toUpperCase());
  }
  const status = typeof rec.status === "number" ? rec.status : null;
  if (status !== null && status >= 400) {
    return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
  }
  if (status === 0) return true;
  const name = typeof rec.name === "string" ? rec.name : "";
  if (name === "AbortError" || name === "AuthRetryableFetchError") return true;
  const message = typeof rec.message === "string" ? rec.message : "";
  return NETWORK_MESSAGE.test(message);
}

/** Short, payload-free description kept on a failed queued operation. */
export function describeError(err: unknown): string {
  const rec = recordOf(err);
  const code = rec && typeof rec.code === "string" && rec.code ? `${rec.code}: ` : "";
  const message =
    rec && typeof rec.message === "string" && rec.message ? rec.message : "unknown error";
  return `${code}${message}`.slice(0, 200);
}

/**
 * Race a request against a deadline. On a weak connection a request that
 * hangs for a minute is worse than one that fails in seconds and falls
 * back to cache/queue, so expiry rejects as a network failure. The
 * Prefer withTimeoutSignal where the request accepts an AbortSignal
 * (wave335 Expo-2); this bare race remains for promises that cannot
 * be cancelled (auth calls), whose late completion is guarded by the
 * caller instead.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new NetworkTimeoutError(ms)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Deadline with REAL cancellation (wave335 Expo-2): the factory
 * receives an AbortSignal (supabase-js builders accept it via
 * .abortSignal(signal)); on expiry the signal aborts so the socket
 * actually closes instead of the request completing later under
 * whatever session is current then. The rejection is still
 * NetworkTimeoutError, so offline classification is unchanged.
 */
export function withTimeoutSignal<T>(
  start: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Reject first: aborting synchronously rejects the work with
      // AbortError, and the caller must see the timeout classification.
      reject(new NetworkTimeoutError(ms));
      controller.abort();
    }, ms);
  });
  let work: Promise<T>;
  try {
    work = start(controller.signal);
  } catch (err) {
    clearTimeout(timer);
    return Promise.reject(err);
  }
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Deadline for one Auth HTTP call (sign-in, refresh, updateUser…). */
export const AUTH_FETCH_TIMEOUT_MS = 20_000;

/**
 * Auth endpoints are excluded from the session-switch abort tracker
 * (aborting sign-in/refresh mid-flight would break the session change
 * itself), but they must not hang forever either (pentest5): this
 * wrapper gives every `/auth/v1/` call a hard deadline with REAL
 * cancellation — on expiry the socket aborts, so a late completion
 * cannot land under whatever session is current then. Non-Auth
 * requests pass through untouched (the tracker bounds those).
 */
export function createAuthTimeoutFetch(
  fetchFn: FetchLike,
  timeoutMs: number = AUTH_FETCH_TIMEOUT_MS,
): FetchLike {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("/auth/v1/")) return fetchFn(input, init);
    const controller = new AbortController();
    const callerSignal = init?.signal;
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    (timer as unknown as { unref?: () => void }).unref?.();
    return fetchFn(input, { ...init, signal: controller.signal }).finally(() => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    });
  };
}

/**
 * Tracks in-flight data requests so a session switch can abort them
 * all at once (wave335 Expo-2): an RPC loop started under user A must
 * not keep paging — or land its writes — under user B's token after a
 * deep-link sign-in. Auth endpoints are excluded by the caller via
 * `shouldTrack` (aborting a token refresh/sign-in mid-flight would
 * break the very session change being processed). Each tracked
 * request gets its own controller linked to the caller's signal.
 */
export function createRequestTracker(
  fetchFn: FetchLike,
  shouldTrack: (url: string) => boolean = () => true,
): { fetch: FetchLike; abortAll: () => number; pending: () => number } {
  const controllers = new Set<AbortController>();
  const trackedFetch: FetchLike = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!shouldTrack(url)) return fetchFn(input, init);
    const controller = new AbortController();
    controllers.add(controller);
    const callerSignal = init?.signal;
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
    return fetchFn(input, { ...init, signal: controller.signal }).finally(() => {
      controllers.delete(controller);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    });
  };
  return {
    fetch: trackedFetch,
    abortAll: () => {
      const count = controllers.size;
      for (const controller of controllers) controller.abort();
      controllers.clear();
      return count;
    },
    pending: () => controllers.size,
  };
}

// ----------------------------------------------------------------- cache

export type CacheLimits = {
  /** Entries kept per user+org scope; oldest evicted first. */
  maxEntries: number;
  /** Total UTF-8 bytes per scope. */
  maxBytes: number;
  /** A single entry larger than this is simply not cached. */
  maxEntryBytes: number;
  /**
   * Total UTF-8 bytes across every scope on the device (shared phones
   * must not grow without bound). Enforced best-effort from the scope
   * indexes when the store can enumerate keys.
   */
  globalMaxBytes?: number;
};

export const DEFAULT_CACHE_LIMITS: CacheLimits = {
  maxEntries: 60,
  maxBytes: 4_000_000,
  maxEntryBytes: 512_000,
  globalMaxBytes: 8_000_000,
};

/** No cached read may claim a longer life than this, however it was written. */
export const MAX_CACHE_TTL_MS = 8 * 24 * 60 * 60 * 1000;
/** Quarantined corrupt cache bytes are deleted after this, not kept forever. */
export const CACHE_QUARANTINE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Quarantine bounds (pentest5): one corrupt entry keeps at most this
 * many bytes (a forged megabyte value must not be copied wholesale
 * into quarantine), and the device keeps at most this many
 * quarantined entries / total bytes across every scope — oldest
 * evicted first, stamps (`.corrupt.at`) swept with their entries and
 * orphan stamps removed. Before this, quarantine grew without bound
 * and expiry only ran when that exact entry was read again.
 */
export const CACHE_QUARANTINE_MAX_ENTRY_BYTES = 128_000;
export const CACHE_QUARANTINE_MAX_ENTRIES = 50;
export const CACHE_QUARANTINE_MAX_BYTES = 1_000_000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

type CacheEnvelope = {
  v: 1;
  userId: string;
  orgId: string;
  savedAt: number;
  expiresAt: number;
  data: unknown;
};

type IndexEntry = { name: string; savedAt: number; bytes: number };

export type CachedValue<T> = { data: T; savedAt: number; expiresAt: number };

function scopeKey(scope: OfflineScope): string {
  return `${PREFIX}.cache.${encodeSegment(scope.userId)}.${encodeSegment(scope.orgId)}`;
}

function entryKey(scope: OfflineScope, name: string): string {
  return `${scopeKey(scope)}.${encodeSegment(name)}`;
}

function orgsKey(userId: string): string {
  return `${PREFIX}.cache.${encodeSegment(userId)}.__orgs`;
}

function isIndexEntry(value: unknown): value is IndexEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as IndexEntry;
  return (
    typeof entry.name === "string" &&
    entry.name.length > 0 &&
    typeof entry.savedAt === "number" &&
    Number.isFinite(entry.savedAt) &&
    entry.savedAt >= 0 &&
    typeof entry.bytes === "number" &&
    Number.isFinite(entry.bytes) &&
    entry.bytes >= 0
  );
}

/**
 * A stored envelope is only served when its identity matches the scope
 * AND its timestamps are sane: finite, not from the future, expiry after
 * save and within the maximum TTL — a forged far-future expiry must not
 * make stale data immortal.
 */
function validEnvelope(value: unknown, scope: OfflineScope, at: number): value is CacheEnvelope {
  if (typeof value !== "object" || value === null) return false;
  const envelope = value as CacheEnvelope;
  return (
    envelope.v === 1 &&
    envelope.userId === scope.userId &&
    envelope.orgId === scope.orgId &&
    typeof envelope.savedAt === "number" &&
    Number.isFinite(envelope.savedAt) &&
    envelope.savedAt >= 0 &&
    envelope.savedAt <= at + CLOCK_SKEW_MS &&
    typeof envelope.expiresAt === "number" &&
    Number.isFinite(envelope.expiresAt) &&
    envelope.expiresAt > envelope.savedAt &&
    envelope.expiresAt - envelope.savedAt <= MAX_CACHE_TTL_MS &&
    "data" in envelope
  );
}

/**
 * Read cache over any key-value store (AsyncStorage in the app, a Map in
 * tests). Holds display data only — never a session, token, or secret;
 * the session stays in secure storage. Entries carry a TTL and are
 * evicted oldest-first past the scope limits. Operations serialize on an
 * internal chain so concurrent reads/writes cannot tear the index.
 *
 * Corrupt entries are quarantined under a `.corrupt` sibling key instead
 * of being silently overwritten, and clearing enumerates the store's
 * real keys (when supported) so a corrupt index/orgs list can never
 * leave a previous user's cached reads behind after sign-out.
 */
export function createOfflineCache(
  store: KeyValueStore,
  limits: CacheLimits = DEFAULT_CACHE_LIMITS,
  now: () => number = Date.now,
) {
  let chain: Promise<unknown> = Promise.resolve();
  function serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = chain.then(work, work);
    chain = run.catch(() => undefined);
    return run;
  }

  async function allKeys(): Promise<readonly string[] | null> {
    if (!store.getAllKeys) return null;
    try {
      return await store.getAllKeys();
    } catch {
      return null;
    }
  }

  /**
   * Quarantine corrupt bytes with a timestamp sibling so they expire
   * (CACHE_QUARANTINE_TTL_MS) instead of living forever. Legacy
   * quarantine without a stamp is stamped on first sight.
   */
  async function quarantineRaw(key: string, raw: string): Promise<void> {
    // Bounded copy: enough bytes to identify the corruption, never a
    // wholesale duplicate of a forged oversize value.
    const bounded =
      utf8Bytes(raw) > CACHE_QUARANTINE_MAX_ENTRY_BYTES
        ? `${raw.slice(0, CACHE_QUARANTINE_MAX_ENTRY_BYTES)}…[truncated ${utf8Bytes(raw)} bytes]`
        : raw;
    await store.setItem(`${key}.corrupt`, bounded).catch(() => undefined);
    await store.setItem(`${key}.corrupt.at`, String(now())).catch(() => undefined);
    await sweepQuarantine();
  }

  /**
   * Device-wide quarantine sweep (pentest5): expired entries and
   * orphan stamps are deleted, then oldest entries are evicted
   * until the count/byte caps hold. Enumeration-based; without key
   * enumeration the per-entry TTL in pruneQuarantine still applies.
   */
  async function sweepQuarantine(): Promise<void> {
    const keys = await allKeys();
    if (!keys) return;
    const corruptKeys = keys.filter(
      (key) => key.startsWith(`${PREFIX}.cache.`) && key.endsWith(".corrupt"),
    );
    const stampKeys = new Set(
      keys.filter((key) => key.startsWith(`${PREFIX}.cache.`) && key.endsWith(".corrupt.at")),
    );
    type Item = { key: string; at: number; bytes: number };
    const items: Item[] = [];
    for (const key of corruptKeys) {
      const stampRaw = await store.getItem(`${key}.at`).catch(() => null);
      const at = stampRaw === null ? Number.NaN : Number(stampRaw);
      if (!Number.isFinite(at) || at <= now() - CACHE_QUARANTINE_TTL_MS) {
        // Expired (or unstamped legacy past first sight is stamped by
        // pruneQuarantine; a stamp-less entry here has no provable
        // age, so it expires rather than living forever).
        if (stampRaw !== null) {
          await store.removeItem(key).catch(() => undefined);
          await store.removeItem(`${key}.at`).catch(() => undefined);
          stampKeys.delete(`${key}.at`);
          continue;
        }
        await store.setItem(`${key}.at`, String(now())).catch(() => undefined);
        items.push({
          key,
          at: now(),
          bytes: utf8Bytes((await store.getItem(key).catch(() => null)) ?? ""),
        });
        continue;
      }
      stampKeys.delete(`${key}.at`);
      items.push({
        key,
        at,
        bytes: utf8Bytes((await store.getItem(key).catch(() => null)) ?? ""),
      });
    }
    // Orphan stamps whose entry is gone.
    for (const stampKey of stampKeys) {
      if (!corruptKeys.includes(stampKey.slice(0, -".at".length))) {
        await store.removeItem(stampKey).catch(() => undefined);
      }
    }
    items.sort((a, b) => a.at - b.at);
    let total = items.reduce((sum, item) => sum + item.bytes, 0);
    while (items.length > CACHE_QUARANTINE_MAX_ENTRIES || total > CACHE_QUARANTINE_MAX_BYTES) {
      const victim = items.shift();
      if (!victim) break;
      total -= victim.bytes;
      await store.removeItem(victim.key).catch(() => undefined);
      await store.removeItem(`${victim.key}.at`).catch(() => undefined);
    }
  }

  async function pruneQuarantine(key: string): Promise<void> {
    const stamp = await store.getItem(`${key}.corrupt.at`).catch(() => null);
    if (stamp === null) {
      const existing = await store.getItem(`${key}.corrupt`).catch(() => null);
      if (existing !== null) {
        await store.setItem(`${key}.corrupt.at`, String(now())).catch(() => undefined);
      }
      return;
    }
    const at = Number(stamp);
    if (!Number.isFinite(at) || at <= now() - CACHE_QUARANTINE_TTL_MS) {
      await store.removeItem(`${key}.corrupt`).catch(() => undefined);
      await store.removeItem(`${key}.corrupt.at`).catch(() => undefined);
    }
  }

  /** Rebuild a scope index from its real entry keys (index lost/corrupt). */
  async function rebuildIndex(scope: OfflineScope): Promise<IndexEntry[]> {
    const keys = await allKeys();
    if (!keys) return [];
    const prefix = `${scopeKey(scope)}.`;
    const entries: IndexEntry[] = [];
    for (const key of keys) {
      if (!key.startsWith(prefix)) continue;
      const segment = key.slice(prefix.length);
      if (segment === "__index" || segment.endsWith(".corrupt") || segment.endsWith(".corrupt.at"))
        continue;
      let name: string;
      try {
        name = decodeURIComponent(segment);
      } catch {
        continue;
      }
      const raw = await store.getItem(key).catch(() => null);
      if (!raw) continue;
      let savedAt = 0;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (validEnvelope(parsed, scope, now())) savedAt = parsed.savedAt;
      } catch {
        // Corrupt entry: tracked so limits/clearing still account for it;
        // get() quarantines it when read.
      }
      entries.push({ name, savedAt, bytes: utf8Bytes(raw) });
    }
    return entries;
  }

  async function readIndex(scope: OfflineScope): Promise<IndexEntry[]> {
    const raw = await store.getItem(`${scopeKey(scope)}.__index`).catch(() => null);
    if (raw !== null) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.every(isIndexEntry)) return parsed;
      } catch {
        // fall through to rebuild
      }
      // Corrupt index: preserve its bytes, then rebuild from real keys
      // instead of pretending the scope is empty.
      await quarantineRaw(`${scopeKey(scope)}.__index`, raw);
      return rebuildIndex(scope);
    }
    // No index: entries may still exist (index write lost). Rebuild so
    // they stay accounted and clearable.
    return rebuildIndex(scope);
  }

  async function writeIndex(scope: OfflineScope, index: IndexEntry[]): Promise<void> {
    await store.setItem(`${scopeKey(scope)}.__index`, JSON.stringify(index));
    // Remember which orgs this user has cache for, so sign-out can clear
    // every org of that user even on a store without key enumeration.
    try {
      const raw = await store.getItem(orgsKey(scope.userId));
      const orgs: unknown = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(orgs) ? orgs.filter((o) => typeof o === "string") : [];
      if (!list.includes(scope.orgId)) {
        list.push(scope.orgId);
        await store.setItem(orgsKey(scope.userId), JSON.stringify(list));
      }
    } catch {
      // Best effort: enumeration (or the scope index) still allows clearing.
    }
  }

  async function removeEntry(scope: OfflineScope, name: string): Promise<void> {
    await store.removeItem(entryKey(scope, name));
    const index = (await readIndex(scope)).filter((e) => e.name !== name);
    await store.setItem(`${scopeKey(scope)}.__index`, JSON.stringify(index));
  }

  /** Evict oldest entries across all scopes until the device cap holds. */
  async function enforceGlobalCap(keepKey: string): Promise<void> {
    const cap = limits.globalMaxBytes;
    if (!cap) return;
    const keys = await allKeys();
    if (!keys) return;
    type Candidate = {
      entryKey: string;
      indexKey: string;
      name: string;
      savedAt: number;
      bytes: number;
    };
    const candidates: Candidate[] = [];
    let total = 0;
    for (const key of keys) {
      if (!key.startsWith(`${PREFIX}.cache.`) || !key.endsWith(".__index")) continue;
      const raw = await store.getItem(key).catch(() => null);
      if (!raw) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;
      const base = key.slice(0, -".__index".length);
      for (const entry of parsed) {
        if (!isIndexEntry(entry)) continue;
        total += entry.bytes;
        candidates.push({
          entryKey: `${base}.${encodeSegment(entry.name)}`,
          indexKey: key,
          name: entry.name,
          savedAt: entry.savedAt,
          bytes: entry.bytes,
        });
      }
    }
    if (total <= cap) return;
    candidates.sort((a, b) => a.savedAt - b.savedAt);
    const touchedIndexes = new Map<string, Set<string>>();
    for (const victim of candidates) {
      if (total <= cap) break;
      if (victim.entryKey === keepKey) continue;
      total -= victim.bytes;
      await store.removeItem(victim.entryKey).catch(() => undefined);
      const names = touchedIndexes.get(victim.indexKey) ?? new Set<string>();
      names.add(victim.name);
      touchedIndexes.set(victim.indexKey, names);
    }
    for (const [indexKey, names] of touchedIndexes) {
      const raw = await store.getItem(indexKey).catch(() => null);
      if (!raw) continue;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) continue;
        const kept = parsed.filter((e) => isIndexEntry(e) && !names.has(e.name));
        await store.setItem(indexKey, JSON.stringify(kept));
      } catch {
        // Index will be rebuilt/quarantined on next read of that scope.
      }
    }
  }

  async function clearByPrefix(prefix: string): Promise<boolean> {
    const keys = await allKeys();
    if (!keys) return false;
    for (const key of keys) {
      if (key.startsWith(prefix)) await store.removeItem(key);
    }
    return true;
  }

  return {
    /** Cached value, or null when absent, expired, or not this scope's. */
    get<T>(scope: OfflineScope, name: string): Promise<CachedValue<T> | null> {
      return serialized(async () => {
        const key = entryKey(scope, name);
        await pruneQuarantine(key);
        const raw = await store.getItem(key).catch(() => null);
        if (raw === null) return null;
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = null;
        }
        if (!validEnvelope(parsed, scope, now())) {
          const claimsOtherScope =
            typeof parsed === "object" &&
            parsed !== null &&
            ((parsed as CacheEnvelope).userId !== scope.userId ||
              (parsed as CacheEnvelope).orgId !== scope.orgId) &&
            typeof (parsed as CacheEnvelope).userId === "string";
          if (!claimsOtherScope) {
            // Corrupt/forged bytes of this scope are quarantined, never
            // silently overwritten; a foreign envelope is simply deleted
            // (its owner's original lives under their own key).
            await quarantineRaw(key, raw);
          }
          await removeEntry(scope, name);
          return null;
        }
        if (parsed.expiresAt <= now()) {
          await removeEntry(scope, name);
          return null;
        }
        return {
          data: parsed.data as T,
          savedAt: parsed.savedAt,
          expiresAt: parsed.expiresAt,
        };
      });
    },

    /** Store a value; false when it exceeds the per-entry size limit. */
    put<T>(scope: OfflineScope, name: string, data: T, ttlMs: number): Promise<boolean> {
      return serialized(async () => {
        const savedAt = now();
        const envelope: CacheEnvelope = {
          v: 1,
          userId: scope.userId,
          orgId: scope.orgId,
          savedAt,
          expiresAt: savedAt + Math.min(Math.max(ttlMs, 0), MAX_CACHE_TTL_MS),
          data,
        };
        const raw = JSON.stringify(envelope);
        const bytes = utf8Bytes(raw);
        if (bytes > limits.maxEntryBytes) return false;
        await store.setItem(entryKey(scope, name), raw);
        let index = (await readIndex(scope)).filter((e) => e.name !== name);
        index.push({ name, savedAt, bytes });
        // Evict oldest until the scope is back within both limits; the
        // entry just written is newest, so it is evicted last.
        index.sort((a, b) => a.savedAt - b.savedAt);
        let total = index.reduce((sum, e) => sum + e.bytes, 0);
        while (index.length > limits.maxEntries || total > limits.maxBytes) {
          const victim = index.shift();
          if (!victim) break;
          total -= victim.bytes;
          await store.removeItem(entryKey(scope, victim.name));
        }
        await writeIndex(scope, index);
        await enforceGlobalCap(entryKey(scope, name));
        // Quarantine expiry/caps also run on ordinary writes, not
        // only when new corruption arrives (pentest5).
        await sweepQuarantine();
        return true;
      });
    },

    remove(scope: OfflineScope, name: string): Promise<void> {
      return serialized(() => removeEntry(scope, name));
    },

    /** Drop every cached read of one user+org scope. */
    clearScope(scope: OfflineScope): Promise<void> {
      return serialized(async () => {
        // Enumeration first: a corrupt index must not strand entries.
        if (await clearByPrefix(`${scopeKey(scope)}.`)) return;
        const index = await readIndex(scope);
        for (const entry of index) await store.removeItem(entryKey(scope, entry.name));
        await store.removeItem(`${scopeKey(scope)}.__index`);
      });
    },

    /**
     * Drop every cached read of organizations the user is no longer an
     * active member of (removed/suspended, confirmed by a fresh server
     * context). The no-org context scope always survives. Returns the
     * purged organization ids. Queued writes are deliberately untouched:
     * they stay sealed under their scope and are never flushed for a
     * non-active org, rather than being silently deleted.
     */
    clearOrgsExcept(userId: string, keepOrgIds: ReadonlySet<string>): Promise<string[]> {
      return serialized(async () => {
        const keep = new Set([...keepOrgIds, NO_ORG]);
        const purged = new Set<string>();
        const prefix = `${PREFIX}.cache.${encodeSegment(userId)}.`;
        const keys = await allKeys();
        if (keys) {
          for (const key of keys) {
            if (!key.startsWith(prefix)) continue;
            const orgSegment = key.slice(prefix.length).split(".")[0] as string;
            if (orgSegment === "__orgs") continue;
            let orgId: string;
            try {
              orgId = decodeURIComponent(orgSegment);
            } catch {
              continue;
            }
            if (keep.has(orgId)) continue;
            await store.removeItem(key);
            purged.add(orgId);
          }
        } else {
          // No enumeration: fall back to the orgs bookkeeping list.
          let orgs: string[] = [];
          try {
            const raw = await store.getItem(orgsKey(userId));
            const parsed: unknown = raw ? JSON.parse(raw) : [];
            if (Array.isArray(parsed)) orgs = parsed.filter((o) => typeof o === "string");
          } catch {
            orgs = [];
          }
          for (const orgId of orgs) {
            if (keep.has(orgId)) continue;
            const scope = { userId, orgId };
            const index = await readIndex(scope);
            for (const entry of index) await store.removeItem(entryKey(scope, entry.name));
            await store.removeItem(`${scopeKey(scope)}.__index`);
            purged.add(orgId);
          }
        }
        if (purged.size > 0) {
          // Keep the bookkeeping list honest for stores without
          // enumeration; best effort, enumeration is authoritative.
          try {
            const raw = await store.getItem(orgsKey(userId));
            const parsed: unknown = raw ? JSON.parse(raw) : [];
            const list = Array.isArray(parsed)
              ? parsed.filter((o) => typeof o === "string" && keep.has(o))
              : [];
            await store.setItem(orgsKey(userId), JSON.stringify(list));
          } catch {
            // Ignored: purged entries are already gone.
          }
        }
        return [...purged];
      });
    },

    /** Drop every cached read of a user, across all their organizations. */
    clearUser(userId: string): Promise<void> {
      return serialized(async () => {
        // Enumeration first: a corrupt __orgs/__index must not strand
        // another org's entries past sign-out.
        if (await clearByPrefix(`${PREFIX}.cache.${encodeSegment(userId)}.`)) return;
        let orgs: string[] = [NO_ORG];
        try {
          const raw = await store.getItem(orgsKey(userId));
          const parsed: unknown = raw ? JSON.parse(raw) : [];
          if (Array.isArray(parsed)) {
            orgs = [...new Set([NO_ORG, ...parsed.filter((o) => typeof o === "string")])];
          }
        } catch {
          // Fall through with the no-org scope; per-scope keys of other
          // orgs stay unreachable because keys embed this user id and the
          // next sign-in of a different user never reads them.
        }
        for (const orgId of orgs) {
          const scope = { userId, orgId };
          const index = await readIndex(scope);
          for (const entry of index) await store.removeItem(entryKey(scope, entry.name));
          await store.removeItem(`${scopeKey(scope)}.__index`);
        }
        await store.removeItem(orgsKey(userId));
      });
    },
  };
}

export type OfflineCache = ReturnType<typeof createOfflineCache>;

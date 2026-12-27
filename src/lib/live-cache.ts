import type { QueryClient, QueryKey } from "@tanstack/react-query";

import type { PermRow } from "@/lib/org";

/**
 * Unified live cache for the web app (UI/UX wave 2026-12-27).
 *
 * One policy, stated once: data already on screen stays on screen
 * (instant display), freshness is a background concern (stale data
 * refetches without blanking the page), and nothing is ever shown
 * across an isolation boundary. The boundary is the cache scope —
 * signed-in user, organization (school), branch and role — and it is
 * part of every bundled query key, so a previous user / school /
 * branch / role can never be rendered for the current one, not even
 * as placeholder data. Existing per-domain keys already carry the
 * organization (and branch where branch-scoped); the in-memory cache
 * is cleared on identity change by RequireAuth and the on-device
 * read cache is keyed by user+organization in offline.ts. This module
 * is the single place that defines the scope, the freshness policy,
 * in-flight deduplication with reference-counted cancellation, and
 * the request counter the page baseline is measured against.
 *
 * No artificial delay anywhere: stale-while-revalidate shows what is
 * already known and refreshes immediately in the background; the UI
 * says so honestly (CacheFreshness) with the real saved-at time.
 */

export type CacheScope = {
  userId: string;
  /** Organization (school) id, or "self" for account-wide data. */
  orgId: string;
  /** Branch id, or null for the whole organization. */
  branchId: string | null;
  /** Coarse role plus permission fingerprint (see roleFingerprint). */
  role: string;
};

/**
 * A stable fingerprint of what this member may do, so a permission
 * change (role edited, branch denied) is a different cache scope and
 * the old scope's bundle is never displayed under the new rights.
 * FNV-1a over the sorted permission rows — a key segment, not a
 * security token; the database stays the authority.
 */
export function roleFingerprint(role: string, rows: readonly PermRow[] | null | undefined): string {
  const parts = (rows ?? [])
    .map(
      (row) =>
        `${row.permission_key}:${row.org_wide ? "all" : [...row.branch_ids].sort().join(",")}` +
        `${row.denied_branch_ids?.length ? `!${[...row.denied_branch_ids].sort().join(",")}` : ""}`,
    )
    .sort();
  let hash = 0x811c9dc5;
  const text = parts.join(";");
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${role}:${parts.length}:${hash.toString(36)}`;
}

export function scopeSegment(scope: CacheScope): string {
  return [scope.userId, scope.orgId, scope.branchId ?? "all-branches", scope.role]
    .map((part) => encodeURIComponent(part))
    .join("/");
}

/** Query key for a bundled/scoped query: scope first, then the name. */
export function scopedQueryKey(
  scope: CacheScope,
  ...parts: readonly (string | number)[]
): QueryKey {
  return ["madrasti", scopeSegment(scope), ...parts];
}

export function keyInScope(key: QueryKey, scope: CacheScope): boolean {
  return key[0] === "madrasti" && key[1] === scopeSegment(scope);
}

/**
 * Drop every scoped bundle that is not the current scope (user,
 * school, branch or role changed). Per-domain keys are left alone:
 * they carry their own organization segment and are cleared whole on
 * identity change. Returns how many entries were removed.
 */
export function purgeOtherScopes(queryClient: QueryClient, scope: CacheScope): number {
  const stale = queryClient
    .getQueryCache()
    .getAll()
    .filter((query) => query.queryKey[0] === "madrasti" && !keyInScope(query.queryKey, scope));
  for (const query of stale) queryClient.removeQueries({ queryKey: query.queryKey, exact: true });
  return stale.length;
}

/**
 * placeholderData that can never cross the isolation boundary:
 * previous data is shown only while the new query is in the exact
 * same scope (e.g. a filter changed). A different user/school/
 * branch/role gets no placeholder — the honest skeleton instead.
 */
export function sameScopePlaceholder<T>(
  scope: CacheScope,
): (
  previousData: T | undefined,
  previousQuery: { queryKey: QueryKey } | undefined,
) => T | undefined {
  return (previousData, previousQuery) =>
    previousQuery && keyInScope(previousQuery.queryKey, scope) ? previousData : undefined;
}

/** The one freshness policy every web query inherits (query-client). */
export const LIVE_CACHE_POLICY = {
  /** Data younger than this is shown as-is, no request at all. */
  staleTimeMs: 30_000,
  /** Inactive data stays for instant back-navigation this long. */
  gcTimeMs: 30 * 60_000,
  /** Identity/permissions: slower-changing, still background-refreshed. */
  identityStaleTimeMs: 60_000,
} as const;

export type CacheDisplayState =
  "loading" | "instant-fresh" | "instant-refreshing" | "instant-stale";

/**
 * What the person should be told about what is on screen. Cached data
 * is always displayed instantly; the state only decides the honest
 * caption: fresh, refreshing in the background right now, or saved
 * earlier (offline / refresh failed) with its real timestamp.
 */
export function cacheDisplayState(input: {
  hasData: boolean;
  dataUpdatedAt: number;
  isFetching: boolean;
  now?: number;
  staleTimeMs?: number;
}): CacheDisplayState {
  if (!input.hasData) return "loading";
  if (input.isFetching) return "instant-refreshing";
  const age = (input.now ?? Date.now()) - input.dataUpdatedAt;
  return age <= (input.staleTimeMs ?? LIVE_CACHE_POLICY.staleTimeMs)
    ? "instant-fresh"
    : "instant-stale";
}

/* ------------------------------------------------------------------ */
/* Request counting: the runtime twin of scripts/measure-page-requests */
/* ------------------------------------------------------------------ */

export type RequestCounter = {
  count: (label: string) => void;
  snapshot: () => ReadonlyMap<string, number>;
  total: () => number;
  reset: () => void;
};

export function createRequestCounter(): RequestCounter {
  const counts = new Map<string, number>();
  return {
    count: (label) => counts.set(label, (counts.get(label) ?? 0) + 1),
    snapshot: () => new Map(counts),
    total: () => [...counts.values()].reduce((sum, n) => sum + n, 0),
    reset: () => counts.clear(),
  };
}

/** Process-wide counter the deduplicated fetchers report into. */
export const requestCounter = createRequestCounter();

/* ------------------------------------------------------------------ */
/* In-flight deduplication with reference-counted cancellation         */
/* ------------------------------------------------------------------ */

type InFlight<T> = {
  controller: AbortController;
  promise: Promise<T>;
  waiters: number;
};

const inFlight = new Map<string, InFlight<unknown>>();

export function abortError(): Error {
  const error = new Error("The request was cancelled.");
  error.name = "AbortError";
  return error;
}

/**
 * Run `fetcher` once per key while it is in flight: concurrent
 * callers (shell + page + bundle asking for the same rows) share one
 * network request instead of racing duplicates. Cancellation is
 * reference-counted — one caller going away (unmount, navigation)
 * rejects only that caller; the shared request is aborted when its
 * last waiter leaves, so a still-visible surface never loses its
 * data because a sibling unmounted. The key must already carry the
 * isolation scope (user/organization); callers build it with
 * scopeSegment or an equally scoped string. A null key (identity not
 * known yet) never deduplicates — fail closed, fetch alone.
 */
export function dedupeRequest<T>(
  key: string | null,
  fetcher: (signal: AbortSignal) => Promise<T>,
  callerSignal?: AbortSignal,
): Promise<T> {
  if (callerSignal?.aborted) return Promise.reject(abortError());
  if (key === null) {
    requestCounter.count("undeduplicated");
    return fetcher(callerSignal ?? new AbortController().signal);
  }
  let entry = inFlight.get(key) as InFlight<T> | undefined;
  if (!entry) {
    const controller = new AbortController();
    requestCounter.count(key);
    const promise = (async () => fetcher(controller.signal))();
    entry = { controller, promise, waiters: 0 };
    inFlight.set(key, entry as InFlight<unknown>);
    const settle = () => {
      if (inFlight.get(key) === (entry as InFlight<unknown>)) inFlight.delete(key);
    };
    void promise.then(settle, settle);
  }
  entry.waiters += 1;
  const shared = entry;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      shared.waiters -= 1;
      callerSignal?.removeEventListener("abort", onAbort);
      settle();
    };
    const onAbort = () => {
      finish(() => {
        if (shared.waiters === 0) {
          shared.controller.abort();
          // A fetcher that ignores the signal may never settle;
          // the key must not stay joined to a dead request.
          if (key !== null && inFlight.get(key) === (shared as InFlight<unknown>))
            inFlight.delete(key);
        }
        reject(abortError());
      });
    };
    callerSignal?.addEventListener("abort", onAbort, { once: true });
    void shared.promise.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) =>
        finish(() => reject(error instanceof Error ? error : new Error(String(error)))),
    );
  });
}

/** Test/diagnostic view: how many deduplicated requests are running. */
export function inFlightCount(): number {
  return inFlight.size;
}

import { QueryClient } from "@tanstack/react-query";

import { LIVE_CACHE_POLICY } from "@/lib/live-cache";

/**
 * Whether a failed query is worth retrying.
 *
 * Backend failures (PostgREST / RPC errors) are deterministic — a forbidden
 * row, a validation code, a missing session — so retrying only delays the
 * error state the person needs to see and hammers the API. TanStack Query's
 * default of three retries turned every such failure into ~7 seconds of
 * spinner. Only failures with no backend error code (network drops) are
 * retried, at most twice. A cancelled request is never retried: its
 * caller went away on purpose (navigation, scope change).
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (error && typeof error === "object") {
    if ((error as { name?: unknown }).name === "AbortError") return false;
    if ("code" in error) {
      const code = (error as { code?: unknown }).code;
      if (typeof code === "string" && code.length > 0) return false;
    }
  }
  return true;
}

/**
 * One client per request: a module-level QueryClient leaks cached data
 * between SSR requests.
 *
 * Unified live-cache defaults (live-cache.ts): cached data displays
 * instantly on revisit/back-navigation (gcTime keeps it), anything
 * older than the stale window refreshes in the background on mount,
 * focus and reconnect without blanking the page, and fresh data
 * starts no request at all. `networkMode: "always"` is load-bearing
 * for the offline layer: TanStack's default pauses queries while
 * offline, which would stop offlineRead from ever serving the
 * on-device copy and stop offline-queued mutations from running
 * their queueing code. With "always" the fetch runs, fails fast as
 * a network error, and the honest saved copy / queue takes over.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetryQuery,
        staleTime: LIVE_CACHE_POLICY.staleTimeMs,
        gcTime: LIVE_CACHE_POLICY.gcTimeMs,
        networkMode: "always",
        refetchOnMount: true,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
      // Mutations are never auto-retried: a timed-out write may have landed.
      mutations: { retry: false, networkMode: "always" },
    },
  });
}

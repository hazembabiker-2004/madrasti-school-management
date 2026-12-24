import { QueryClient } from "@tanstack/react-query";

/**
 * Whether a failed query is worth retrying.
 *
 * Backend failures (PostgREST / RPC errors) are deterministic — a forbidden
 * row, a validation code, a missing session — so retrying only delays the
 * error state the person needs to see and hammers the API. TanStack Query's
 * default of three retries turned every such failure into ~7 seconds of
 * spinner. Only failures with no backend error code (network drops, aborted
 * fetches) are retried, at most twice.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) return false;
  }
  return true;
}

/** One client per request: a module-level QueryClient leaks cached data between SSR requests. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetryQuery },
      // Mutations are never auto-retried: a timed-out write may have landed.
      mutations: { retry: false },
    },
  });
}

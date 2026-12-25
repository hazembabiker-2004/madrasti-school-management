import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";

import { createQueryClient } from "@/lib/query-client";
import { routeTree } from "./routeTree.gen";

/**
 * The per-request CSP nonce src/server.ts minted and passed as Start
 * request context. On the client the isomorphic stub returns undefined
 * (hydration recovers the nonce from the csp-nonce meta tag Start
 * emits); outside a Start request (tests, tooling) the server stub
 * throws, which must never stop a router from being built — those
 * renders simply carry no nonce, exactly as before.
 */
function requestNonce(): string | undefined {
  try {
    const context = getGlobalStartContext() as { nonce?: unknown } | undefined;
    const nonce = context?.nonce;
    return typeof nonce === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(nonce) ? nonce : undefined;
  } catch {
    return undefined;
  }
}

export const getRouter = () => {
  const queryClient = createQueryClient();
  const nonce = requestNonce();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Lets Query own freshness; set caching defaults on the QueryClient, not the router.
    defaultPreloadStaleTime: 0,
    // SSR scripts (hydration state, head/body assets, ScriptOnce) carry
    // this nonce so production CSP can refuse inline scripts outright.
    ...(nonce ? { ssr: { nonce } } : {}),
  });

  return router;
};

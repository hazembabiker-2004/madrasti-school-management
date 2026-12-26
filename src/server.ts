import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { credentialScrubbedUrlForFailure } from "./lib/device-security";
import { renderErrorPage } from "./lib/error-page";
import { createCspNonce, withSecurityHeaders } from "./lib/security-headers";

type ServerEntry = {
  fetch: (
    request: Request,
    options: { context: { nonce: string } },
  ) => Promise<Response> | Response;
};

let serverEntry: ServerEntry | undefined;

// Cache the loaded module, not the pending import: on Workers a promise shared across
// requests never settles if the request that created it is cancelled.
async function getServerEntry(): Promise<ServerEntry> {
  if (serverEntry) return serverEntry;
  const m = await import("@tanstack/react-start/server-entry");
  serverEntry = (m.default ?? m) as ServerEntry;
  return serverEntry;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(
  request: Request,
  response: Response,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(credentialScrubbedUrlForFailure(request.url)), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  // Hosting may pass (env, ctx); Start's handler takes request options
  // instead, and the app reads configuration from process.env, so the
  // hosting arguments are accepted for signature compatibility only.
  async fetch(request: Request, _env?: unknown, _ctx?: unknown) {
    // One nonce per request: it travels into SSR as Start request
    // context (src/router.tsx turns it into the router SSR nonce, so
    // hydration/head/boot scripts carry it) and out in the CSP header
    // below. Production script-src therefore needs no 'unsafe-inline'.
    const nonce = createCspNonce();
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, { context: { nonce } });
      // Phase 14: every response — page, API, or normalized 500 — leaves
      // with the security headers from lib/security-headers.ts.
      return withSecurityHeaders(
        request,
        await normalizeCatastrophicSsrResponse(request, response),
        {
          nonce,
        },
      );
    } catch (error) {
      console.error(error);
      return withSecurityHeaders(
        request,
        new Response(renderErrorPage(credentialScrubbedUrlForFailure(request.url)), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        { nonce },
      );
    }
  },
};

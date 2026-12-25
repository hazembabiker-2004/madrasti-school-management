/**
 * Security headers for every response the worker returns (phase 14).
 *
 * Applied in src/server.ts around the TanStack Start handler, including
 * the normalized 500 page, so no route can forget them. Static assets
 * served by the hosting edge before the worker runs are out of scope
 * here and must carry the same headers at the edge (see
 * docs/launch-runbook.md).
 *
 * CSP notes, deliberately explicit rather than aspirational:
 * - Production `script-src` has no `'unsafe-inline'`: src/server.ts
 *   mints a fresh nonce per request, passes it to Start as request
 *   context, src/router.tsx reads it back for the router's SSR nonce
 *   (hydration + head/body scripts), and the root shell's boot script
 *   renders through ScriptOnce so it carries the same nonce. Inline
 *   event-handler attributes are refused outright
 *   (`script-src-attr 'none'`).
 * - `style-src 'unsafe-inline'` remains: React inline styles and the
 *   chart style tag emit inline CSS with no nonce plumbing yet. The
 *   policy still blocks foreign style origins beyond Google Fonts and
 *   the configured Captcha provider.
 * - Supabase is pinned to the one project ref the client guard already
 *   enforces (EXPECTED_PROJECT_REF, a public identifier), not a
 *   wildcard: `https://<ref>.supabase.co` (REST/Auth/Storage,
 *   including signed logo URLs in img-src) and the matching `wss://`
 *   origin (Realtime).
 * - Captcha origins appear only when the build actually configures a
 *   provider (src/lib/captcha.ts owns the per-provider map); with
 *   Captcha off, `frame-src 'none'` and no provider origin is admitted.
 * - Google Fonts serves the Arabic/Latin webfonts named in
 *   src/routes/__root.tsx; self-hosting them would let both font
 *   origins leave the policy.
 * - Localhost development gets the extra allowances Vite HMR needs
 *   (inline/eval + websocket) and no HSTS/upgrade directives;
 *   production hostnames never do.
 */

import { EXPECTED_PROJECT_REF } from "@/integrations/supabase/project-guard";
import { captchaCspSources, webCaptchaState, type CaptchaState } from "@/lib/captcha";

const SUPABASE_HTTPS = `https://${EXPECTED_PROJECT_REF}.supabase.co`;
const SUPABASE_WSS = `wss://${EXPECTED_PROJECT_REF}.supabase.co`;

function isLocalhost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** Fresh per-request CSP nonce (128 bits, base64url). */
export function createCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const NONCE_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;

export type SecurityHeaderOptions = {
  /** Per-request nonce minted by src/server.ts; invalid shapes are dropped. */
  nonce?: string;
  /** Captcha state override for tests; defaults to the build configuration. */
  captcha?: CaptchaState;
};

export function contentSecurityPolicy(url: URL, options: SecurityHeaderOptions = {}): string {
  const dev = isLocalhost(url.hostname);
  const captcha = captchaCspSources(options.captcha ?? webCaptchaState());
  const nonce = options.nonce && NONCE_SHAPE.test(options.nonce) ? options.nonce : null;
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": dev
      ? ["'self'", "'unsafe-inline'", "'unsafe-eval'", ...captcha.script]
      : ["'self'", ...(nonce ? [`'nonce-${nonce}'`] : []), ...captcha.script],
    "script-src-attr": ["'none'"],
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", ...captcha.style],
    "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
    "img-src": dev
      ? ["'self'", "data:", "blob:", SUPABASE_HTTPS, "http://localhost:*"]
      : ["'self'", "data:", "blob:", SUPABASE_HTTPS],
    "connect-src": dev
      ? [
          "'self'",
          SUPABASE_HTTPS,
          SUPABASE_WSS,
          "ws://localhost:*",
          "http://localhost:*",
          ...captcha.connect,
        ]
      : ["'self'", SUPABASE_HTTPS, SUPABASE_WSS, ...captcha.connect],
    "frame-src": captcha.frame.length > 0 ? captcha.frame : ["'none'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "media-src": ["'self'", "blob:", "data:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
  // Only upgrade subresource requests when the page itself arrived over
  // HTTPS; on plain-HTTP previews it would break same-origin assets.
  return url.protocol === "https:" && !dev ? `${policy}; upgrade-insecure-requests` : policy;
}

export function securityHeaders(
  request: Request,
  response: Response,
  options: SecurityHeaderOptions = {},
): Headers {
  const url = new URL(request.url);
  const headers = new Headers(response.headers);
  const dev = isLocalhost(url.hostname);
  const https = url.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";

  headers.set("content-security-policy", contentSecurityPolicy(url, options));
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  // Auth and password-reset links carry codes in the URL; never leak the
  // full URL to another origin through the Referer header.
  headers.set("referrer-policy", "same-origin");
  headers.set(
    "permissions-policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  );
  // allow-popups keeps OAuth popup flows working while isolating the
  // browsing context group from cross-origin openers.
  headers.set("cross-origin-opener-policy", "same-origin-allow-popups");
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("x-dns-prefetch-control", "off");
  if (https && !dev) {
    headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  }

  // Cache posture: hashed build assets are immutable only on success.
  // An error under /assets/ (stale chunk 404 during a deploy, a 500)
  // must never be pinned immutable for a year, even if an upstream
  // handler already set a cache decision, so errors override it.
  // HTML and API responses carry per-user data and must never be
  // stored by a shared cache.
  if (response.status >= 400) {
    headers.set("cache-control", "no-store");
  } else if (!headers.has("cache-control")) {
    const contentType = headers.get("content-type") ?? "";
    if (url.pathname.startsWith("/assets/") && response.ok) {
      headers.set("cache-control", "public, max-age=31536000, immutable");
    } else if (contentType.includes("text/html") || url.pathname.startsWith("/api/")) {
      headers.set("cache-control", "no-store");
    }
  }
  return headers;
}

/** Returns the response with security headers, preserving status and body. */
export function withSecurityHeaders(
  request: Request,
  response: Response,
  options: SecurityHeaderOptions = {},
): Response {
  const headers = securityHeaders(request, response, options);
  // 101/204/205/304 must not carry a body; constructing one with the
  // original stream would throw.
  const nullBody = [101, 204, 205, 304].includes(response.status);
  return new Response(nullBody ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

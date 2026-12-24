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
 * - `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'` are
 *   required today: TanStack Start hydration and React inline styles /
 *   the chart style tag emit inline code with no nonce plumbing. The
 *   policy still blocks foreign script/style origins, plugins, framing,
 *   and base-tag hijacking. Removing 'unsafe-inline' needs nonce support
 *   in the SSR shell first — tracked as a launch decision, not silently
 *   claimed here.
 * - Supabase is reached at `https://*.supabase.co` (REST/Auth/Storage,
 *   including signed logo URLs in img-src) and `wss://*.supabase.co`
 *   (Realtime). The project ref is environment configuration, so the
 *   wildcard is the narrowest static form available.
 * - Google Fonts serves the Arabic/Latin webfonts named in
 *   src/routes/__root.tsx; self-hosting them would let both font
 *   origins leave the policy.
 * - Localhost development gets the extra allowances Vite HMR needs
 *   (eval + websocket) and no HSTS/upgrade directives; production
 *   hostnames never do.
 */

const SUPABASE_HTTPS = "https://*.supabase.co";
const SUPABASE_WSS = "wss://*.supabase.co";

function isLocalhost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function contentSecurityPolicy(url: URL): string {
  const dev = isLocalhost(url.hostname);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": dev
      ? ["'self'", "'unsafe-inline'", "'unsafe-eval'"]
      : ["'self'", "'unsafe-inline'"],
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
    "img-src": ["'self'", "data:", "blob:", SUPABASE_HTTPS],
    "connect-src": dev
      ? ["'self'", SUPABASE_HTTPS, SUPABASE_WSS, "ws://localhost:*", "http://localhost:*"]
      : ["'self'", SUPABASE_HTTPS, SUPABASE_WSS],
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

export function securityHeaders(request: Request, response: Response): Headers {
  const url = new URL(request.url);
  const headers = new Headers(response.headers);
  const dev = isLocalhost(url.hostname);
  const https = url.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";

  headers.set("content-security-policy", contentSecurityPolicy(url));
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

  // Cache posture, only where the handler did not already decide:
  // hashed build assets are immutable; HTML and API responses carry
  // per-user data and must never be stored by a shared cache.
  if (!headers.has("cache-control")) {
    const contentType = headers.get("content-type") ?? "";
    if (url.pathname.startsWith("/assets/")) {
      headers.set("cache-control", "public, max-age=31536000, immutable");
    } else if (contentType.includes("text/html") || url.pathname.startsWith("/api/")) {
      headers.set("cache-control", "no-store");
    }
  }
  return headers;
}

/** Returns the response with security headers, preserving status and body. */
export function withSecurityHeaders(request: Request, response: Response): Response {
  const headers = securityHeaders(request, response);
  // 101/204/205/304 must not carry a body; constructing one with the
  // original stream would throw.
  const nullBody = [101, 204, 205, 304].includes(response.status);
  return new Response(nullBody ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

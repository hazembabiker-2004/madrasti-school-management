/**
 * Security headers for every response the worker returns (phase 14).
 *
 * Applied in src/server.ts around the TanStack Start handler, including
 * the normalized 500 page, so no route can forget them.
 *
 * Honest edge limit: on Vercel, files in public/ (sw.js, manifest,
 * icons, favicon, robots.txt) and fingerprinted /assets/ are served
 * by the static edge BEFORE this worker runs, so the headers below
 * only reach them if the request is routed through the worker. The
 * cache/noindex rules here are therefore necessary but not
 * sufficient for static files: the same headers must be configured
 * at the edge (vercel.json `headers`) and verified live with a real
 * request to /sw.js and an asset URL before anyone claims static
 * assets carry them. Until that live check exists, treat static
 * header coverage as unproven, not done.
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
 * - Supabase is pinned to the one project ref the client guard
 *   enforces, supplied by the deployment environment
 *   (SUPABASE_PROJECT_REF on the server, or the build-time
 *   VITE_EXPECTED_SUPABASE_PROJECT_REF), never committed and never a
 *   wildcard: `https://<ref>.supabase.co` (REST/Auth/Storage,
 *   including signed logo URLs in img-src) and the matching `wss://`
 *   origin (Realtime). A non-localhost response with no expected ref
 *   configured fails closed instead of emitting a policy that either
 *   widens to a wildcard or silently breaks every Supabase call.
 * - Captcha origins appear only when the build actually configures a
 *   provider (src/lib/captcha.ts owns the per-provider map); with
 *   Captcha off, `frame-src 'none'` and no provider origin is admitted.
 * - No third-party font origin: __root.tsx loads no Google Fonts
 *   (which disclosed visitor IPs on sign-in/recovery pages); the
 *   stack in styles.css is local/system until self-hosted woff2
 *   files are added with pinned hashes.
 * - Localhost development gets the extra allowances Vite HMR needs
 *   (inline/eval + websocket) and no HSTS/upgrade directives;
 *   production hostnames never do.
 */

import { normalizeExpectedProjectRef } from "@/integrations/supabase/project-guard";
import { captchaCspSources, webCaptchaState, type CaptchaState } from "@/lib/captcha";

/**
 * Expected Supabase project ref from the deployment environment.
 * Read at call time (not module load) so server runtime env and test
 * overrides both apply. Returns null when unconfigured/malformed.
 */
function expectedProjectRefFromEnv(): string | null {
  // First non-empty value wins: an empty string in one variable must
  // never shadow a configured fallback and take the whole site down.
  const candidates = [
    typeof process !== "undefined" ? process.env["SUPABASE_PROJECT_REF"] : undefined,
    typeof process !== "undefined" ? process.env["VITE_EXPECTED_SUPABASE_PROJECT_REF"] : undefined,
    import.meta.env["VITE_EXPECTED_SUPABASE_PROJECT_REF"] as string | undefined,
  ];
  for (const candidate of candidates) {
    const normalized = normalizeExpectedProjectRef(candidate);
    if (normalized) return normalized;
  }
  return null;
}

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
  /**
   * Expected Supabase project ref override for tests; defaults to the
   * deployment environment. Pass null to simulate an unconfigured
   * environment (non-localhost policies then fail closed).
   */
  expectedProjectRef?: string | null;
  /** Captcha state override for tests; defaults to the build configuration. */
  captcha?: CaptchaState;
};

export function contentSecurityPolicy(url: URL, options: SecurityHeaderOptions = {}): string {
  const dev = isLocalhost(url.hostname);
  const expectedRef =
    options.expectedProjectRef === undefined
      ? expectedProjectRefFromEnv()
      : normalizeExpectedProjectRef(options.expectedProjectRef);
  if (!expectedRef && !dev) {
    throw new Error(
      "Missing expected Supabase project ref in the environment configuration " +
        "(SUPABASE_PROJECT_REF / VITE_EXPECTED_SUPABASE_PROJECT_REF). " +
        "Refusing to emit a Content-Security-Policy for an unverified project.",
    );
  }
  // Localhost development without a configured ref talks to the local
  // stack (already allowed below); no hosted origin is admitted.
  const supabaseHttps = expectedRef ? [`https://${expectedRef}.supabase.co`] : [];
  const supabaseWss = expectedRef ? [`wss://${expectedRef}.supabase.co`] : [];
  const captcha = captchaCspSources(options.captcha ?? webCaptchaState());
  const nonce = options.nonce && NONCE_SHAPE.test(options.nonce) ? options.nonce : null;
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": dev
      ? ["'self'", "'unsafe-inline'", "'unsafe-eval'", ...captcha.script]
      : ["'self'", ...(nonce ? [`'nonce-${nonce}'`] : []), ...captcha.script],
    "script-src-attr": ["'none'"],
    "style-src": ["'self'", "'unsafe-inline'", ...captcha.style],
    "font-src": ["'self'"],
    "img-src": dev
      ? ["'self'", "data:", "blob:", ...supabaseHttps, "http://localhost:*"]
      : ["'self'", "data:", "blob:", ...supabaseHttps],
    "connect-src": dev
      ? [
          "'self'",
          ...supabaseHttps,
          ...supabaseWss,
          "ws://localhost:*",
          "http://localhost:*",
          ...captcha.connect,
        ]
      : ["'self'", ...supabaseHttps, ...supabaseWss, ...captcha.connect],
    "frame-src": captcha.frame.length > 0 ? captcha.frame : ["'none'"],
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
    "media-src": ["'self'"],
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
  // Auth/recovery links carry token_hash/code/state in the URL until
  // the page scrubs it; same-origin would still send the full URL as
  // Referer on subresource/API requests into server logs. Send none.
  // (The initial navigation GET itself is necessarily logged by the
  // server that serves it; no header can prevent that.)
  headers.set("referrer-policy", "no-referrer");
  // Deny every powerful feature the app does not use (no camera,
  // microphone, geolocation, payment, USB/serial/HID/Bluetooth,
  // sensors, XR, display capture or wake lock anywhere in src/);
  // the few same-origin-only allowances are features a same-origin
  // page may legitimately need (fullscreen preview, clipboard copy,
  // passkey sign-in). Unknown feature names are ignored by browsers
  // that do not know them, so listing ahead is safe.
  headers.set(
    "permissions-policy",
    [
      "accelerometer=()",
      "autoplay=()",
      "bluetooth=()",
      "browsing-topics=()",
      "camera=()",
      "clipboard-read=()",
      "clipboard-write=(self)",
      "display-capture=()",
      "document-domain=()",
      "encrypted-media=()",
      "fullscreen=(self)",
      "geolocation=()",
      "gyroscope=()",
      "hid=()",
      "idle-detection=()",
      "interest-cohort=()",
      "local-fonts=()",
      "magnetometer=()",
      "microphone=()",
      "midi=()",
      "payment=()",
      "publickey-credentials-create=()",
      "publickey-credentials-get=()",
      "screen-wake-lock=()",
      "serial=()",
      "sync-xhr=()",
      "usb=()",
      "xr-spatial-tracking=()",
    ].join(", "),
  );
  // No OAuth/popup flow exists (PKCE redirect + iframe Captcha), so
  // full opener isolation applies.
  headers.set("cross-origin-opener-policy", "same-origin");
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("x-dns-prefetch-control", "off");
  if (https && !dev) {
    headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  }

  const contentType = headers.get("content-type") ?? "";
  const isHtml = contentType.includes("text/html");

  // Indexing posture, fail closed: only the public marketing/legal
  // pages may be indexed. Sign-in, setup, set-password, dashboard,
  // org/platform screens, API responses and any future route are
  // noindex by default, so a sensitive page cannot become
  // search-visible by forgetting a meta tag. (robots.txt allows
  // crawling; this header is what keeps the pages out of indexes,
  // and it also covers responses a crawler reaches directly.)
  if ((isHtml || url.pathname.startsWith("/api/")) && !isPublicIndexablePath(url.pathname)) {
    headers.set("x-robots-tag", "noindex, nofollow");
  }

  // Sidebar-state cookie upgrade. The client writes `sidebar_state`
  // from document.cookie without Secure/SameSite (src/components/ui/
  // sidebar.tsx, outside this module's reach), and nothing reads it
  // server-side yet. Echoing the exact true/false value back on
  // HTML responses re-issues the same cookie with Secure (HTTPS)
  // and SameSite=Lax, so the stored cookie gains those attributes
  // at the next page load; a client toggle between loads rewrites
  // it without them until then — the one-line root fix is adding
  // the attributes at the document.cookie write. HTML only: a
  // Set-Cookie on a publicly cacheable asset would poison shared
  // caches, and only the two boolean values are ever echoed, so no
  // attacker-chosen cookie value is reflected.
  if (isHtml) {
    const sidebarState = /(?:^|;\s*)sidebar_state=(true|false)(?:;|$)/.exec(
      request.headers.get("cookie") ?? "",
    )?.[1];
    if (sidebarState) {
      headers.append(
        "set-cookie",
        `sidebar_state=${sidebarState}; Path=/; Max-Age=604800; SameSite=Lax${
          https && !dev ? "; Secure" : ""
        }`,
      );
    }
  }

  // Cache posture, strictest first. An error (stale chunk 404 during
  // a deploy, a 500) must never be pinned by any cache decision,
  // even one an upstream handler already set, so errors override
  // everything with no-store. The service worker is forced to
  // revalidate on every load, overriding any handler decision: a
  // cached sw.js would pin clients to a stale worker (and its
  // caching rules) long after a fix ships. Everything else respects
  // an explicit handler decision; otherwise hashed build assets are
  // immutable only on success, un-fingerprinted static files get a
  // day with revalidation, and HTML/API responses carry per-user
  // data and must never be stored by a shared cache.
  if (response.status >= 400) {
    headers.set("cache-control", "no-store");
  } else if (url.pathname === "/sw.js") {
    headers.set("cache-control", "no-cache");
  } else if (!headers.has("cache-control")) {
    if (url.pathname.startsWith("/assets/") && response.ok) {
      headers.set("cache-control", "public, max-age=31536000, immutable");
    } else if (isUnfingerprintedStaticPath(url.pathname)) {
      headers.set("cache-control", "public, max-age=86400, stale-while-revalidate=604800");
    } else if (isHtml || url.pathname.startsWith("/api/")) {
      headers.set("cache-control", "no-store");
    }
  }
  return headers;
}

/** Public pages that may appear in search indexes; all else is noindex. */
const PUBLIC_INDEXABLE_PATHS = new Set(["/", "/about", "/download", "/privacy", "/developer"]);

function isPublicIndexablePath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PUBLIC_INDEXABLE_PATHS.has(normalized);
}

/** Static files without a content hash in the name (public/ output). */
function isUnfingerprintedStaticPath(pathname: string): boolean {
  return (
    pathname === "/manifest.webmanifest" ||
    pathname === "/favicon.svg" ||
    pathname === "/robots.txt" ||
    pathname.startsWith("/icons/")
  );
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

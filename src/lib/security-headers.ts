/**
 * Security response headers for every server response (SSR documents, API
 * routes and error pages). Pure and framework-free so the policy is unit
 * tested and reused by the server entry and the start middleware.
 *
 * CSP notes:
 * - TanStack Start hydrates with inline scripts and the UI uses inline
 *   styles, so script/style keep 'unsafe-inline' until nonce support lands.
 *   The policy still blocks external scripts, plugins, base-tag hijacking,
 *   cross-origin form posts and untrusted framing.
 * - Supabase (REST/Auth/Storage/Realtime) is the only cross-origin connect
 *   target; Google Fonts is the only cross-origin style/font source.
 * - frame-ancestors allows the Lovable editor preview; remove it when the
 *   production host no longer needs preview embedding.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self' https://lovable.dev https://*.lovable.dev",
  "upgrade-insecure-requests",
].join("; ");

const BASE_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Permitted-Cross-Domain-Policies": "none",
};

/** Headers for one request; HSTS only over HTTPS, no-store only for HTML. */
export function securityHeaders(requestUrl: string, contentType = ""): Record<string, string> {
  const headers = { ...BASE_HEADERS };
  let protocol = "";
  try {
    protocol = new URL(requestUrl).protocol;
  } catch {
    protocol = "";
  }
  if (protocol === "https:") {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  // Authenticated school data must never sit in a shared/browser cache.
  if (contentType.includes("text/html")) headers["Cache-Control"] = "no-store";
  return headers;
}

/** Returns a copy of the response carrying the security headers. */
export function withSecurityHeaders(response: Response, requestUrl: string): Response {
  const headers = new Headers(response.headers);
  const policy = securityHeaders(requestUrl, headers.get("content-type") ?? "");
  for (const [name, value] of Object.entries(policy)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

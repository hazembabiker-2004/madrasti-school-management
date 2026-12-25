// Validation for the latent api-contract client's backend address.
// The access token is attached to every request this client sends, so
// the base URL is an allowlist, not a suggestion: https only, exactly
// the production host, no userinfo, no non-default port, no path
// prefix that could reroute calls. Anything else is treated as "no
// backend configured" and no request (and no token) ever leaves.

export const API_ALLOWED_HOST = "madrasti-azure.vercel.app";

/** Normalized base URL, or null when unset/invalid/not allowlisted. */
export function validateApiBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.hostname !== API_ALLOWED_HOST) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port) return null;
  if (parsed.pathname !== "" && parsed.pathname !== "/") return null;
  if (parsed.search || parsed.hash) return null;
  return `https://${API_ALLOWED_HOST}`;
}

/**
 * A request path must stay on the validated host: leading slash, no
 * protocol-relative `//host`, no backslashes, no absolute URL. A path
 * like `@evil.example/x` or `//evil.example/x` concatenated onto the
 * base would otherwise send the bearer token to another host.
 */
export function validateApiPath(path: string): string | null {
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  if (path.includes("\\") || path.includes("://")) return null;
  if (/[\s\x00-\x1f\x7f]/.test(path)) return null;
  return path;
}

/**
 * Redirect and production-URL safety.
 *
 * The app currently navigates only to fixed internal routes. These helpers
 * are the single gate any future return-to / email-link flow must pass, and
 * the checklist the production Supabase Auth URL configuration must satisfy
 * before launch (see docs/production-urls-and-headers.md). No live
 * configuration is read or written here.
 */

const MAX_PATH_LENGTH = 512;
// Control characters, whitespace and backslashes have no place in a path we
// hand to the router; browsers treat "\" as "/" which enables //host tricks.
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH_CHARS = /[\u0000-\u0020\u007f\\]/;

/**
 * Accepts only a same-origin absolute path ("/org/fees?page=2"). Anything
 * else — protocol-relative "//evil", "/\evil", encoded slashes, schemes,
 * fragments-only values, oversized input — falls back.
 */
export function safeInternalPath(value: unknown, fallback = "/dashboard"): string {
  if (typeof value !== "string") return fallback;
  const path = value.trim();
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return fallback;
  if (!path.startsWith("/") || path.startsWith("//")) return fallback;
  if (UNSAFE_PATH_CHARS.test(path)) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return fallback;
  }
  if (decoded.startsWith("//") || UNSAFE_PATH_CHARS.test(decoded)) return fallback;
  // A colon before any ?, # or second / would make this a scheme, not a path.
  if (/^\/[^/?#]*:/.test(decoded)) return fallback;
  return path;
}

export type ProductionAuthUrls = {
  /** Supabase Auth site_url. */
  siteUrl: string;
  /** Supabase Auth uri_allow_list entries. */
  redirectUrls: readonly string[];
  /** True while public sign-up is open; production must close it. */
  signupOpen: boolean;
};

function parseHttpsUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1";
}

/**
 * Launch gate for Auth URLs: returns issue codes, empty means the
 * configuration is production-shaped. Wildcards and localhost redirects are
 * open-redirect / token-leak surface and always fail the gate.
 */
export function productionAuthUrlIssues(config: ProductionAuthUrls): string[] {
  const issues: string[] = [];
  const site = parseHttpsUrl(config.siteUrl);
  if (!site) issues.push("site_url_not_https");
  else if (isLocalHost(site.hostname)) issues.push("site_url_localhost");
  if (config.redirectUrls.length === 0) issues.push("redirect_allow_list_empty");
  for (const entry of config.redirectUrls) {
    if (entry.includes("*")) {
      issues.push("redirect_wildcard");
      continue;
    }
    const url = parseHttpsUrl(entry);
    if (!url) issues.push("redirect_not_https");
    else if (isLocalHost(url.hostname)) issues.push("redirect_localhost");
    else if (site && url.origin !== site.origin) issues.push("redirect_cross_origin");
  }
  if (config.signupOpen) issues.push("signup_open");
  return [...new Set(issues)];
}

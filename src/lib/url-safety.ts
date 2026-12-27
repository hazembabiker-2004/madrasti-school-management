/**
 * Open-redirect gate for internal navigation targets that come from data
 * (notification / search `link_path` values stored in the database).
 *
 * Adapted from PR #33's safeInternalPath, keeping this tree's stricter
 * contract: only known in-app route prefixes may be followed and anything
 * else returns null so the caller simply does not navigate. PR #33's
 * fallback-to-"/dashboard" and any-internal-path acceptance were not taken:
 * they would silently widen the surface (e.g. "/login", query strings).
 */

const MAX_PATH_LENGTH = 512;
// Control characters, whitespace and backslashes have no place in a path we
// hand to the router; browsers treat "\\" as "/" which enables //host tricks.
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH_CHARS = /[\u0000-\u0020\u007f\\]/;
// Known in-app route prefixes only, plain segments, no query/fragment.
const SAFE_INTERNAL_PATH = /^\/(org|platform|dashboard)(\/[A-Za-z0-9._~-]+)*$/;
// The one query shape allowed: a family deep link naming its section
// (/org/family/<student>?tab=fees). The tab value is an allow-list,
// never free text, so no other parameter can ride along.
const SAFE_FAMILY_DEEP_LINK =
  /^\/org\/family(\/[A-Za-z0-9._~-]+)?\?tab=(attendance|results|timetable|fees|notifications)$/;

export function safeInternalPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > MAX_PATH_LENGTH) return null;
  if (UNSAFE_PATH_CHARS.test(value)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  // Encoded slashes/backslashes/controls or dot segments must not decode
  // into a different path than the one that was checked.
  if (decoded !== value) return null;
  if (!SAFE_INTERNAL_PATH.test(value) && !SAFE_FAMILY_DEEP_LINK.test(value)) return null;
  if (value.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return value;
}

/**
 * Production Auth URL gate (salvaged from PR #33): the checklist the
 * production Supabase Auth URL configuration must satisfy before launch
 * (see docs/production-urls-and-headers.md). Pure and read-only — no live
 * configuration is read or written here; run the intended values through
 * it before applying them anywhere.
 */
export type ProductionAuthUrls = {
  /** Supabase Auth site_url: the production origin, nothing else. */
  siteUrl: string;
  /** Supabase Auth uri_allow_list entries: exact callback URLs. */
  redirectUrls: readonly string[];
  /** True while public sign-up is open; production must close it. */
  signupOpen: boolean;
};

/**
 * The ONE documented non-HTTPS redirect exception: the Expo app's exact
 * set-password deep link (scheme `madrasti` in expo/app.json;
 * SET_PASSWORD_REDIRECT in expo/lib/madrasti/logic.ts). Mobile password
 * recovery cannot land on an HTTPS origin, so this single exact string is
 * allow-listed alongside the three production web redirects. The exception
 * is an exact string match only — no wildcard, no scheme/host/path
 * variants: a trailing slash, query, fragment, extra path segment, or any
 * other custom scheme still fails the gate below as `redirect_not_https`.
 * Do not widen this without a documented owner/Tech Lead decision.
 */
export const MOBILE_SET_PASSWORD_REDIRECT = "madrasti://set-password";

function parseHttpsUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function isLocalHost(hostname: string): boolean {
  // URL keeps IPv6 brackets in some runtimes ("[::1]").
  const host = hostname.replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0"
  );
}

function hasCredentials(url: URL): boolean {
  return url.username !== "" || url.password !== "";
}

/**
 * Launch gate for Auth URLs: returns issue codes, empty means the
 * configuration is production-shaped. Wildcards and localhost redirects
 * are open-redirect / token-leak surface and always fail the gate, as do
 * embedded credentials, fragments, and a site_url that is not a bare
 * origin.
 */
export function productionAuthUrlIssues(config: ProductionAuthUrls): string[] {
  const issues: string[] = [];
  const site = parseHttpsUrl(config.siteUrl);
  if (!site) issues.push("site_url_not_https");
  else {
    if (isLocalHost(site.hostname)) issues.push("site_url_localhost");
    if (hasCredentials(site)) issues.push("site_url_credentials");
    if (site.pathname !== "/" || site.search !== "" || site.hash !== "") {
      issues.push("site_url_not_origin");
    }
  }
  if (config.redirectUrls.length === 0) issues.push("redirect_allow_list_empty");
  for (const entry of config.redirectUrls) {
    // Exact-match mobile exception only (see MOBILE_SET_PASSWORD_REDIRECT);
    // every variant falls through to the HTTPS checks and is rejected.
    if (entry === MOBILE_SET_PASSWORD_REDIRECT) continue;
    if (entry.includes("*")) {
      issues.push("redirect_wildcard");
      continue;
    }
    const url = parseHttpsUrl(entry);
    if (!url) issues.push("redirect_not_https");
    else if (isLocalHost(url.hostname)) issues.push("redirect_localhost");
    else if (hasCredentials(url)) issues.push("redirect_credentials");
    else if (url.hash !== "") issues.push("redirect_fragment");
    else if (site && url.origin !== site.origin) issues.push("redirect_cross_origin");
  }
  if (config.signupOpen) issues.push("signup_open");
  return [...new Set(issues)];
}

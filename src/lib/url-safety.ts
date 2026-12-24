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
  if (!SAFE_INTERNAL_PATH.test(value)) return null;
  if (value.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return value;
}

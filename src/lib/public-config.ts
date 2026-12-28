import { assertPublicSupabaseKey } from "@/integrations/supabase/key-guard";
import { assertSupabaseProject } from "@/integrations/supabase/project-guard";

/**
 * Runtime public Supabase configuration.
 *
 * The browser bundle normally receives VITE_SUPABASE_URL /
 * VITE_SUPABASE_PUBLISHABLE_KEY at build time. When the hosting project
 * only carries the server-side names (SUPABASE_URL /
 * SUPABASE_PUBLISHABLE_KEY, or the Vercel–Supabase integration names
 * SUPABASE_ANON_KEY / NEXT_PUBLIC_*), the build-time values are absent
 * and the app used to dead-end on the "connection settings incomplete"
 * alert even though the server was configured. The /api/public/config
 * route resolves the same public values from the server environment at
 * runtime so the client can boot without a rebuild.
 *
 * Only public values ever leave the server: resolution runs the public
 * key guard and the project guard, so a secret/service-role key or a
 * wrong-project URL resolves to null instead of being served.
 */
export interface PublicSupabaseConfig {
  url: string;
  key: string;
  /**
   * Expected hosted project ref, from the deployment environment
   * (never committed, never derived from the URL). Carried in the
   * runtime payload so the browser guard can verify the URL it was
   * handed; it identifies the same project the URL already names.
   */
  expectedProjectRef: string;
}

const URL_ENV_NAMES = ["SUPABASE_URL", "VITE_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"] as const;

const EXPECTED_REF_ENV_NAMES = [
  "SUPABASE_PROJECT_REF",
  "VITE_EXPECTED_SUPABASE_PROJECT_REF",
] as const;

const KEY_ENV_NAMES = [
  "SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
] as const;

function firstEnvValue(
  env: Record<string, string | undefined>,
  names: readonly string[],
): string | undefined {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

/**
 * Resolve the public config from an environment record, or null when it
 * is missing or fails the public-key / project guards. Never throws and
 * never returns a secret key.
 */
export function resolvePublicConfigFromEnv(
  env: Record<string, string | undefined> | undefined,
  production = false,
): PublicSupabaseConfig | null {
  if (!env) return null;
  const url = firstEnvValue(env, URL_ENV_NAMES);
  const key = firstEnvValue(env, KEY_ENV_NAMES);
  const expectedProjectRef = firstEnvValue(env, EXPECTED_REF_ENV_NAMES) ?? "";
  if (!url || !key) return null;
  try {
    assertPublicSupabaseKey(key);
    assertSupabaseProject({ url, key, expectedProjectRef, production });
  } catch {
    return null;
  }
  return { url: url.replace(/\/+$/, ""), key, expectedProjectRef };
}

/** Shape-check an untrusted config payload (fetch response / storage). */
export function parsePublicConfig(value: unknown, production = false): PublicSupabaseConfig | null {
  if (value === null || typeof value !== "object") return null;
  const { url, key, expectedProjectRef } = value as {
    url?: unknown;
    key?: unknown;
    expectedProjectRef?: unknown;
  };
  if (typeof url !== "string" || typeof key !== "string" || !url || !key) return null;
  // A payload/cache entry without the expected ref (e.g. cached by an
  // older build) is not trusted for a hosted URL: the guard below
  // fails closed and the caller refetches. Localhost development
  // payloads may carry an empty ref.
  const expected = typeof expectedProjectRef === "string" ? expectedProjectRef : "";
  try {
    assertPublicSupabaseKey(key);
    assertSupabaseProject({ url, key, expectedProjectRef: expected, production });
  } catch {
    return null;
  }
  return { url: url.replace(/\/+$/, ""), key, expectedProjectRef: expected };
}

/** Public information pages render without Supabase; never gate them. */
const UNGATED_PATHS = new Set(["/download", "/about", "/privacy", "/developer", "/captcha"]);

/**
 * Whether the root should hold the outlet behind the loading state
 * while the runtime config fetch settles. Build-time config (the normal
 * path) never blocks; once settled the outlet always renders so public
 * pages and the honest config alert remain reachable on failure.
 */
export function shouldBlockForConfig(
  pathname: string,
  hasBuildConfig: boolean,
  settled: boolean,
): boolean {
  if (hasBuildConfig || settled) return false;
  return !UNGATED_PATHS.has(pathname);
}

/* ------------------------------------------------------------------ */
/* Connection gate: one honest decision for the root. Public pages    */
/* always render (they need no connection); gated pages wait briefly  */
/* while checking, show the full دفتر connection-error page when the  */
/* connection is unavailable, and render normally once ready.         */
/* ------------------------------------------------------------------ */

export type ConnectionStatus = "checking" | "ready" | "unavailable";
export type ConnectionGate = "render" | "checking" | "connection-error";

export function isPublicPath(pathname: string): boolean {
  return UNGATED_PATHS.has(pathname);
}

export function connectionGate(pathname: string, status: ConnectionStatus): ConnectionGate {
  if (isPublicPath(pathname) || status === "ready") return "render";
  return status === "checking" ? "checking" : "connection-error";
}

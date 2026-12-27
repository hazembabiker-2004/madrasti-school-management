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
}

const URL_ENV_NAMES = ["SUPABASE_URL", "VITE_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"] as const;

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
  if (!url || !key) return null;
  try {
    assertPublicSupabaseKey(key);
    assertSupabaseProject({ url, key, production });
  } catch {
    return null;
  }
  return { url: url.replace(/\/+$/, ""), key };
}

/** Shape-check an untrusted config payload (fetch response / storage). */
export function parsePublicConfig(value: unknown, production = false): PublicSupabaseConfig | null {
  if (value === null || typeof value !== "object") return null;
  const { url, key } = value as { url?: unknown; key?: unknown };
  if (typeof url !== "string" || typeof key !== "string" || !url || !key) return null;
  try {
    assertPublicSupabaseKey(key);
    assertSupabaseProject({ url, key, production });
  } catch {
    return null;
  }
  return { url: url.replace(/\/+$/, ""), key };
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

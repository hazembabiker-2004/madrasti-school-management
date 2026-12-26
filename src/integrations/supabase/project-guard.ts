/**
 * Single non-secret source of truth for the Madrasti Supabase project ref.
 *
 * The ref is a public identifier (it appears in every API URL), not a secret.
 * Every client (web browser, web server, Expo) must fail fast at startup if
 * its configured URL points at any other hosted Supabase project, so a stale
 * or copied environment can never silently talk to the wrong backend
 * (g4-02/g4-10). Local development hosts (localhost / 127.0.0.1, e.g. a local
 * PostgREST stack) are allowed so local testing keeps working; any other
 * non-Supabase host is rejected. In a PRODUCTION build localhost is
 * rejected too (pentest5): a release bundle accidentally configured
 * with a local URL would send session traffic to whatever listens on
 * the device/emulator loopback instead of failing fast.
 *
 * Keep the Expo copy (expo/integrations/supabase/project-guard.ts) identical:
 * Metro cannot import from src/, so the guard is duplicated by design and the
 * two files must change together.
 */
export const EXPECTED_PROJECT_REF = "lprrpexfdfpfegyqnjny";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** Extract the project ref from a hosted Supabase URL, or null if not hosted. */
export function projectRefFromUrl(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const match = /^([a-z0-9]{20})\.supabase\.co$/.exec(host);
  return match?.[1] ?? null;
}

export interface SupabaseClientConfig {
  url: string;
  key: string;
  /** True only for the server-side service-role client. */
  allowSecretKey?: boolean;
  /**
   * True for production builds: localhost/loopback URLs are refused
   * and https is mandatory (pentest5). Development keeps the local
   * stack allowance.
   */
  production?: boolean;
}

/**
 * Validate a Supabase client configuration before createClient. Throws with a
 * clear, secret-free message on any mismatch; never logs the key.
 */
export function assertSupabaseProject({
  url,
  key,
  allowSecretKey = false,
  production = false,
}: SupabaseClientConfig): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      "Supabase URL is not a valid URL. Check the Supabase environment configuration.",
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (production && LOCAL_HOSTS.has(host)) {
    throw new Error(
      "Supabase URL points at a local host in a production build. " +
        "Refusing to start; fix the Supabase environment configuration.",
    );
  }
  if (!LOCAL_HOSTS.has(host)) {
    const ref = projectRefFromUrl(url);
    if (ref !== EXPECTED_PROJECT_REF) {
      throw new Error(
        `Supabase URL points at project "${ref ?? host}", expected "${EXPECTED_PROJECT_REF}". ` +
          "Refusing to start against the wrong project; fix the Supabase environment configuration.",
      );
    }
    if (parsed.protocol !== "https:") {
      throw new Error("Supabase URL must use https for the hosted project.");
    }
  }
  if (!allowSecretKey && key.startsWith("sb_secret_")) {
    throw new Error(
      "A secret Supabase key (sb_secret_…) was configured for a public client. " +
        "Use the publishable key in browser/mobile builds; secret keys are server-only.",
    );
  }
  if (allowSecretKey && key.startsWith("sb_publishable_")) {
    throw new Error(
      "The server Supabase client was configured with a publishable key. " +
        "Set the server-only secret/service-role key in the server environment.",
    );
  }
}

export interface ServerSupabaseEnv {
  SUPABASE_URL?: string | undefined;
  SUPABASE_PUBLISHABLE_KEY?: string | undefined;
}

/**
 * Resolve the server-side rewrite target for SSR fetches (SUPA-G4-02).
 *
 * The public URL may be reachable only from the browser, so server
 * requests can be rewritten to a runtime SUPABASE_URL of the SAME
 * backend. That override must pass the same project guard as the
 * public URL (localhost allowed for a local stack): a wrong-project
 * server URL previously bypassed assertSupabaseProject entirely and
 * silently received the publishable key and session traffic. Returns
 * undefined when no rewrite applies (browser, unset, identical to the
 * public URL, or the server key does not match the client key, which
 * means the override belongs to a different configuration).
 */
export function resolveServerSupabaseUrl(
  publicUrl: string,
  supabaseKey: string,
  env: ServerSupabaseEnv | undefined,
  isServer: boolean,
): string | undefined {
  if (!isServer || !env) return undefined;
  const serverUrl = env.SUPABASE_URL?.replace(/\/+$/, "");
  if (!serverUrl || serverUrl === publicUrl) return undefined;
  if (env.SUPABASE_PUBLISHABLE_KEY !== supabaseKey) return undefined;
  assertSupabaseProject({ url: serverUrl, key: supabaseKey });
  return serverUrl;
}

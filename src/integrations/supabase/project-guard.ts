/**
 * Wrong-project guard for the Madrasti Supabase backend.
 *
 * The expected project ref is NOT committed to the repository (owner
 * order 2026-12-28: nothing in the public tree may identify the live
 * project, even a public identifier). It is supplied by the deployment
 * environment and passed in by each caller:
 *   - web build:      VITE_EXPECTED_SUPABASE_PROJECT_REF (Vercel)
 *   - web server:     SUPABASE_PROJECT_REF (Vercel server env)
 *   - Expo build:     EXPO_PUBLIC_EXPECTED_SUPABASE_PROJECT_REF
 *   - operator tools: SUPABASE_PROJECT_REF (operator environment)
 * The value must come from the operator's own environment, never from
 * this repository, and it is never derived from the configured URL —
 * deriving it would make the guard tautological.
 *
 * Every client (web browser, web server, Expo) must fail fast at
 * startup if its configured URL points at any other hosted Supabase
 * project, so a stale or copied environment can never silently talk
 * to the wrong backend (g4-02/g4-10). Fail closed: a hosted URL with
 * a missing or malformed expected ref is refused, in production and
 * development alike. Local development hosts (localhost / 127.0.0.1,
 * e.g. a local PostgREST stack) are allowed without an expected ref
 * so local testing keeps working; any other non-Supabase host is
 * rejected. In a PRODUCTION build localhost is rejected too
 * (pentest5): a release bundle accidentally configured with a local
 * URL would send session traffic to whatever listens on the
 * device/emulator loopback instead of failing fast.
 *
 * Keep the Expo copy (expo/integrations/supabase/project-guard.ts)
 * identical apart from its copy note: Metro cannot import from src/,
 * so the guard is duplicated by design and the two files must change
 * together.
 */

const PROJECT_REF_SHAPE = /^[a-z0-9]{20}$/;

/**
 * Validate an environment-supplied expected project ref. Returns the
 * ref when it has the hosted-project shape, otherwise null. Callers
 * treat null as "not configured" and the guard fails closed for any
 * hosted URL.
 */
export function normalizeExpectedProjectRef(value: string | undefined | null): string | null {
  const ref = value?.trim().toLowerCase();
  return ref && PROJECT_REF_SHAPE.test(ref) ? ref : null;
}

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
  /**
   * Expected hosted project ref from the deployment environment (see
   * header). Required for any hosted URL: missing/malformed fails
   * closed. Only a localhost development URL may omit it.
   */
  expectedProjectRef?: string | null | undefined;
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
  expectedProjectRef,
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
    const expected = normalizeExpectedProjectRef(expectedProjectRef);
    if (!expected) {
      throw new Error(
        "Missing expected Supabase project ref in the environment configuration " +
          "(VITE_EXPECTED_SUPABASE_PROJECT_REF / SUPABASE_PROJECT_REF / " +
          "EXPO_PUBLIC_EXPECTED_SUPABASE_PROJECT_REF). Refusing to start " +
          "against an unverified project; set it in the deployment environment.",
      );
    }
    const ref = projectRefFromUrl(url);
    if (ref !== expected) {
      throw new Error(
        `Supabase URL points at project "${ref ?? host}", expected "${expected}". ` +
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
  /** Expected project ref from the server environment. */
  SUPABASE_PROJECT_REF?: string | undefined;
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
  assertSupabaseProject({
    url: serverUrl,
    key: supabaseKey,
    expectedProjectRef: env.SUPABASE_PROJECT_REF,
  });
  return serverUrl;
}

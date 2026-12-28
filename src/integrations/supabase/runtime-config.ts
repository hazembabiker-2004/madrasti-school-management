import {
  parsePublicConfig,
  resolvePublicConfigFromEnv,
  type PublicSupabaseConfig,
} from "@/lib/public-config";

/**
 * Client-side resolution of the public Supabase config.
 *
 * Order: build-time VITE_* values (normal path, validated by the same
 * guards as every other source), then the runtime config fetched from
 * /api/public/config and cached in localStorage (so later offline
 * boots work), then — on the server only — the process environment.
 * The root component awaits ensureSupabaseConfig() before rendering
 * gated routes when build-time config is absent or invalid, so
 * the lazy supabase Proxy never creates a client before the runtime
 * config has had its chance to arrive.
 */
const CACHE_KEY = "madrasti.public-config.v1";

let runtimeConfig: PublicSupabaseConfig | null = null;
let ensurePromise: Promise<boolean> | null = null;

export function buildSupabaseConfig(): PublicSupabaseConfig | null {
  const url = (import.meta.env["VITE_SUPABASE_URL"] as string | undefined)?.trim();
  const key = (import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined)?.trim();
  const expectedProjectRef = (
    import.meta.env["VITE_EXPECTED_SUPABASE_PROJECT_REF"] as string | undefined
  )?.trim();
  if (!url || !key) return null;
  // Present is not valid: a build-time value that fails the public-key
  // or project guards (non-publishable key, wrong project, localhost
  // in production) must not mark the connection ready and open a
  // sign-in form that can only fail. Validating here makes an invalid
  // build config fall through to the runtime fetch below — and, when
  // that also fails, to the honest connection-error page.
  return parsePublicConfig({ url, key, expectedProjectRef }, import.meta.env.PROD);
}

export function hasBuildSupabaseConfig(): boolean {
  return buildSupabaseConfig() !== null;
}

function cachedConfig(): PublicSupabaseConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    return raw ? parsePublicConfig(JSON.parse(raw) as unknown, import.meta.env.PROD) : null;
  } catch {
    return null;
  }
}

function storeConfig(config: PublicSupabaseConfig): void {
  runtimeConfig = config;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(config));
  } catch {
    // Storage may be unavailable (private mode); memory copy still works.
  }
}

/** Synchronous resolution for client creation; null when unconfigured. */
export function resolveSupabaseConfig(): PublicSupabaseConfig | null {
  const build = buildSupabaseConfig();
  if (build) return build;
  if (runtimeConfig) return runtimeConfig;
  const cached = cachedConfig();
  if (cached) {
    runtimeConfig = cached;
    return cached;
  }
  if (typeof process !== "undefined" && typeof window === "undefined") {
    return resolvePublicConfigFromEnv(process.env, process.env["NODE_ENV"] === "production");
  }
  return null;
}

/**
 * Make sure a config is available, fetching the runtime public config
 * when build-time values and the local cache are both absent. Resolves
 * true when a config is ready; false leaves the honest config alert.
 */
export function ensureSupabaseConfig(
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<boolean> {
  if (resolveSupabaseConfig()) return Promise.resolve(true);
  if (typeof window === "undefined") return Promise.resolve(false);
  ensurePromise ??= (async () => {
    try {
      const response = await fetchFn("/api/public/config", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return false;
      const config = parsePublicConfig((await response.json()) as unknown, import.meta.env.PROD);
      if (!config) return false;
      storeConfig(config);
      return true;
    } catch {
      return false;
    } finally {
      ensurePromise = null;
    }
  })();
  return ensurePromise;
}

/** Test seam: forget the in-memory runtime config. */
export function resetRuntimeConfigForTests(): void {
  runtimeConfig = null;
  ensurePromise = null;
}

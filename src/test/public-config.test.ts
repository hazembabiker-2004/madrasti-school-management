import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EXPECTED_PROJECT_REF } from "@/integrations/supabase/project-guard";
import {
  buildSupabaseConfig,
  ensureSupabaseConfig,
  hasBuildSupabaseConfig,
  resetRuntimeConfigForTests,
  resolveSupabaseConfig,
} from "@/integrations/supabase/runtime-config";
import {
  connectionGate,
  parsePublicConfig,
  resolvePublicConfigFromEnv,
  shouldBlockForConfig,
} from "@/lib/public-config";

// Fabricated values only; never a real key.
const URL_OK = `https://${EXPECTED_PROJECT_REF}.supabase.co`;
const KEY_OK = `sb_${"publishable"}_testkey123`;

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.${Buffer.from("sig").toString("base64url")}`;
}

describe("resolvePublicConfigFromEnv", () => {
  it("resolves server-side names", () => {
    expect(
      resolvePublicConfigFromEnv({ SUPABASE_URL: URL_OK, SUPABASE_PUBLISHABLE_KEY: KEY_OK }),
    ).toEqual({ url: URL_OK, key: KEY_OK });
  });

  it("resolves Vercel–Supabase integration names with a legacy anon key", () => {
    const anon = fakeJwt({ role: "anon", iss: "supabase" });
    expect(
      resolvePublicConfigFromEnv({
        NEXT_PUBLIC_SUPABASE_URL: `${URL_OK}/`,
        SUPABASE_ANON_KEY: anon,
      }),
    ).toEqual({ url: URL_OK, key: anon });
  });

  it("never serves a secret or privileged-role key", () => {
    expect(
      resolvePublicConfigFromEnv({
        SUPABASE_URL: URL_OK,
        SUPABASE_PUBLISHABLE_KEY: `sb_${"secret"}_testkey123`,
      }),
    ).toBeNull();
    expect(
      resolvePublicConfigFromEnv({
        SUPABASE_URL: URL_OK,
        SUPABASE_ANON_KEY: fakeJwt({ role: `service_${"role"}` }),
      }),
    ).toBeNull();
  });

  it("rejects localhost in production but allows it in development", () => {
    const env = { SUPABASE_URL: "http://localhost:54321", SUPABASE_PUBLISHABLE_KEY: KEY_OK };
    expect(resolvePublicConfigFromEnv(env, true)).toBeNull();
    expect(resolvePublicConfigFromEnv(env, false)).toEqual({
      url: "http://localhost:54321",
      key: KEY_OK,
    });
    expect(parsePublicConfig({ url: "http://localhost:54321", key: KEY_OK }, true)).toBeNull();
    expect(parsePublicConfig({ url: "http://localhost:54321", key: KEY_OK }, false)).toEqual({
      url: "http://localhost:54321",
      key: KEY_OK,
    });
  });

  it("rejects a wrong project and missing values", () => {
    expect(
      resolvePublicConfigFromEnv({
        SUPABASE_URL: "https://aaaaaaaaaaaaaaaaaaaa.supabase.co",
        SUPABASE_PUBLISHABLE_KEY: KEY_OK,
      }),
    ).toBeNull();
    expect(resolvePublicConfigFromEnv({ SUPABASE_URL: URL_OK })).toBeNull();
    expect(resolvePublicConfigFromEnv(undefined)).toBeNull();
    expect(resolvePublicConfigFromEnv({})).toBeNull();
  });
});

describe("parsePublicConfig", () => {
  it("accepts a valid payload and rejects malformed or secret ones", () => {
    expect(parsePublicConfig({ url: URL_OK, key: KEY_OK })).toEqual({
      url: URL_OK,
      key: KEY_OK,
    });
    expect(parsePublicConfig(null)).toBeNull();
    expect(parsePublicConfig({ url: URL_OK })).toBeNull();
    expect(parsePublicConfig({ url: URL_OK, key: `sb_${"secret"}_x` })).toBeNull();
    expect(parsePublicConfig("nope")).toBeNull();
  });
});

describe("shouldBlockForConfig", () => {
  it("blocks gated routes only until settled, never public pages", () => {
    expect(shouldBlockForConfig("/", false, false)).toBe(true);
    expect(shouldBlockForConfig("/login", false, false)).toBe(true);
    expect(shouldBlockForConfig("/", false, true)).toBe(false);
    expect(shouldBlockForConfig("/", true, false)).toBe(false);
    expect(shouldBlockForConfig("/download", false, false)).toBe(false);
    expect(shouldBlockForConfig("/about", false, false)).toBe(false);
  });
});

describe("build-time config validation", () => {
  beforeEach(() => {
    resetRuntimeConfigForTests();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetRuntimeConfigForTests();
    window.localStorage.clear();
  });

  it("a valid build config is ready at once", () => {
    vi.stubEnv("VITE_SUPABASE_URL", `${URL_OK}/`);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", KEY_OK);
    expect(buildSupabaseConfig()).toEqual({ url: URL_OK, key: KEY_OK });
    expect(hasBuildSupabaseConfig()).toBe(true);
    expect(connectionGate("/login", "ready")).toBe("render");
  });

  it("present-but-invalid build config never opens an enabled login", async () => {
    // Non-publishable key present at build time: presence alone used
    // to mark the connection ready and render a doomed /login.
    vi.stubEnv("VITE_SUPABASE_URL", URL_OK);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "not-a-publishable-key");
    expect(buildSupabaseConfig()).toBeNull();
    expect(hasBuildSupabaseConfig()).toBe(false);
    expect(resolveSupabaseConfig()).toBeNull();

    // It falls through to the runtime config instead…
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ url: URL_OK, key: KEY_OK }));
    await expect(ensureSupabaseConfig(fetchFn)).resolves.toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(resolveSupabaseConfig()).toEqual({ url: URL_OK, key: KEY_OK });

    // …and when runtime also fails, /login meets the connection-error
    // page (sign-in disabled), never an enabled form.
    resetRuntimeConfigForTests();
    window.localStorage.clear();
    const unavailable = vi.fn<typeof fetch>(async () =>
      Response.json({ error: "config_unavailable" }, { status: 503 }),
    );
    await expect(ensureSupabaseConfig(unavailable)).resolves.toBe(false);
    expect(connectionGate("/login", "unavailable")).toBe("connection-error");
  });

  it("a wrong-project build URL is invalid too, not ready", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://aaaaaaaaaaaaaaaaaaaa.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", KEY_OK);
    expect(buildSupabaseConfig()).toBeNull();
    expect(hasBuildSupabaseConfig()).toBe(false);
    expect(resolveSupabaseConfig()).toBeNull();
  });
});

describe("ensureSupabaseConfig", () => {
  beforeEach(() => {
    resetRuntimeConfigForTests();
    window.localStorage.clear();
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetRuntimeConfigForTests();
    window.localStorage.clear();
  });

  it("fetches, caches, and then resolves synchronously", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ url: URL_OK, key: KEY_OK }));
    await expect(ensureSupabaseConfig(fetchFn)).resolves.toBe(true);
    expect(fetchFn).toHaveBeenCalledWith(
      "/api/public/config",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
    expect(resolveSupabaseConfig()).toEqual({ url: URL_OK, key: KEY_OK });
    resetRuntimeConfigForTests();
    expect(resolveSupabaseConfig()).toEqual({ url: URL_OK, key: KEY_OK });
  });

  it("reports failure on 503 and on network error without caching", async () => {
    const unavailable = vi.fn<typeof fetch>(async () =>
      Response.json({ error: "config_unavailable" }, { status: 503 }),
    );
    await expect(ensureSupabaseConfig(unavailable)).resolves.toBe(false);
    expect(resolveSupabaseConfig()).toBeNull();

    const offline = vi.fn<typeof fetch>(async () => {
      throw new Error("offline");
    });
    await expect(ensureSupabaseConfig(offline)).resolves.toBe(false);
    expect(resolveSupabaseConfig()).toBeNull();
  });
});

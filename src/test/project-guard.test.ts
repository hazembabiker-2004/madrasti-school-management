import { describe, expect, it } from "vitest";
import {
  assertSupabaseProject,
  normalizeExpectedProjectRef,
  projectRefFromUrl,
  resolveServerSupabaseUrl,
} from "@/integrations/supabase/project-guard";

// Fabricated refs only; the real expected ref lives in deployment env.
const EXPECTED = "aaaaaaaaaaaaaaaaaaaa";
const goodUrl = `https://${EXPECTED}.supabase.co`;
const publishable = "sb_publishable_example";

describe("projectRefFromUrl", () => {
  it("extracts the ref from a hosted Supabase URL", () => {
    expect(projectRefFromUrl(goodUrl)).toBe(EXPECTED);
    expect(projectRefFromUrl(`${goodUrl}/rest/v1/`)).toBe(EXPECTED);
  });

  it("returns null for local or malformed URLs", () => {
    expect(projectRefFromUrl("http://127.0.0.1:54321")).toBeNull();
    expect(projectRefFromUrl("not a url")).toBeNull();
    expect(projectRefFromUrl("https://example.com")).toBeNull();
  });
});

describe("assertSupabaseProject", () => {
  it("accepts the expected project with a publishable key", () => {
    expect(() =>
      assertSupabaseProject({ url: goodUrl, key: publishable, expectedProjectRef: EXPECTED }),
    ).not.toThrow();
  });

  it("rejects any other hosted project ref", () => {
    const wrong = "https://bbbbbbbbbbbbbbbbbbbb.supabase.co";
    expect(() =>
      assertSupabaseProject({ url: wrong, key: publishable, expectedProjectRef: EXPECTED }),
    ).toThrow(/wrong project/);
  });

  it("rejects a secret key in a public client", () => {
    expect(() =>
      assertSupabaseProject({
        url: goodUrl,
        key: "sb_secret_example",
        expectedProjectRef: EXPECTED,
      }),
    ).toThrow(/secret/);
  });

  it("accepts a secret key only for the server client, and rejects publishable there", () => {
    expect(() =>
      assertSupabaseProject({
        url: goodUrl,
        key: "sb_secret_example",
        expectedProjectRef: EXPECTED,
        allowSecretKey: true,
      }),
    ).not.toThrow();
    expect(() =>
      assertSupabaseProject({
        url: goodUrl,
        key: publishable,
        expectedProjectRef: EXPECTED,
        allowSecretKey: true,
      }),
    ).toThrow(/publishable/);
  });

  it("allows local development hosts but rejects unknown hosts and bad URLs", () => {
    expect(() =>
      assertSupabaseProject({ url: "http://127.0.0.1:54321", key: publishable }),
    ).not.toThrow();
    expect(() =>
      assertSupabaseProject({ url: "http://localhost:54321", key: publishable }),
    ).not.toThrow();
    expect(() =>
      assertSupabaseProject({
        url: "https://example.com",
        key: publishable,
        expectedProjectRef: EXPECTED,
      }),
    ).toThrow(/wrong project/);
    expect(() => assertSupabaseProject({ url: "not a url", key: publishable })).toThrow(
      /not a valid URL/,
    );
  });

  it("fails closed for a hosted URL when the expected ref is missing or malformed", () => {
    for (const expectedProjectRef of [undefined, null, "", "not-a-ref", "AAAA"]) {
      expect(
        () => assertSupabaseProject({ url: goodUrl, key: publishable, expectedProjectRef }),
        String(expectedProjectRef),
      ).toThrow(/Missing expected Supabase project ref/);
      expect(
        () =>
          assertSupabaseProject({
            url: goodUrl,
            key: publishable,
            expectedProjectRef,
            production: true,
          }),
        String(expectedProjectRef),
      ).toThrow(/Missing expected Supabase project ref/);
    }
    // Localhost development stays allowed without an expected ref.
    expect(() =>
      assertSupabaseProject({ url: "http://localhost:54321", key: publishable }),
    ).not.toThrow();
    // …but never in production.
    expect(() =>
      assertSupabaseProject({ url: "http://localhost:54321", key: publishable, production: true }),
    ).toThrow(/local host in a production build/);
  });

  it("normalizes only well-shaped expected refs", () => {
    expect(normalizeExpectedProjectRef(` ${EXPECTED.toUpperCase()} `)).toBe(EXPECTED);
    expect(normalizeExpectedProjectRef("")).toBeNull();
    expect(normalizeExpectedProjectRef(undefined)).toBeNull();
    expect(normalizeExpectedProjectRef("short")).toBeNull();
  });

  it("requires https for the hosted project", () => {
    expect(() =>
      assertSupabaseProject({
        url: `http://${EXPECTED}.supabase.co`,
        key: publishable,
        expectedProjectRef: EXPECTED,
      }),
    ).toThrow(/https/);
  });
});

describe("resolveServerSupabaseUrl (SSR SUPABASE_URL guard, SUPA-G4-02)", () => {
  const env = (url: string, key = publishable) => ({
    SUPABASE_URL: url,
    SUPABASE_PUBLISHABLE_KEY: key,
    SUPABASE_PROJECT_REF: EXPECTED,
  });

  it("rejects a wrong-project server URL instead of rewriting fetches to it", () => {
    const wrong = "https://bbbbbbbbbbbbbbbbbbbb.supabase.co";
    expect(() => resolveServerSupabaseUrl(goodUrl, publishable, env(wrong), true)).toThrow(
      /wrong project/,
    );
  });

  it("rejects an unknown non-Supabase server host and a malformed URL", () => {
    expect(() =>
      resolveServerSupabaseUrl(goodUrl, publishable, env("https://example.com"), true),
    ).toThrow(/wrong project/);
    expect(() => resolveServerSupabaseUrl(goodUrl, publishable, env("not a url"), true)).toThrow(
      /not a valid URL/,
    );
  });

  it("allows a localhost server stack and the expected project, trimming slashes", () => {
    expect(
      resolveServerSupabaseUrl(goodUrl, publishable, env("http://127.0.0.1:54321/"), true),
    ).toBe("http://127.0.0.1:54321");
    expect(
      resolveServerSupabaseUrl("http://127.0.0.1:54321", publishable, env(`${goodUrl}/`), true),
    ).toBe(goodUrl);
  });

  it("does not rewrite in the browser, when unset, identical, or key-mismatched", () => {
    const wrong = "https://bbbbbbbbbbbbbbbbbbbb.supabase.co";
    expect(resolveServerSupabaseUrl(goodUrl, publishable, env(wrong), false)).toBeUndefined();
    expect(resolveServerSupabaseUrl(goodUrl, publishable, undefined, true)).toBeUndefined();
    expect(resolveServerSupabaseUrl(goodUrl, publishable, {}, true)).toBeUndefined();
    expect(resolveServerSupabaseUrl(goodUrl, publishable, env(goodUrl), true)).toBeUndefined();
    expect(
      resolveServerSupabaseUrl(goodUrl, publishable, env(wrong, "sb_publishable_other"), true),
    ).toBeUndefined();
  });
});

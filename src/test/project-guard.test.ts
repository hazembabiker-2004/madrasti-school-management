import { describe, expect, it } from "vitest";
import {
  EXPECTED_PROJECT_REF,
  assertSupabaseProject,
  projectRefFromUrl,
} from "@/integrations/supabase/project-guard";

const goodUrl = `https://${EXPECTED_PROJECT_REF}.supabase.co`;
const publishable = "sb_publishable_example";

describe("projectRefFromUrl", () => {
  it("extracts the ref from a hosted Supabase URL", () => {
    expect(projectRefFromUrl(goodUrl)).toBe(EXPECTED_PROJECT_REF);
    expect(projectRefFromUrl(`${goodUrl}/rest/v1/`)).toBe(EXPECTED_PROJECT_REF);
  });

  it("returns null for local or malformed URLs", () => {
    expect(projectRefFromUrl("http://127.0.0.1:54321")).toBeNull();
    expect(projectRefFromUrl("not a url")).toBeNull();
    expect(projectRefFromUrl("https://example.com")).toBeNull();
  });
});

describe("assertSupabaseProject", () => {
  it("accepts the expected project with a publishable key", () => {
    expect(() => assertSupabaseProject({ url: goodUrl, key: publishable })).not.toThrow();
  });

  it("rejects any other hosted project ref", () => {
    const wrong = "https://aaaaaaaaaaaaaaaaaaaa.supabase.co";
    expect(() => assertSupabaseProject({ url: wrong, key: publishable })).toThrow(/wrong project/);
  });

  it("rejects a secret key in a public client", () => {
    expect(() => assertSupabaseProject({ url: goodUrl, key: "sb_secret_example" })).toThrow(
      /secret/,
    );
  });

  it("accepts a secret key only for the server client, and rejects publishable there", () => {
    expect(() =>
      assertSupabaseProject({ url: goodUrl, key: "sb_secret_example", allowSecretKey: true }),
    ).not.toThrow();
    expect(() =>
      assertSupabaseProject({ url: goodUrl, key: publishable, allowSecretKey: true }),
    ).toThrow(/publishable/);
  });

  it("allows local development hosts but rejects unknown hosts and bad URLs", () => {
    expect(() =>
      assertSupabaseProject({ url: "http://127.0.0.1:54321", key: publishable }),
    ).not.toThrow();
    expect(() =>
      assertSupabaseProject({ url: "http://localhost:54321", key: publishable }),
    ).not.toThrow();
    expect(() => assertSupabaseProject({ url: "https://example.com", key: publishable })).toThrow(
      /wrong project/,
    );
    expect(() => assertSupabaseProject({ url: "not a url", key: publishable })).toThrow(
      /not a valid URL/,
    );
  });

  it("requires https for the hosted project", () => {
    expect(() =>
      assertSupabaseProject({
        url: `http://${EXPECTED_PROJECT_REF}.supabase.co`,
        key: publishable,
      }),
    ).toThrow(/https/);
  });
});

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth-flow";

/**
 * Pins the required live Auth settings (docs/database-security.md, "Live
 * Auth settings gate"). supabase/config.toml is the canonical record; if a
 * value here loosens, this test fails before it can be pushed live.
 */
const config = readFileSync(path.resolve(__dirname, "../../supabase/config.toml"), "utf8");

function section(name: string): string {
  const start = config.indexOf(`[${name}]`);
  expect(start, `missing [${name}] section`).toBeGreaterThanOrEqual(0);
  const rest = config.slice(start + name.length + 2);
  const next = rest.indexOf("\n[");
  return next === -1 ? rest : rest.slice(0, next);
}

function value(body: string, key: string): string {
  const match = new RegExp(`^${key}\\s*=\\s*(.+)$`, "m").exec(body);
  expect(match, `missing ${key}`).not.toBeNull();
  return (match?.[1] ?? "").trim();
}

describe("supabase Auth config hardening", () => {
  const auth = section("auth");
  const email = section("auth.email");

  it("closes public and anonymous sign-up (accounts are operator-created)", () => {
    expect(value(auth, "enable_signup")).toBe("false");
    expect(value(auth, "enable_anonymous_sign_ins")).toBe("false");
    expect(value(email, "enable_signup")).toBe("false");
  });

  it("requires confirmed email and a real password policy", () => {
    expect(value(email, "enable_confirmations")).toBe("true");
    expect(value(email, "double_confirm_changes")).toBe("true");
    expect(value(email, "secure_password_change")).toBe("true");
    expect(Number(value(auth, "minimum_password_length"))).toBe(MIN_PASSWORD_LENGTH);
  });

  it("never hardcodes localhost as the site URL", () => {
    expect(value(auth, "site_url")).toBe('"env(SITE_URL)"');
    expect(config).not.toMatch(/site_url\s*=.*localhost/);
    expect(config).not.toMatch(/additional_redirect_urls\s*=.*localhost/);
  });

  it("rotates refresh tokens and keeps JWTs short-lived", () => {
    expect(value(auth, "enable_refresh_token_rotation")).toBe("true");
    expect(Number(value(auth, "refresh_token_reuse_interval"))).toBeLessThanOrEqual(10);
    expect(Number(value(auth, "jwt_expiry"))).toBeLessThanOrEqual(3600);
  });

  it("targets the real project and keeps redirects explicit", () => {
    expect(value(config, "project_id")).toBe('"lprrpexfdfpfegyqnjny"');
    const redirects = value(auth, "additional_redirect_urls");
    expect(redirects).not.toContain("*");
    expect(redirects).not.toContain("localhost");
  });

  it("commits no live SMTP section or secret values", () => {
    expect(config).not.toMatch(/^\[auth\.email\.smtp\]/m);
    expect(config).not.toMatch(/^(pass|user|host)\s*=\s*"(?!env\()/m);
  });
});

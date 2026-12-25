import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth-flow";
import { MOBILE_SET_PASSWORD_REDIRECT, productionAuthUrlIssues } from "@/lib/url-safety";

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

  it("wires the six Arabic RTL email templates with variable-only links", () => {
    // magic_link / email_change / reauthentication are preventive: no code
    // path triggers them today, but they are wired so enabling any of
    // those flows later can never fall back to Supabase's English default
    // templates. reauthentication is code-only (official Supabase format:
    // {{ .Token }}, no ConfirmationURL link).
    const templates = [
      ["invite", "invite.html"],
      ["confirmation", "confirmation.html"],
      ["recovery", "recovery.html"],
      ["magic_link", "magic_link.html"],
      ["email_change", "email_change.html"],
      ["reauthentication", "reauthentication.html"],
    ] as const;
    for (const [name, file] of templates) {
      const body = section(`auth.email.template.${name}`);
      expect(value(body, "subject")).toContain("مدرستي");
      expect(value(body, "content_path")).toBe(`"./supabase/templates/${file}"`);
      const html = readFileSync(
        path.resolve(__dirname, `../../supabase/templates/${file}`),
        "utf8",
      );
      // Arabic-first RTL «دفتر المدرسة» identity, official Supabase
      // variables. Link templates carry {{ .ConfirmationURL }};
      // reauthentication is code-only and must carry {{ .Token }} instead
      // (and never a confirmation link or site link).
      expect(html).toContain('lang="ar"');
      expect(html).toContain('dir="rtl"');
      expect(html).toContain("دفتر المدرسة");
      if (name === "reauthentication") {
        expect(html).toContain("{{ .Token }}");
        expect(html).not.toContain("{{ .ConfirmationURL }}");
        expect(html).not.toContain("{{ .SiteURL }}");
        expect(html).not.toContain("{{ .Email }}");
        // The code stays out of the subject line and the preheader.
        expect(value(body, "subject")).not.toContain("{{ .Token }}");
      } else if (name === "invite" || name === "recovery") {
        // Token-hash links only: fragment session tokens must never be
        // minted into mail (custom-scheme interception, wave320).
        expect(html).toContain("{{ .TokenHash }}");
        expect(html).not.toContain("{{ .ConfirmationURL }}");
        expect(html).not.toContain("{{ .Token }}");
      } else {
        expect(html).toContain("{{ .ConfirmationURL }}");
        expect(html).not.toContain("{{ .Token }}");
      }
      // Explicit right alignment (the outer centering cell would otherwise
      // inherit into the card) and light color-scheme (no dark-mode
      // auto-inversion of the paper identity).
      expect(html).toContain("text-align: right");
      expect(html).toContain('name="color-scheme" content="light"');
      // No pinned domain, localhost, wildcard, external asset, or secret:
      // every link target is a Supabase template variable only.
      expect(html).not.toMatch(/localhost|https?:\/\//i);
      expect(html).not.toContain("*");
      expect(html).not.toMatch(/service[_]role|sb_secret|api[_-]?key/i);
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      if (name === "reauthentication") {
        // Code-only: zero links, so zero link surface to pin or leak.
        expect(hrefs).toEqual([]);
      } else {
        expect(hrefs.length).toBeGreaterThan(0);
        for (const href of hrefs) {
          expect(
            href === "{{ .ConfirmationURL }}" ||
              href === "{{ .SiteURL }}" ||
              (href ?? "").startsWith(
                "{{ .SiteURL }}/set-password?token_hash={{ .TokenHash }}&type=",
              ),
          ).toBe(true);
        }
      }
      // {{ .NewEmail }} exists only in the email_change template (official
      // Supabase variable scope); the other five must not use it,
      // and email_change must name both the current and the new address.
      if (name === "email_change") {
        expect(html).toContain("{{ .Email }}");
        expect(html).toContain("{{ .NewEmail }}");
      } else {
        expect(html).not.toContain("{{ .NewEmail }}");
      }
    }
  });

  it("keeps the preventive templates untriggered and captcha out of redirects", () => {
    // The preventive wiring must stay honest: config declares the three
    // templates as not triggered by any current code path, and the mobile
    // captcha return (madrasti://captcha, a client-side auth-browser
    // redirect that Supabase never sees) is not smuggled into the Auth
    // redirect allow-list — that decision is documented in teamF, not
    // taken silently here.
    expect(config).toContain("Preventive only");
    expect(config).not.toContain("madrasti://captcha");
    expect(value(auth, "additional_redirect_urls")).not.toContain("captcha");
  });

  it("wires the seven security notifications Arabic, preventive, and explicitly disabled", () => {
    // Official Supabase format: auth.email.notification.<type> carries
    // enabled / subject / content_path, and a notification is sent only
    // when it is turned on at the project level — "enabled" is that
    // separate switch, so wiring subject/content_path alone never turns
    // one on. Every section must therefore declare enabled = false:
    // applying this config can never enable a notification implicitly,
    // and flipping one on stays a separate documented decision.
    expect(config).toContain("explicitly DISABLED");
    expect(config.match(/\[auth\.email\.notification\./g)).toHaveLength(7);
    const eventVariables = [
      "{{ .OldEmail }}",
      "{{ .Phone }}",
      "{{ .OldPhone }}",
      "{{ .FactorType }}",
      "{{ .Provider }}",
    ] as const;
    const notifications = [
      ["password_changed", []],
      ["email_changed", ["{{ .OldEmail }}"]],
      ["phone_changed", ["{{ .Phone }}", "{{ .OldPhone }}"]],
      ["mfa_factor_enrolled", ["{{ .FactorType }}"]],
      ["mfa_factor_unenrolled", ["{{ .FactorType }}"]],
      ["identity_linked", ["{{ .Provider }}"]],
      ["identity_unlinked", ["{{ .Provider }}"]],
    ] as const;
    for (const [name, ownVariables] of notifications) {
      const body = section(`auth.email.notification.${name}`);
      expect(value(body, "enabled"), name).toBe("false");
      expect(value(body, "subject")).toContain("تنبيه أمني");
      expect(value(body, "subject")).toContain("مدرستي");
      expect(value(body, "content_path")).toBe(`"./supabase/templates/${name}_notification.html"`);
      const html = readFileSync(
        path.resolve(__dirname, `../../supabase/templates/${name}_notification.html`),
        "utf8",
      );
      // Arabic-first RTL «دفتر المدرسة» identity, same as the six auth
      // templates, with explicit right alignment and light color-scheme.
      expect(html).toContain('lang="ar"');
      expect(html).toContain('dir="rtl"');
      expect(html).toContain("دفتر المدرسة");
      expect(html).toContain("إشعار أمني");
      expect(html).toContain("text-align: right");
      expect(html).toContain('name="color-scheme" content="light"');
      // Informational only, anti-phishing by design: zero links and
      // zero codes, and the copy says so. No pinned domain, localhost,
      // wildcard, external asset, or secret.
      expect(html.replace(/\s+/g, " ")).toContain("لا توجد روابط في هذه الرسالة");
      expect([...html.matchAll(/href="([^"]+)"/g)]).toEqual([]);
      expect(html).not.toMatch(/localhost|https?:\/\//i);
      expect(html).not.toContain("*");
      expect(html).not.toMatch(/service[_]role|sb_secret|api[_-]?key/i);
      for (const forbidden of [
        "{{ .ConfirmationURL }}",
        "{{ .Token }}",
        "{{ .TokenHash }}",
        "{{ .SiteURL }}",
        "{{ .NewEmail }}",
        "{{ .RedirectTo }}",
      ]) {
        expect(html, `${name} must not use ${forbidden}`).not.toContain(forbidden);
        expect(value(body, "subject")).not.toContain(forbidden);
      }
      // Official event-variable scope: {{ .Email }} identifies the
      // account in all seven; each event variable appears only in its
      // own notification (OldEmail in email_changed — where
      // {{ .Email }} is the new address — Phone/OldPhone in
      // phone_changed, FactorType in the MFA pair, Provider in the
      // identity pair) and nowhere else.
      expect(html).toContain("{{ .Email }}");
      for (const variable of eventVariables) {
        if ((ownVariables as readonly string[]).includes(variable)) {
          expect(html, `${name} must use ${variable}`).toContain(variable);
        } else {
          expect(html, `${name} must not use ${variable}`).not.toContain(variable);
        }
        // Sensitive values stay out of the subject line.
        expect(value(body, "subject")).not.toContain(variable);
      }
    }
  });

  it("allows exactly the one mobile set-password redirect, no variants", () => {
    const production = {
      siteUrl: "https://madrasti.example",
      signupOpen: false,
    };
    // The planned production allow-list: 3 web HTTPS + the mobile deep link.
    expect(
      productionAuthUrlIssues({
        ...production,
        redirectUrls: [
          "https://madrasti.example/login",
          "https://madrasti.example/setup",
          "https://madrasti.example/set-password",
          MOBILE_SET_PASSWORD_REDIRECT,
        ],
      }),
    ).toEqual([]);
    expect(MOBILE_SET_PASSWORD_REDIRECT).toBe("madrasti://set-password");
    // Every near-miss variant stays rejected: the exception is exact-match
    // only, never a scheme/host/path pattern or wildcard.
    for (const variant of [
      "madrasti://set-password/",
      "madrasti://set-password?next=/login",
      "madrasti://set-password#token",
      "madrasti://set-password/extra",
      "madrasti://login",
      "madrasti://captcha",
      "evil://set-password",
      "madrasti://*",
      "MADRasti://set-password",
    ]) {
      expect(
        productionAuthUrlIssues({ ...production, redirectUrls: [variant] }),
        variant,
      ).not.toEqual([]);
    }
  });
});

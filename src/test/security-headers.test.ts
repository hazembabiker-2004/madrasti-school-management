import { describe, expect, it } from "vitest";

// Fabricated expected ref, supplied the way deployment env supplies
// it; the real ref is never committed.
const EXPECTED = "aaaaaaaaaaaaaaaaaaaa";
process.env["SUPABASE_PROJECT_REF"] = EXPECTED;
import { parseCaptchaConfig } from "@/lib/captcha";
import { contentSecurityPolicy, createCspNonce, withSecurityHeaders } from "@/lib/security-headers";

const html = () =>
  new Response("<!doctype html><title>مدرستي</title>", {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

describe("security headers (phase 14)", () => {
  it("locks down framing, plugins, base tag, and foreign origins in CSP", () => {
    const csp = contentSecurityPolicy(new URL("https://madrasti.example/org"));
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("allows exactly the Supabase origin the app uses, no Google Fonts (pentest4)", () => {
    const csp = contentSecurityPolicy(new URL("https://madrasti.example/"), {
      captcha: { kind: "off" },
    });
    // Pinned to the guarded project ref, never a supabase.co wildcard.
    expect(csp).toContain(
      `connect-src 'self' https://${EXPECTED}.supabase.co wss://${EXPECTED}.supabase.co`,
    );
    expect(csp).toContain(`img-src 'self' data: blob: https://${EXPECTED}.supabase.co`);
    expect(csp).not.toContain("*.supabase.co");
    // Unconfigured environment: non-localhost policy fails closed,
    // localhost development still renders without a hosted origin.
    expect(() =>
      contentSecurityPolicy(new URL("https://madrasti.example/"), {
        captcha: { kind: "off" },
        expectedProjectRef: null,
      }),
    ).toThrow(/Missing expected Supabase project ref/);
    const local = contentSecurityPolicy(new URL("http://localhost:5173/"), {
      captcha: { kind: "off" },
      expectedProjectRef: null,
    });
    expect(local).not.toContain("supabase.co");
    expect(csp).toContain("style-src 'self' 'unsafe-inline';");
    expect(csp).toContain("font-src 'self';");
    expect(csp).not.toContain("fonts.googleapis.com");
    expect(csp).not.toContain("fonts.gstatic.com");
    // No Captcha configured: no provider origin, no frames at all.
    expect(csp).toContain("frame-src 'none'");
    expect(csp).not.toContain("hcaptcha");
    expect(csp).not.toContain("cloudflare");
  });

  it("an empty SUPABASE_PROJECT_REF never shadows the configured fallback", () => {
    const saved = process.env["SUPABASE_PROJECT_REF"];
    process.env["SUPABASE_PROJECT_REF"] = "";
    process.env["VITE_EXPECTED_SUPABASE_PROJECT_REF"] = EXPECTED;
    try {
      const csp = contentSecurityPolicy(new URL("https://madrasti.example/"), {
        captcha: { kind: "off" },
      });
      expect(csp).toContain(`https://${EXPECTED}.supabase.co`);
    } finally {
      process.env["SUPABASE_PROJECT_REF"] = saved;
      delete process.env["VITE_EXPECTED_SUPABASE_PROJECT_REF"];
    }
  });

  it("production script-src is nonce-only: no unsafe-inline, no inline handlers", () => {
    const nonce = createCspNonce();
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(createCspNonce()).not.toBe(nonce);
    const csp = contentSecurityPolicy(new URL("https://madrasti.example/login"), {
      nonce,
      captcha: { kind: "off" },
    });
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src "));
    expect(scriptSrc).toBe(`script-src 'self' 'nonce-${nonce}'`);
    expect(csp).toContain("script-src-attr 'none'");
    // A malformed nonce is dropped, never interpolated into the header.
    const dropped = contentSecurityPolicy(new URL("https://madrasti.example/login"), {
      nonce: "x'; script-src *",
      captcha: { kind: "off" },
    });
    expect(dropped).not.toContain("nonce-");
    expect(dropped).not.toContain("script-src *");
  });

  it("admits exactly the configured Captcha provider, linked to its config", () => {
    const url = new URL("https://madrasti.example/login");
    // The same parse the widget uses drives the policy: provider +
    // site key set together is the only state that admits origins.
    const turnstile = contentSecurityPolicy(url, {
      nonce: "abcdefghijklmnop",
      captcha: parseCaptchaConfig("turnstile", "site-key"),
    });
    expect(turnstile).toContain(
      "script-src 'self' 'nonce-abcdefghijklmnop' https://challenges.cloudflare.com",
    );
    expect(turnstile).toContain("frame-src https://challenges.cloudflare.com");
    expect(turnstile).not.toContain("hcaptcha");

    const hcaptcha = contentSecurityPolicy(url, {
      nonce: "abcdefghijklmnop",
      captcha: parseCaptchaConfig("hcaptcha", "site-key"),
    });
    expect(hcaptcha).toContain("https://hcaptcha.com https://*.hcaptcha.com");
    expect(hcaptcha).toContain("frame-src https://hcaptcha.com https://*.hcaptcha.com");
    expect(hcaptcha).not.toContain("cloudflare");

    // Half-set / unknown configuration admits nothing (widget is in
    // its configuration-error state and loads no provider script).
    for (const state of [
      parseCaptchaConfig("turnstile", ""),
      parseCaptchaConfig("", "site-key"),
      parseCaptchaConfig("recaptcha", "site-key"),
      parseCaptchaConfig(undefined, undefined),
    ]) {
      const csp = contentSecurityPolicy(url, { captcha: state });
      expect(csp).toContain("frame-src 'none'");
      expect(csp).not.toContain("hcaptcha");
      expect(csp).not.toContain("cloudflare");
    }
  });

  it("relaxes only localhost development (HMR) and never sends HSTS there", () => {
    const request = new Request("http://localhost:5173/");
    const response = withSecurityHeaders(request, html());
    expect(response.headers.get("content-security-policy")).toContain("'unsafe-eval'");
    expect(response.headers.get("content-security-policy")).not.toContain(
      "upgrade-insecure-requests",
    );
    expect(response.headers.get("strict-transport-security")).toBeNull();
  });

  it("sets the full header set and HSTS on HTTPS production responses", () => {
    const request = new Request("https://madrasti.example/dashboard");
    const response = withSecurityHeaders(request, html());
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("permissions-policy")).toContain("camera=()");
    expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(response.headers.get("strict-transport-security")).toContain("max-age=31536000");
    // Per-user HTML is never stored by a shared cache.
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("marks hashed assets immutable and respects an explicit cache decision", () => {
    const asset = withSecurityHeaders(
      new Request("https://madrasti.example/assets/app-abc123.js"),
      new Response("export {}", { headers: { "content-type": "text/javascript" } }),
    );
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    const explicit = withSecurityHeaders(
      new Request("https://madrasti.example/assets/app-abc123.js"),
      new Response("export {}", {
        headers: { "content-type": "text/javascript", "cache-control": "private" },
      }),
    );
    expect(explicit.headers.get("cache-control")).toBe("private");
  });

  it("never pins an /assets/ error immutable", () => {
    for (const status of [404, 500]) {
      const response = withSecurityHeaders(
        new Request("https://madrasti.example/assets/app-stale.js"),
        new Response("nope", {
          status,
          headers: {
            "content-type": "text/javascript",
            "cache-control": "public, max-age=31536000, immutable",
          },
        }),
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("preserves status and body, including null-body statuses", async () => {
    const created = withSecurityHeaders(
      new Request("https://madrasti.example/api/things", { method: "POST" }),
      new Response('{"ok":true}', { status: 201, headers: { "content-type": "application/json" } }),
    );
    expect(created.status).toBe(201);
    expect(await created.text()).toBe('{"ok":true}');
    expect(created.headers.get("cache-control")).toBe("no-store");

    const noContent = withSecurityHeaders(
      new Request("https://madrasti.example/api/things/1", { method: "DELETE" }),
      new Response(null, { status: 204 }),
    );
    expect(noContent.status).toBe(204);
    expect(noContent.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, withSecurityHeaders } from "@/lib/security-headers";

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

  it("allows exactly the Supabase and Google Fonts origins the app uses", () => {
    const csp = contentSecurityPolicy(new URL("https://madrasti.example/"));
    expect(csp).toContain("connect-src 'self' https://*.supabase.co wss://*.supabase.co");
    expect(csp).toContain("img-src 'self' data: blob: https://*.supabase.co");
    expect(csp).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
    expect(csp).toContain("font-src 'self' https://fonts.gstatic.com data:");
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
    expect(response.headers.get("referrer-policy")).toBe("same-origin");
    expect(response.headers.get("permissions-policy")).toContain("camera=()");
    expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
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

import { describe, expect, it } from "vitest";

import { chartStyleCss } from "@/lib/chart-style";
import { safeCsvFilename, toCsv } from "@/lib/csv";
import { sniffLogoType } from "@/lib/phase5";
import { securityHeaders, withSecurityHeaders } from "@/lib/security-headers";
import { productionAuthUrlIssues, safeInternalPath } from "@/lib/url-safety";

describe("security headers", () => {
  it("sets CSP and hardening headers, HSTS only on HTTPS", () => {
    const https = securityHeaders("https://school.example/org/fees", "text/html; charset=utf-8");
    expect(https["Content-Security-Policy"]).toContain("object-src 'none'");
    expect(https["Content-Security-Policy"]).toContain("base-uri 'self'");
    expect(https["X-Content-Type-Options"]).toBe("nosniff");
    expect(https["Strict-Transport-Security"]).toContain("max-age=31536000");
    expect(https["Cache-Control"]).toBe("no-store");
    const http = securityHeaders("http://localhost:3000/", "application/json");
    expect(http["Strict-Transport-Security"]).toBeUndefined();
    expect(http["Cache-Control"]).toBeUndefined();
  });

  it("wraps a response without changing status or body", async () => {
    const wrapped = withSecurityHeaders(
      new Response("ok", { status: 201, headers: { "content-type": "text/plain" } }),
      "https://school.example/api",
    );
    expect(wrapped.status).toBe(201);
    expect(await wrapped.text()).toBe("ok");
    expect(wrapped.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });
});

describe("safeInternalPath", () => {
  it("accepts internal paths and rejects open-redirect shapes", () => {
    expect(safeInternalPath("/org/fees?page=2")).toBe("/org/fees?page=2");
    for (const bad of [
      "//evil.example",
      "/\\evil.example",
      "/%2fevil.example",
      "/%5cevil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "/\n/evil",
      "",
      null,
      42,
      `/${"a".repeat(600)}`,
    ]) {
      expect(safeInternalPath(bad)).toBe("/dashboard");
    }
  });
});

describe("productionAuthUrlIssues", () => {
  it("flags the current localhost/open-signup shape", () => {
    expect(
      productionAuthUrlIssues({
        siteUrl: "http://localhost:3000",
        redirectUrls: [],
        signupOpen: true,
      }),
    ).toEqual(
      expect.arrayContaining(["site_url_not_https", "redirect_allow_list_empty", "signup_open"]),
    );
  });

  it("rejects wildcards and cross-origin redirects, accepts exact production URLs", () => {
    expect(
      productionAuthUrlIssues({
        siteUrl: "https://school.example",
        redirectUrls: ["https://school.example/*", "https://evil.example/cb"],
        signupOpen: false,
      }),
    ).toEqual(expect.arrayContaining(["redirect_wildcard", "redirect_cross_origin"]));
    expect(
      productionAuthUrlIssues({
        siteUrl: "https://school.example",
        redirectUrls: ["https://school.example/login"],
        signupOpen: false,
      }),
    ).toEqual([]);
  });
});

describe("csv export", () => {
  it("neutralizes formula injection but keeps numbers numeric", () => {
    const csv = toCsv([
      ["name", "amount"],
      ['=HYPERLINK("https://evil.example")', -5],
      ["  +2+2", 10],
      ["@SUM(A1:A9)", null],
      ["طالب, أول", 3],
    ]);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'  +2+2");
    expect(csv).toContain("'@SUM(A1:A9)");
    expect(csv).toContain(",-5");
    expect(csv).toContain('"طالب, أول"');
    expect(csv.startsWith("\uFEFF")).toBe(true);
  });

  it("sanitizes download file names", () => {
    expect(safeCsvFilename("../كشف/الدرجات")).toBe("-كشف-الدرجات.csv");
    expect(safeCsvFilename("")).toBe("export.csv");
  });
});

describe("chart style", () => {
  it("drops keys and colors that could break out of the style block", () => {
    const css = chartStyleCss(
      "chart-1",
      {
        good: { color: "#1d4ed8" },
        "x}body{display:none": { color: "red" },
        evil: { color: "red}</style><script>alert(1)</script>" },
        themed: { theme: { light: "hsl(210 45% 22%)", dark: "url(https://evil.example)" } },
      },
      { light: "", dark: ".dark" },
    );
    expect(css).toContain("--color-good: #1d4ed8;");
    expect(css).toContain("--color-themed: hsl(210 45% 22%);");
    expect(css).not.toContain("script");
    expect(css).not.toContain("display:none");
    expect(css).not.toContain("evil.example");
  });
});

describe("logo sniffing", () => {
  it("recognizes png/jpeg/webp by magic bytes and rejects disguised content", () => {
    expect(sniffLogoType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      "image/png",
    );
    expect(sniffLogoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46], 0);
    webp.set([0x57, 0x45, 0x42, 0x50], 8);
    expect(sniffLogoType(webp)).toBe("image/webp");
    expect(sniffLogoType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffLogoType(new Uint8Array())).toBeNull();
  });
});

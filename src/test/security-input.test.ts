import { describe, expect, it } from "vitest";

import { chartStyleCss } from "@/lib/chart-style";
import { safeInternalPath as safeInternalPathFromNotifications } from "@/lib/notifications";
import { sniffLogoType } from "@/lib/phase5";
import { productionAuthUrlIssues, safeInternalPath } from "@/lib/url-safety";

// Adapted from PR #33 (muse/clean5-input-headers): only the pieces that were
// still missing here. Its security-headers/CSV cases are already covered by
// security-headers.test.ts and wave-p1.test.ts on this tree.

describe("safeInternalPath", () => {
  it("accepts known in-app routes and rejects open-redirect shapes", () => {
    expect(safeInternalPath("/org/fees")).toBe("/org/fees");
    expect(safeInternalPath("/dashboard")).toBe("/dashboard");
    expect(safeInternalPath("/platform/organizations")).toBe("/platform/organizations");
    for (const bad of [
      "//evil.example",
      "/\\evil.example",
      "/org/%2fevil.example",
      "/org/%5cevil.example",
      "/org/%2e%2e/platform",
      "https://evil.example",
      "javascript:alert(1)",
      "/org/../platform",
      "/org/./fees",
      "/org/fees?page=2",
      "/login",
      "/org\n/fees",
      " /org/fees",
      "",
      null,
      undefined,
      42,
      `/org/${"a".repeat(600)}`,
    ]) {
      expect(safeInternalPath(bad)).toBeNull();
    }
  });

  it("is the same gate notifications/search navigation already calls", () => {
    expect(safeInternalPathFromNotifications).toBe(safeInternalPath);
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

  it("keeps safe var()/rgb() colors and rejects an unsafe chart id", () => {
    const config = {
      brand: { color: "var(--brand)" },
      soft: { color: "rgb(29, 78, 216)" },
    };
    const css = chartStyleCss("chart-2", config, { light: "" });
    expect(css).toContain("--color-brand: var(--brand);");
    expect(css).toContain("--color-soft: rgb(29, 78, 216);");
    expect(chartStyleCss("x}body{display:none", config, { light: "" })).toBe("");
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

  it("rejects truncated signatures and RIFF containers that are not WebP", () => {
    expect(sniffLogoType(new Uint8Array([0x89, 0x50, 0x4e]))).toBeNull();
    const riffWave = new Uint8Array(12);
    riffWave.set([0x52, 0x49, 0x46, 0x46], 0);
    riffWave.set([0x57, 0x41, 0x56, 0x45], 8);
    expect(sniffLogoType(riffWave)).toBeNull();
  });
});

describe("productionAuthUrlIssues", () => {
  const production = {
    siteUrl: "https://madrasti.example",
    redirectUrls: ["https://madrasti.example/auth/callback"],
    signupOpen: false,
  };

  it("accepts a production-shaped configuration", () => {
    expect(productionAuthUrlIssues(production)).toEqual([]);
  });

  it("rejects localhost, http, credentialed and non-origin site URLs", () => {
    expect(productionAuthUrlIssues({ ...production, siteUrl: "http://localhost:3000" })).toContain(
      "site_url_not_https",
    );
    expect(productionAuthUrlIssues({ ...production, siteUrl: "https://localhost:3000" })).toContain(
      "site_url_localhost",
    );
    expect(productionAuthUrlIssues({ ...production, siteUrl: "https://[::1]" })).toContain(
      "site_url_localhost",
    );
    expect(
      productionAuthUrlIssues({ ...production, siteUrl: "https://user:pass@madrasti.example" }),
    ).toContain("site_url_credentials");
    expect(
      productionAuthUrlIssues({ ...production, siteUrl: "https://madrasti.example/app?x=1" }),
    ).toContain("site_url_not_origin");
  });

  it("rejects wildcard, localhost, cross-origin and fragment redirects", () => {
    const issues = productionAuthUrlIssues({
      ...production,
      redirectUrls: [
        "https://*.madrasti.example/callback",
        "https://localhost:3000/callback",
        "https://evil.example/callback",
        "https://madrasti.example/callback#token",
        "http://madrasti.example/callback",
      ],
    });
    expect(issues).toEqual(
      expect.arrayContaining([
        "redirect_wildcard",
        "redirect_localhost",
        "redirect_cross_origin",
        "redirect_fragment",
        "redirect_not_https",
      ]),
    );
  });

  it("rejects an empty allow list and open public sign-up, deduplicated", () => {
    expect(
      productionAuthUrlIssues({ siteUrl: production.siteUrl, redirectUrls: [], signupOpen: true }),
    ).toEqual(["redirect_allow_list_empty", "signup_open"]);
    expect(
      productionAuthUrlIssues({
        ...production,
        redirectUrls: ["https://*.a.example/**", "https://*.b.example/**"],
      }),
    ).toEqual(["redirect_wildcard"]);
  });
});

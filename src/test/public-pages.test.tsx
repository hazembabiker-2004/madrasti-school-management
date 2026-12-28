// Public signed-out pages (download/about/privacy/developer) + PWA
// assets. Mounts the real route components in Arabic with the same
// router stand-in as routes-render.test.tsx, proves the ar/en `public`
// locale keys mirror each other exactly, and checks the manifest,
// service worker and build-generated icons on disk. Both Android
// variants are published (1.3.0), so the download page must show the
// two download buttons and present-tense published copy, never the
// pre-publication "no download button yet" wording.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: unknown) => ({ options, path }),
  Link: ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => (
    <a href={typeof to === "string" ? to : "#"} {...rest}>
      {children}
    </a>
  ),
}));

// Imported after the mock above (vitest hoists vi.mock).
import i18n from "@/lib/i18n";
import { ANDROID_DOWNLOADS } from "@/lib/downloads";
import { registerServiceWorker } from "@/lib/pwa";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";
import { Route as AboutRoute } from "@/routes/about";
import { Route as DeveloperRoute } from "@/routes/developer";
import { Route as DownloadRoute } from "@/routes/download";
import { Route as PrivacyRoute } from "@/routes/privacy";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Extract the page component from a (mocked) file route, checked at runtime. */
function pageComponent(route: { path: string; options: unknown }): ComponentType {
  const options = isRecord(route.options) ? route.options : {};
  const component = options["component"];
  if (typeof component !== "function") throw new Error(`${route.path} has no component`);
  return component as ComponentType;
}

function flattenKeys(value: unknown, prefix = ""): string[] {
  if (!isRecord(value)) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    flattenKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

function leafValues(value: unknown): unknown[] {
  if (!isRecord(value)) return [value];
  return Object.values(value).flatMap(leafValues);
}

beforeEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
});

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
});

describe("public pages render in Arabic, signed out", () => {
  it("download: Android published state, PWA steps, Apple coming soon, invite-only", () => {
    const Page = pageComponent(DownloadRoute);
    const { container } = render(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "تنزيل مدرستي" })).toBeInTheDocument();
    // Both variants (lite/modern) are published, in one choice table.
    expect(screen.queryByText("قيد التجهيز")).toBeNull();
    expect(screen.getByText("مدرستي — نسخة الهاتف القديم الخفيفة")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "هاتفك قديم أم حديث؟" })).toBeInTheDocument();
    expect(screen.getByText("مدرستي — نسخة الهاتف الحديث الكاملة")).toBeInTheDocument();
    expect(screen.getByText(/قد تبدو النسخة الخفيفة أكبر حجماً/)).toBeInTheDocument();
    expect(screen.getByText(/حول الهاتف/)).toBeInTheDocument();
    expect(screen.getByText(/قد يكون مزيفاً/)).toBeInTheDocument();
    expect(screen.getByText(/بصمة الملف وبصمة شهادة التوقيع منشورتان هنا/)).toBeInTheDocument();
    // Sideload guidance, Play Protect without disabling protection.
    // Published-state copy: no pre-publication wording anywhere.
    expect(screen.getByRole("heading", { name: "خطوات التثبيت" })).toBeInTheDocument();
    expect(screen.getByText(/النسختان منشورتان الآن بزرَّي تنزيل/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/عند النشر|لا زر تنزيل بعد|ستُنشر هنا/);
    expect(screen.getByText(/Play Protect/)).toBeInTheDocument();
    expect(screen.getByText(/Android 8.0 فأحدث/)).toBeInTheDocument();
    expect(screen.getByText(/Android 11 فأحدث/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "التثبيت من المتصفح دون ملف" })).toBeInTheDocument();
    expect(screen.getByText(/إضافة إلى الشاشة الرئيسية/)).toBeInTheDocument();
    expect(screen.getByText(/تطبيق Apple سيظهر قريباً/)).toBeInTheDocument();
    expect(screen.getByText("قريباً")).toBeInTheDocument();
    expect(screen.getByText(/الدخول بالدعوة فقط/)).toBeInTheDocument();
    // Real downloads only: دفتر streaming buttons for both measured
    // APKs, each with its native direct link beside it, no IPA.
    expect(screen.getByRole("button", { name: "نزّل نسخة الهاتف القديم" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "نزّل نسخة الهاتف الحديث" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /رابط مباشر/ })).toHaveLength(2);
    expect(container.querySelectorAll("a[download]")).toHaveLength(2);
    expect(container.innerHTML).toMatch(/madrasti-lite-1\.3\.0\.apk/);
    expect(container.innerHTML).toMatch(/madrasti-modern-1\.3\.0\.apk/);
    expect(container.innerHTML).not.toMatch(/\.ipa/i);
  });

  it("about: system scope, features, languages and devices", () => {
    const Page = pageComponent(AboutRoute);
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "عن مدرستي" })).toBeInTheDocument();
    for (const feature of [
      "مؤسسات وفروع متعددة",
      "الحضور والغياب",
      "الدرجات والنتائج",
      "الجدول الدراسي",
      "الرسوم والمالية",
      "الإشعارات والتقارير",
      "العربية أولاً، والإنجليزية كاملة",
      "على الويب والهاتف",
    ]) {
      expect(screen.getByRole("heading", { name: feature })).toBeInTheDocument();
    }
  });

  it("privacy: isolation, roles, invitations, audit, no sale of data", () => {
    const Page = pageComponent(PrivacyRoute);
    const { container } = render(<Page />);
    expect(
      screen.getByRole("heading", { level: 1, name: "الخصوصية والحماية" }),
    ).toBeInTheDocument();
    for (const item of [
      "عزل المؤسسات",
      "صلاحيات الأدوار ونطاقات الفروع",
      "الدعوات فقط",
      "سجل التدقيق",
      "جلسات آمنة",
      "لا بيع بيانات ولا إعلانات",
      "بيانات الطلاب ضمن مؤسستهم",
    ]) {
      expect(screen.getByRole("heading", { name: item })).toBeInTheDocument();
    }
    expect(container.textContent).toMatch(/RLS/);
    // Honest copy: no claimed certifications or store/launch claims.
    expect(container.textContent).not.toMatch(/ISO|شهادة معتمدة|App Store|Google Play/);
  });

  it("developer: Hazem Babiker from Sudan, no email or personal link", () => {
    const Page = pageComponent(DeveloperRoute);
    const { container } = render(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "عن المطوّر" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "حازم بابكر" })).toBeInTheDocument();
    expect(screen.getAllByText(/من السودان/).length).toBeGreaterThan(0);
    expect(container.textContent).toMatch(/Hazem Babiker/);
    expect(container.textContent).not.toContain("@");
    expect(container.querySelectorAll('a[href^="http"]')).toHaveLength(0);
  });

  it("shared chrome: four-page nav, footer links, language switch, sign-in", () => {
    const Page = pageComponent(AboutRoute);
    render(<Page />);
    for (const name of ["تنزيل التطبيق", "عن مدرستي", "الخصوصية والحماية", "عن المطوّر"]) {
      // Header nav + footer nav (the Brand link adds a third "about").
      expect(screen.getAllByRole("link", { name }).length).toBeGreaterThanOrEqual(2);
    }
    expect(screen.getByRole("link", { name: "تسجيل الدخول" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("button", { name: /English/ })).toBeInTheDocument();
    const current = screen
      .getAllByRole("link", { name: "عن مدرستي" })
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(current.length).toBeGreaterThanOrEqual(2);
  });

  it("renders in English after switching language", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    const Page = pageComponent(DownloadRoute);
    const { container } = render(<Page />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Download Madrasti" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/The Apple app will appear soon/)).toBeInTheDocument();
    // Both variants are published: no preparation badge, two دفتر
    // download buttons each with a native direct link beside it.
    expect(screen.queryByText("In preparation")).toBeNull();
    expect(screen.getByText("Madrasti — light version for old phones")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Is your phone old or modern?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Madrasti — full version for modern phones")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download the old-phone version" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download the modern-phone version" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Direct link/ })).toHaveLength(2);
    expect(container.querySelectorAll("a[download]")).toHaveLength(2);
    expect(container.innerHTML).toMatch(/madrasti-lite-1\.3\.0\.apk/);
    expect(container.innerHTML).toMatch(/madrasti-modern-1\.3\.0\.apk/);
    expect(container.innerHTML).not.toMatch(/\.ipa/i);
    expect(screen.getByRole("heading", { name: "Install steps" })).toBeInTheDocument();
    expect(screen.getByText(/Both versions are published now/)).toBeInTheDocument();
    expect(
      screen.getByText(/fingerprint are published here beside the download button/),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(
      /once published|no download button yet|will be published here/i,
    );
  });
});

describe("public locale keys mirror between Arabic and English", () => {
  it("identical key sets under the single `public` key, all non-empty strings", () => {
    const arKeys = flattenKeys(ar.public).sort();
    const enKeys = flattenKeys(en.public).sort();
    expect(arKeys.length).toBeGreaterThan(40);
    expect(enKeys).toEqual(arKeys);
    for (const value of [...leafValues(ar.public), ...leafValues(en.public)]) {
      expect(typeof value).toBe("string");
      expect((value as string).trim().length).toBeGreaterThan(0);
    }
  });

  it("both Android variants are published from the verified 1.3.0 build", () => {
    expect(ANDROID_DOWNLOADS.map((d) => d.variant)).toEqual(["lite", "modern"]);
    for (const download of ANDROID_DOWNLOADS) {
      expect(download.url).toBe(
        `https://madrasti-azure.vercel.app/downloads/madrasti-${download.variant}-1.3.0.apk`,
      );
      expect(download.sizeMiB).not.toBeNull();
      expect(download.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(download.signingCertSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(download.version).toBe("1.3.0");
    }
  });
});

describe("PWA assets", () => {
  it("manifest declares the Arabic RTL standalone app and its icons", () => {
    const manifest: unknown = JSON.parse(
      readFileSync(join(process.cwd(), "public/manifest.webmanifest"), "utf8"),
    );
    expect(isRecord(manifest)).toBe(true);
    if (!isRecord(manifest)) return;
    expect(manifest["name"]).toBe("مدرستي");
    expect(manifest["dir"]).toBe("rtl");
    expect(manifest["lang"]).toBe("ar");
    expect(manifest["display"]).toBe("standalone");
    expect(manifest["theme_color"]).toBe("#173b2a");
    expect(manifest["background_color"]).toBe("#f6f1e7");
    const icons = Array.isArray(manifest["icons"]) ? manifest["icons"] : [];
    const srcs = icons.flatMap((icon) =>
      isRecord(icon) && typeof icon["src"] === "string" ? [icon["src"]] : [],
    );
    expect(srcs).toContain("/icons/icon-192.png");
    expect(srcs).toContain("/icons/icon-512.png");
    expect(srcs).toContain("/favicon.svg");
  });

  it("service worker caches static assets only, never pages or API data", () => {
    const sw = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");
    expect(sw).toMatch(/CACHE_VERSION = "v\d+"/);
    expect(sw).toContain('url.pathname.startsWith("/assets/")');
    expect(sw).toContain('url.pathname.startsWith("/api/")');
    expect(sw).toContain("url.origin !== self.location.origin");
    expect(sw).toContain('request.mode === "navigate"');
    expect(sw).toContain("caches.delete");
    // Navigations are answered from the network/offline page, never put
    // into a cache; both cache.put sites (precache + runtime) are
    // behind the static-asset integrity guard (pentest4 SW-1).
    expect(sw.match(/cache\.put/g)).toHaveLength(2);
  });

  // Spawns a Node subprocess that renders PNGs; under parallel-team CPU
  // contention that alone can exceed the default 5s test timeout, so
  // this one test gets an explicit budget (assertions unchanged).
  it("icon generator produces real 192/512/180 PNGs with no dependencies", () => {
    const dir = mkdtempSync(join(tmpdir(), "madrasti-icons-"));
    try {
      execFileSync("node", [join(process.cwd(), "scripts/generate-pwa-icons.mjs"), dir], {
        stdio: "pipe",
      });
      const expected: [string, number][] = [
        ["icon-192.png", 192],
        ["icon-512.png", 512],
        ["apple-touch-icon.png", 180],
      ];
      for (const [file, size] of expected) {
        const png = readFileSync(join(dir, file));
        expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        expect(png.readUInt32BE(16)).toBe(size);
        expect(png.readUInt32BE(20)).toBe(size);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("service-worker registration is a safe no-op outside production HTTPS", () => {
    expect(() => registerServiceWorker()).not.toThrow();
  });
});

// Wave-2: preferences store, formatting helpers, useIsMobile and the
// ar/en i18n contract (key parity, interpolation parity, every static
// t("…") key exists). Known product gaps are pinned exactly: fixing one
// (or adding a new one) fails this file until the pin is updated, so the
// gap can neither grow nor be forgotten. See wave-unit2/report.md.
import { act, renderHook } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useIsMobile } from "@/hooks/use-mobile";
import i18n from "@/lib/i18n";
import { fmtDate, fmtMoney, orgName, pickName, usePrefs } from "@/lib/prefs";
import { cn } from "@/lib/utils";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

// Product gaps found by wave-2 (FE/i18n team owns the fix; tester does not
// edit product code): Arabic is missing three grades keys that grades.tsx
// renders, so Arabic users see the raw dotted key; English is missing two
// attendance keys, so English users fall back to Arabic there.
const KNOWN_MISSING_IN_AR: string[] = [];
const KNOWN_MISSING_IN_EN: string[] = [];

type Leaf = string | string[];

function flatten(node: unknown, prefix = "", out = new Map<string, Leaf>()): Map<string, Leaf> {
  if (Array.isArray(node)) {
    out.set(prefix, node as string[]);
    return out;
  }
  if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      flatten(value, prefix ? `${prefix}.${key}` : key, out);
    }
    return out;
  }
  out.set(prefix, String(node));
  return out;
}

function placeholders(value: Leaf): string[] {
  const text = Array.isArray(value) ? value.join(" ") : value;
  return [...text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1] as string).sort();
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "test" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

// Wrap language switches in act(...): i18next emits `languageChanged` even
// when unchanged, and still-mounted subscribers re-render on it outside
// act(...) otherwise (React warning). Same pattern as components.test.tsx.
const setLanguage = async (lng: "ar" | "en") => {
  await act(async () => {
    await i18n.changeLanguage(lng);
  });
};

beforeEach(async () => {
  localStorage.clear();
  await setLanguage("ar");
  usePrefs.setState({ lang: "ar", theme: "light" });
  document.documentElement.lang = "ar";
  document.documentElement.dir = "rtl";
  document.documentElement.classList.remove("dark");
});

afterEach(async () => {
  await setLanguage("ar");
});

describe("i18n contract (ar is the default and the fallback)", () => {
  const arKeys = flatten(ar);
  const enKeys = flatten(en);

  it("has the same keys in Arabic and English, apart from the pinned gaps", () => {
    const missingInAr = [...enKeys.keys()].filter((k) => !arKeys.has(k)).sort();
    const missingInEn = [...arKeys.keys()].filter((k) => !enKeys.has(k)).sort();
    expect(missingInAr).toEqual([...KNOWN_MISSING_IN_AR].sort());
    expect(missingInEn).toEqual([...KNOWN_MISSING_IN_EN].sort());
    // Sanity: this is a real catalogue, not a stub.
    expect(arKeys.size).toBeGreaterThan(1500);
    expect(enKeys.size).toBeGreaterThan(1500);
  });

  it("keeps interpolation placeholders identical across languages", () => {
    const mismatched = [...arKeys.keys()].filter(
      (k) =>
        enKeys.has(k) &&
        placeholders(arKeys.get(k) as Leaf).join() !== placeholders(enKeys.get(k) as Leaf).join(),
    );
    expect(mismatched).toEqual([]);
  });

  it("has no empty or whitespace-only label in either language", () => {
    for (const [lang, keys] of [
      ["ar", arKeys],
      ["en", enKeys],
    ] as const) {
      const empty = [...keys.entries()].filter(([, v]) =>
        Array.isArray(v) ? v.length === 0 || v.some((s) => !s.trim()) : !v.trim(),
      );
      expect(empty, lang).toEqual([]);
    }
  });

  it("weekday arrays are complete 7-day lists in both languages", () => {
    for (const key of ["org.weekdays", "timetable.days"]) {
      expect(arKeys.get(key)).toHaveLength(7);
      expect(enKeys.get(key)).toHaveLength(7);
    }
  });

  it('every static t("…") key in src exists in Arabic, apart from the pinned gaps', () => {
    const used = new Set<string>();
    for (const file of sourceFiles(join(process.cwd(), "src"))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) {
        used.add(match[1] as string);
      }
      // Ternary keys: t(cond ? "a.b" : "c.d") — dotted keys only, and no
      // template literal in between, so dynamic t(`x.${y ? "A" : "B"}`)
      // fragments are not mistaken for whole keys.
      for (const match of text.matchAll(
        /\bt\([^)`]*?\?\s*"([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)"\s*:\s*"([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)"/g,
      )) {
        used.add(match[1] as string);
        used.add(match[2] as string);
      }
    }
    expect(used.size).toBeGreaterThan(900);
    const missing = [...used].filter((k) => !arKeys.has(k)).sort();
    expect(missing).toEqual([...KNOWN_MISSING_IN_AR].sort());
  });

  it("resolves a known key in both languages through the real i18n instance", async () => {
    expect(i18n.t("common.appName")).toBe(ar.common.appName);
    await setLanguage("en");
    expect(i18n.t("common.appName")).toBe(en.common.appName);
  });
});

describe("preferences store", () => {
  it("setLang persists, flips dir/lang on <html> and switches i18n", async () => {
    act(() => usePrefs.getState().setLang("en"));
    expect(usePrefs.getState().lang).toBe("en");
    expect(localStorage.getItem("madrasti.lang")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    await act(async () => undefined);
    expect(i18n.language).toBe("en");

    act(() => usePrefs.getState().setLang("ar"));
    expect(document.documentElement.dir).toBe("rtl");
    expect(localStorage.getItem("madrasti.lang")).toBe("ar");
  });

  it("setTheme persists and toggles the dark class without touching language", () => {
    act(() => usePrefs.getState().setTheme("dark"));
    expect(usePrefs.getState().theme).toBe("dark");
    expect(localStorage.getItem("madrasti.theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.dir).toBe("rtl");
    act(() => usePrefs.getState().setTheme("light"));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("hydrate restores saved choices and ignores unknown saved values", () => {
    localStorage.setItem("madrasti.lang", "en");
    localStorage.setItem("madrasti.theme", "dark");
    act(() => usePrefs.getState().hydrate());
    expect(usePrefs.getState()).toMatchObject({ lang: "en", theme: "dark" });

    localStorage.setItem("madrasti.lang", "fr");
    localStorage.setItem("madrasti.theme", "sepia");
    act(() => usePrefs.getState().hydrate());
    // Unknown language falls back to Arabic; unknown theme falls back to the
    // OS preference (setup.ts matchMedia reports no dark preference).
    expect(usePrefs.getState()).toMatchObject({ lang: "ar", theme: "light" });
  });
});

describe("name/date/money formatting helpers", () => {
  it("pickName and orgName choose by language with Arabic fallback", () => {
    expect(pickName({ name_ar: "الخرطوم", name_en: "Khartoum" }, "ar")).toBe("الخرطوم");
    expect(pickName({ name_ar: "الخرطوم", name_en: "Khartoum" }, "en")).toBe("Khartoum");
    expect(orgName({ name: "مدرسة النور", name_en: "Al-Noor" }, "en")).toBe("Al-Noor");
    expect(orgName({ name: "مدرسة النور", name_en: null }, "en")).toBe("مدرسة النور");
    expect(orgName({ name: "مدرسة النور" }, "ar")).toBe("مدرسة النور");
  });

  it("fmtDate renders an em dash for missing/invalid values and a real date otherwise", () => {
    expect(fmtDate(null, "ar")).toBe("—");
    expect(fmtDate(undefined, "en")).toBe("—");
    expect(fmtDate("not-a-date", "ar")).toBe("—");
    const rendered = fmtDate("2026-12-24T10:30:00Z", "en");
    expect(rendered).toContain("2026");
    expect(fmtDate("2026-12-24T10:30:00Z", "en", true)).toContain("2026");
  });

  it("fmtMoney formats a known currency and degrades gracefully for a bogus one", () => {
    expect(fmtMoney(1500, "SDG", "en")).toContain("1,500");
    expect(fmtMoney(42, "NOT-A-CURRENCY", "en")).toBe("42 NOT-A-CURRENCY");
  });

  it("cn merges classes with later Tailwind utilities winning conflicts", () => {
    const hidden = false;
    expect(cn("px-2", hidden && "hidden", "px-4")).toBe("px-4");
    expect(cn("text-sm", undefined, null)).toBe("text-sm");
  });
});

describe("useIsMobile", () => {
  it("reports the viewport side of the 768px breakpoint", () => {
    const original = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
      const small = renderHook(() => useIsMobile());
      expect(small.result.current).toBe(true);
      small.unmount();

      Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
      const large = renderHook(() => useIsMobile());
      expect(large.result.current).toBe(false);
      large.unmount();
    } finally {
      Object.defineProperty(window, "innerWidth", { value: original, configurable: true });
    }
  });
});

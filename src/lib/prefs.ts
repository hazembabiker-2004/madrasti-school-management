import { create } from "zustand";

import i18n from "@/lib/i18n";
import { applyUxPreferences, loadUxPreferences } from "@/lib/ux/preferences";

export type Lang = "ar" | "en";
export type Theme = "light" | "dark";

type Prefs = {
  lang: Lang;
  theme: Theme;
  setLang: (lang: Lang) => void;
  setTheme: (theme: Theme) => void;
  hydrate: () => void;
};

// localStorage can throw (private mode, blocked storage, quota); a
// preference must never take the app down with it.
function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preference applies for this session only.
  }
}

function apply(lang: Lang, theme: Theme) {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = lang === "ar" ? "rtl" : "ltr";
  root.classList.toggle("dark", theme === "dark");
  void i18n.changeLanguage(lang);
}

/** Language and appearance. The server always renders Arabic/light; the saved choice applies after load. */
export const usePrefs = create<Prefs>((set, get) => ({
  lang: "ar",
  theme: "light",
  setLang: (lang) => {
    storageSet("madrasti.lang", lang);
    apply(lang, get().theme);
    set({ lang });
  },
  setTheme: (theme) => {
    storageSet("madrasti.theme", theme);
    apply(get().lang, theme);
    set({ theme });
  },
  hydrate: () => {
    const lang: Lang = storageGet("madrasti.lang") === "en" ? "en" : "ar";
    const saved = storageGet("madrasti.theme");
    const theme: Theme =
      saved === "dark" || saved === "light"
        ? saved
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    apply(lang, theme);
    // Reading comfort (font size / simple mode / sun contrast) applies
    // at boot with language and theme; the pre-paint script in
    // __root.tsx already set the same attributes, this re-applies the
    // validated values (and the inline sun palette) identically.
    applyUxPreferences(loadUxPreferences());
    set({ lang, theme });
  },
}));

export function pickName(row: { name_ar: string; name_en: string }, lang: Lang): string {
  return lang === "ar" ? row.name_ar : row.name_en;
}

export function orgName(row: { name: string; name_en?: string | null }, lang: Lang): string {
  return lang === "en" && row.name_en ? row.name_en : row.name;
}

export function fmtDate(value: string | null | undefined, lang: Lang, withTime = false): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" as const } : {}),
  }).format(d);
}

export function fmtMoney(amount: number, currency: string, lang: Lang): string {
  try {
    return new Intl.NumberFormat(lang === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
      style: "currency",
      currency,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** Locale-aware percent (value is 0..100, not a fraction), bidi-safe. */
export function fmtPercent(value: number, lang: Lang, fractionDigits = 2): string {
  return new Intl.NumberFormat(lang === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
    style: "percent",
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  }).format(value / 100);
}

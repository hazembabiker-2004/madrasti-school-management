/**
 * UX accessibility preferences (audit items 1, 3, 4): in-app font size,
 * an optional simplified mode, and a high-contrast "sun" mode for glare.
 *
 * This module is deliberately isolated: it touches no existing file and
 * owns no React state. Integration (a later, separate change) is:
 *
 * 1. On boot, after `usePrefs.hydrate()` in `src/lib/prefs.ts`:
 *      applyUxPreferences(loadUxPreferences());
 *    The server always renders the defaults below, so there is no
 *    hydration mismatch; the saved choice applies right after load,
 *    exactly like language/theme already do.
 * 2. In the settings UI, on every change:
 *      const next = updateUxPreferences(current, { fontSize: "large" });
 *      applyUxPreferences(next.preferences);
 *    (`updateUxPreferences` already persists; `persisted` says whether
 *    storage accepted it, so the UI can be honest if it did not.)
 * 3. Optionally move the visual rules into `src/styles.css` and keep
 *    only the attributes from `applyUxPreferences`. The contract the
 *    stylesheet would implement is `UX_CSS_CONTRACT` below; until then
 *    `applyUxPreferences` sets the same variables inline on <html>, so
 *    font size and sun contrast work with no stylesheet change at all.
 *    Simplified mode additionally needs markup cooperation: mark
 *    secondary controls `data-ux-secondary` and primary navigation
 *    `data-ux-primary-nav`; the contract hides the former and enlarges
 *    touch targets via `--ux-touch-min`.
 *
 * Safety: storage may throw (private mode, quota, blocked cookies) or
 * hold anything (older version, hand-edited, another app). Loading
 * therefore validates field by field and falls back to the safe
 * defaults; a preference must never take the app down with it. Nothing
 * identifying is stored — three display choices only.
 */

export type UxFontSize = "normal" | "large" | "xlarge";

export type UxPreferences = {
  /** normal = 100%, large = 115%, xlarge = 130% root font size. */
  fontSize: UxFontSize;
  /** Fewer, bigger, plainer controls; raises the font floor to large. */
  simpleMode: boolean;
  /** High-contrast light palette that survives direct sunlight. */
  sunContrast: boolean;
};

export const DEFAULT_UX_PREFERENCES: Readonly<UxPreferences> = Object.freeze({
  fontSize: "normal",
  simpleMode: false,
  sunContrast: false,
});

export const UX_PREFERENCES_STORAGE_KEY = "madrasti.ux.v1";

/** Root font-size percentage per step (rem-based layout scales with it). */
export const UX_FONT_SCALE_PERCENT: Readonly<Record<UxFontSize, number>> = Object.freeze({
  normal: 100,
  large: 115,
  xlarge: 130,
});

/**
 * The stylesheet contract, for the integration change that moves these
 * rules into `src/styles.css`. `applyUxPreferences` already produces
 * the attributes and variables named here, and sets the sun palette and
 * root font size inline, so the CSS below is an equivalent, tidier home
 * for the same rules — not a prerequisite. Sun palette pairs are
 * near-black ink on white / pale paper (well above 7:1) with a darker
 * primary and field boundary, because the paper background and the
 * secondary text of the default theme sit near the 4.5:1 floor and
 * collapse under Sudanese sun glare (audit item 3).
 */
export const UX_CSS_CONTRACT = `
html[data-ux-font-size="large"] { font-size: 115%; }
html[data-ux-font-size="xlarge"] { font-size: 130%; }
html[data-ux-simple="true"] { --ux-touch-min: 3.25rem; }
html[data-ux-simple="true"] [data-ux-secondary] { display: none !important; }
html[data-ux-contrast="sun"] {
  color-scheme: light;
  --background: oklch(1 0 0);
  --foreground: oklch(0.13 0.01 160);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.13 0.01 160);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.13 0.01 160);
  --primary: oklch(0.32 0.09 157.2);
  --primary-foreground: oklch(1 0 0);
  --secondary: oklch(0.94 0.01 84.6);
  --secondary-foreground: oklch(0.13 0.01 160);
  --muted: oklch(0.95 0.008 84.6);
  --muted-foreground: oklch(0.3 0.02 157.2);
  --accent: oklch(0.93 0.02 136.6);
  --accent-foreground: oklch(0.2 0.03 158.3);
  --border: oklch(0.55 0.02 83.6);
  --input: oklch(0.35 0.02 87.9);
  --ring: oklch(0.32 0.09 157.2);
}
`.trim();

/** Minimal storage surface, injectable for tests and non-browser hosts. */
export type UxPreferenceStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function defaultStorage(): UxPreferenceStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isFontSize(value: unknown): value is UxFontSize {
  return value === "normal" || value === "large" || value === "xlarge";
}

/**
 * Validate anything (stored JSON, a partial update, a future version's
 * shape) into complete preferences. Unknown or malformed fields fall
 * back to the safe default for that field only, so one bad field never
 * discards the user's other choices.
 */
export function normalizeUxPreferences(value: unknown): UxPreferences {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_UX_PREFERENCES };
  const raw = value as Record<string, unknown>;
  return {
    fontSize: isFontSize(raw["fontSize"]) ? raw["fontSize"] : DEFAULT_UX_PREFERENCES.fontSize,
    simpleMode:
      typeof raw["simpleMode"] === "boolean"
        ? raw["simpleMode"]
        : DEFAULT_UX_PREFERENCES.simpleMode,
    sunContrast:
      typeof raw["sunContrast"] === "boolean"
        ? raw["sunContrast"]
        : DEFAULT_UX_PREFERENCES.sunContrast,
  };
}

/** Load saved preferences; defaults when absent, corrupt, or unreadable. Never throws. */
export function loadUxPreferences(
  storage: UxPreferenceStorage | null = defaultStorage(),
): UxPreferences {
  if (!storage) return { ...DEFAULT_UX_PREFERENCES };
  try {
    const raw = storage.getItem(UX_PREFERENCES_STORAGE_KEY);
    if (raw === null) return { ...DEFAULT_UX_PREFERENCES };
    return normalizeUxPreferences(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_UX_PREFERENCES };
  }
}

/**
 * Persist preferences. Returns false when storage is unavailable or
 * rejects the write — the choice still applies for this session, and
 * the caller can say so instead of pretending it was saved.
 */
export function saveUxPreferences(
  preferences: UxPreferences,
  storage: UxPreferenceStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      UX_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ v: 1, ...normalizeUxPreferences(preferences) }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Merge a partial change over current preferences, validate, and persist. */
export function updateUxPreferences(
  current: UxPreferences,
  change: Partial<UxPreferences>,
  storage: UxPreferenceStorage | null = defaultStorage(),
): { preferences: UxPreferences; persisted: boolean } {
  const preferences = normalizeUxPreferences({ ...current, ...change });
  return { preferences, persisted: saveUxPreferences(preferences, storage) };
}

export type EffectiveUxPreferences = UxPreferences & {
  /** Font step actually rendered: simple mode never renders below large. */
  effectiveFontSize: UxFontSize;
  /** Root font-size percentage actually rendered. */
  fontScalePercent: number;
  /** Minimum touch target, as a CSS length for `--ux-touch-min`. */
  touchMin: string;
  /** Whether secondary controls should be hidden (simple mode). */
  hideSecondary: boolean;
};

/**
 * Resolve stored choices into what the UI should render. Simple mode is
 * a bundle (audit item 4): it raises the font floor to "large" and
 * widens touch targets without overwriting the stored font choice, so
 * leaving simple mode returns the user to exactly what they had.
 */
export function effectiveUxPreferences(preferences: UxPreferences): EffectiveUxPreferences {
  const prefs = normalizeUxPreferences(preferences);
  const effectiveFontSize: UxFontSize =
    prefs.simpleMode && prefs.fontSize === "normal" ? "large" : prefs.fontSize;
  return {
    ...prefs,
    effectiveFontSize,
    fontScalePercent: UX_FONT_SCALE_PERCENT[effectiveFontSize],
    touchMin: prefs.simpleMode ? "3.25rem" : "2.75rem",
    hideSecondary: prefs.simpleMode,
  };
}

/** Sun palette applied inline; mirrors the `UX_CSS_CONTRACT` block. */
const SUN_VARIABLES: Readonly<Record<string, string>> = Object.freeze({
  "--background": "oklch(1 0 0)",
  "--foreground": "oklch(0.13 0.01 160)",
  "--card": "oklch(1 0 0)",
  "--card-foreground": "oklch(0.13 0.01 160)",
  "--popover": "oklch(1 0 0)",
  "--popover-foreground": "oklch(0.13 0.01 160)",
  "--primary": "oklch(0.32 0.09 157.2)",
  "--primary-foreground": "oklch(1 0 0)",
  "--secondary": "oklch(0.94 0.01 84.6)",
  "--secondary-foreground": "oklch(0.13 0.01 160)",
  "--muted": "oklch(0.95 0.008 84.6)",
  "--muted-foreground": "oklch(0.3 0.02 157.2)",
  "--accent": "oklch(0.93 0.02 136.6)",
  "--accent-foreground": "oklch(0.2 0.03 158.3)",
  "--border": "oklch(0.55 0.02 83.6)",
  "--input": "oklch(0.35 0.02 87.9)",
  "--ring": "oklch(0.32 0.09 157.2)",
});

/**
 * Apply preferences to the document root: `data-ux-*` attributes for
 * stylesheet/markup hooks, `--ux-font-scale` / `--ux-touch-min`
 * variables for components, the root font size (rem layout scales),
 * and — in sun mode — the high-contrast palette inline, forcing a light
 * colour scheme so a phone left in dark mode stays readable outdoors.
 * Turning sun mode off removes every inline variable it set, restoring
 * the stylesheet theme (light or dark) untouched. Safe to call on the
 * server or before <html> exists: it simply does nothing there.
 */
export function applyUxPreferences(
  preferences: UxPreferences,
  root: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement,
): EffectiveUxPreferences {
  const effective = effectiveUxPreferences(preferences);
  if (!root) return effective;
  root.dataset["uxFontSize"] = effective.effectiveFontSize;
  root.dataset["uxSimple"] = effective.simpleMode ? "true" : "false";
  root.dataset["uxContrast"] = effective.sunContrast ? "sun" : "normal";
  root.style.setProperty("--ux-font-scale", String(effective.fontScalePercent / 100));
  root.style.setProperty("--ux-touch-min", effective.touchMin);
  root.style.fontSize = `${effective.fontScalePercent}%`;
  if (effective.sunContrast) {
    root.style.colorScheme = "light";
    for (const [name, value] of Object.entries(SUN_VARIABLES)) {
      root.style.setProperty(name, value);
    }
  } else {
    root.style.removeProperty("color-scheme");
    for (const name of Object.keys(SUN_VARIABLES)) root.style.removeProperty(name);
  }
  return effective;
}

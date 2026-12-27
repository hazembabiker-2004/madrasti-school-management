// Comfort preferences for the Expo app (wave-uiux audit items 1, 3, 4,
// 13): in-app font size, an optional simplified mode, a high-contrast
// "sun" palette, a manual light/dark choice, and quiet hours for the
// in-app notification center. Mirrors the web logic in src/lib/ux
// (preferences.ts) and src/lib/ux-notifications (settings.ts) without
// importing across platforms, which would break the Metro bundle.
//
// Pure rules only: storage and React live in comfort-provider.tsx. Nothing
// identifying is stored -- display choices and quiet-hour presets --
// so the value is safe in SecureStore on native and plain local
// storage on web, and it survives sign-out (a person who needs large
// text needs it on the login screen too). Wipe-all removes it
// (session.tsx), like the locale preference.
//
// Font scaling contract: `scaledFontSize` multiplies the design size
// by the in-app step ONLY. React Native then applies the operating
// system's own font scale on top (allowFontScaling stays on
// everywhere in the madrasti kit), so a phone already set to 130%
// system text and "large" in the app gets both. Layouts therefore
// use minHeight + wrapping text, never fixed heights that would clip
// the combined scale.

export type ComfortFontSize = "normal" | "large" | "xlarge";
export type ComfortThemeChoice = "system" | "light" | "dark";
export type ComfortPaletteName = "light" | "dark" | "sun";
/** Quiet-hour presets offered in settings; "off" disables quiet hours. */
export type QuietHoursChoice = "off" | "school" | "late";

export type ComfortPreferences = {
  /** normal = 100%, large = 115%, xlarge = 130% of the design size. */
  fontSize: ComfortFontSize;
  /** Fewer, bigger, plainer controls; raises the font floor to large. */
  simpleMode: boolean;
  /** High-contrast light palette that survives direct sunlight. */
  sunContrast: boolean;
  /** Manual appearance; "system" follows the device. Sun wins over it. */
  themeChoice: ComfortThemeChoice;
  /** school = 21:00-06:30, late = 22:00-07:00 (Africa/Khartoum). */
  quietHours: QuietHoursChoice;
};

export const DEFAULT_COMFORT_PREFERENCES: Readonly<ComfortPreferences> = Object.freeze({
  fontSize: "normal",
  simpleMode: false,
  sunContrast: false,
  themeChoice: "system",
  quietHours: "school",
});

export const COMFORT_STORAGE_KEY = "madrasti.comfort.v1";
export const HELP_STORAGE_KEY = "madrasti.help.v1";

/** In-app font multiplier per step (the OS scale applies on top). */
export const COMFORT_FONT_SCALE: Readonly<Record<ComfortFontSize, number>> = Object.freeze({
  normal: 1,
  large: 1.15,
  xlarge: 1.3,
});

/** Local quiet window per preset; start === end means disabled. */
export const QUIET_HOURS_WINDOWS: Readonly<
  Record<QuietHoursChoice, { start: string; end: string }>
> = Object.freeze({
  off: { start: "00:00", end: "00:00" },
  school: { start: "21:00", end: "06:30" },
  late: { start: "22:00", end: "07:00" },
});

function isFontSize(value: unknown): value is ComfortFontSize {
  return value === "normal" || value === "large" || value === "xlarge";
}

function isThemeChoice(value: unknown): value is ComfortThemeChoice {
  return value === "system" || value === "light" || value === "dark";
}

function isQuietHoursChoice(value: unknown): value is QuietHoursChoice {
  return value === "off" || value === "school" || value === "late";
}

/**
 * Validate anything (stored JSON, a partial update, a future
 * version's shape) into complete preferences. One bad field falls
 * back to its safe default; the person's other choices survive.
 */
export function normalizeComfortPreferences(value: unknown): ComfortPreferences {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_COMFORT_PREFERENCES };
  const raw = value as Record<string, unknown>;
  return {
    fontSize: isFontSize(raw["fontSize"]) ? raw["fontSize"] : DEFAULT_COMFORT_PREFERENCES.fontSize,
    simpleMode:
      typeof raw["simpleMode"] === "boolean"
        ? raw["simpleMode"]
        : DEFAULT_COMFORT_PREFERENCES.simpleMode,
    sunContrast:
      typeof raw["sunContrast"] === "boolean"
        ? raw["sunContrast"]
        : DEFAULT_COMFORT_PREFERENCES.sunContrast,
    themeChoice: isThemeChoice(raw["themeChoice"])
      ? raw["themeChoice"]
      : DEFAULT_COMFORT_PREFERENCES.themeChoice,
    quietHours: isQuietHoursChoice(raw["quietHours"])
      ? raw["quietHours"]
      : DEFAULT_COMFORT_PREFERENCES.quietHours,
  };
}

/** Parse a stored value; defaults when absent, corrupt, or foreign. */
export function parseComfortPreferences(raw: string | null | undefined): ComfortPreferences {
  if (!raw) return { ...DEFAULT_COMFORT_PREFERENCES };
  try {
    return normalizeComfortPreferences(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_COMFORT_PREFERENCES };
  }
}

export function serializeComfortPreferences(preferences: ComfortPreferences): string {
  return JSON.stringify({ v: 1, ...normalizeComfortPreferences(preferences) });
}

export type EffectiveComfort = ComfortPreferences & {
  /** Font step actually rendered: simple mode never renders below large. */
  effectiveFontSize: ComfortFontSize;
  /** Multiplier applied to design font sizes (OS scale adds on top). */
  fontScale: number;
  /** Minimum touch target height for buttons and chips. */
  touchMin: number;
  /** Whether secondary controls should be hidden (simple mode). */
  hideSecondary: boolean;
};

/**
 * Resolve stored choices into what the UI renders. Simple mode is a
 * bundle: it raises the font floor to "large" and widens touch
 * targets without overwriting the stored font choice, so leaving
 * simple mode returns the person to exactly what they had.
 */
export function effectiveComfort(preferences: ComfortPreferences): EffectiveComfort {
  const prefs = normalizeComfortPreferences(preferences);
  const effectiveFontSize: ComfortFontSize =
    prefs.simpleMode && prefs.fontSize === "normal" ? "large" : prefs.fontSize;
  return {
    ...prefs,
    effectiveFontSize,
    fontScale: COMFORT_FONT_SCALE[effectiveFontSize],
    touchMin: prefs.simpleMode ? 56 : 48,
    hideSecondary: prefs.simpleMode,
  };
}

/**
 * Design size scaled by the in-app step, rounded to a whole point so
 * line heights stay predictable. The OS font scale is NOT folded in
 * here: React Native applies it at render, which is exactly how the
 * person's system setting keeps being respected.
 */
export function scaledFontSize(base: number, effective: EffectiveComfort): number {
  return Math.round(base * effective.fontScale);
}

/** Line height keeping the kit's ~1.6 ratio at any in-app step. */
export function scaledLineHeight(base: number, effective: EffectiveComfort): number {
  return Math.round(scaledFontSize(base, effective) * 1.6);
}

/**
 * Which palette renders: sun contrast always wins (a phone left in
 * dark mode must stay readable outdoors), then the manual choice,
 * then the device scheme.
 */
export function resolvePaletteName(
  preferences: ComfortPreferences,
  systemScheme: "light" | "dark" | null | undefined,
): ComfortPaletteName {
  const prefs = normalizeComfortPreferences(preferences);
  if (prefs.sunContrast) return "sun";
  if (prefs.themeChoice !== "system") return prefs.themeChoice;
  return systemScheme === "dark" ? "dark" : "light";
}

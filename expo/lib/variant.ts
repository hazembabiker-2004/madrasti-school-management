/**
 * Build variant, read in exactly one place.
 *
 * The Android release is built twice from this one codebase:
 * "lite" (Android 8.0+, both ARM architectures, lighter motion for
 * weaker phones) and "modern" (Android 11+, arm64-v8a, full
 * experience). The EAS lite/modern profiles and the equivalent local
 * Gradle builds inject EXPO_PUBLIC_MADRASTI_VARIANT at build time;
 * nothing else in the app reads the raw variable.
 *
 * Lite only ever lightens presentation (decorative motion) — never
 * sign-in, session storage, permissions, or any school data path.
 * There is deliberately no image/list/cache ceiling here: the app
 * has no image component or virtualised long list for such a
 * ceiling to govern, so claiming one would be a dead promise.
 */
export type MadrastiVariant = "lite" | "modern";

/** Parse the raw env value; anything but lite/modern is not a variant. */
export function parseVariant(raw: string | undefined): MadrastiVariant | null {
  return raw === "lite" || raw === "modern" ? raw : null;
}

/**
 * Resolve the variant, failing loudly where a silent default could
 * ship the wrong identity: an Android release build (not __DEV__)
 * without a valid flag throws instead of silently presenting as
 * "modern" (its minSdk/architectures may be the lite ones).
 * Development, web and iOS keep the full "modern" presentation.
 */
export function resolveVariant(
  raw: string | undefined,
  runtime: { isDev: boolean; platform: string },
): MadrastiVariant {
  const parsed = parseVariant(raw);
  if (parsed) return parsed;
  if (!runtime.isDev && runtime.platform === "android") {
    throw new Error(
      "EXPO_PUBLIC_MADRASTI_VARIANT must be lite or modern in an Android release build; " +
        `got ${raw === undefined ? "no value" : JSON.stringify(raw)}. Refusing to guess the variant.`,
    );
  }
  return "modern";
}

/**
 * The variant this build was made as (see resolveVariant for the
 * release gate). Platform comes from EXPO_OS, which Metro defines
 * per bundle ("android" | "ios" | "web"); importing react-native
 * here instead would also break the bun unit tests that mock it.
 */
export const VARIANT: MadrastiVariant = resolveVariant(process.env.EXPO_PUBLIC_MADRASTI_VARIANT, {
  isDev: typeof __DEV__ !== "undefined" && __DEV__,
  platform: process.env.EXPO_OS ?? "",
});

export const isLite: boolean = VARIANT === "lite";

export interface PerformanceProfile {
  /** Multiplier on decorative animation durations (1 = full motion). */
  animationDurationScale: number;
}

export const PERFORMANCE_PROFILES: Record<MadrastiVariant, PerformanceProfile> = {
  lite: { animationDurationScale: 0.5 },
  modern: { animationDurationScale: 1 },
};

/** Performance profile for this build's variant; consumed by lib/motion.ts. */
export const performanceProfile: PerformanceProfile = PERFORMANCE_PROFILES[VARIANT];

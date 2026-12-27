// Opening mosaic, mosaic loading/sync progress and first-run welcome
// rules (wave UI/UX 2026-12-27): the name shown before/after sign-in,
// when the opening lifts, honest sync counts, and the once-only
// welcome pages. Component wiring is pinned by source checks in the
// same style as logic.test.ts architecture tests.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { t } from "./i18n";
import {
  filledTiles,
  isLastOnboardingPage,
  nextOnboardingIndex,
  ONBOARDING_PAGES,
  ONBOARDING_SEEN_KEY,
  openingName,
  parseOnboardingSeen,
  previousOnboardingIndex,
  shouldShowOpening,
  syncProgress,
} from "./opening";

const source = (path: string) => readFileSync(join(import.meta.dir, "../..", path), "utf8");

describe("opening mosaic name", () => {
  test("before sign-in it is always the app name, never a school", () => {
    expect(openingName({ signedIn: false, cachedOrgName: "مدرسة النور", appName: "مدرستي" })).toBe(
      "مدرستي",
    );
    expect(openingName({ signedIn: false, cachedOrgName: null, appName: "Madrasti" })).toBe(
      "Madrasti",
    );
  });

  test("after sign-in it is the cached school name, app name until cached", () => {
    expect(openingName({ signedIn: true, cachedOrgName: "مدرسة النور", appName: "مدرستي" })).toBe(
      "مدرسة النور",
    );
    expect(openingName({ signedIn: true, cachedOrgName: null, appName: "مدرستي" })).toBe("مدرستي");
    expect(openingName({ signedIn: true, cachedOrgName: "   ", appName: "مدرستي" })).toBe("مدرستي");
  });
});

describe("opening mosaic lifetime", () => {
  test("covers restore, lifts the moment the app is ready", () => {
    expect(
      shouldShowOpening({
        ready: false,
        signedIn: false,
        contextReady: false,
        contextError: false,
      }),
    ).toBe(true);
    expect(
      shouldShowOpening({ ready: true, signedIn: false, contextReady: false, contextError: false }),
    ).toBe(false);
  });

  test("covers the context load after sign-in, lifts on context or error", () => {
    expect(
      shouldShowOpening({ ready: true, signedIn: true, contextReady: false, contextError: false }),
    ).toBe(true);
    expect(
      shouldShowOpening({ ready: true, signedIn: true, contextReady: true, contextError: false }),
    ).toBe(false);
    expect(
      shouldShowOpening({ ready: true, signedIn: true, contextReady: false, contextError: true }),
    ).toBe(false);
  });
});

describe("honest sync progress", () => {
  test("done/total come from real queue counts", () => {
    expect(syncProgress(5, 5)).toEqual({ done: 0, total: 5, ratio: 0 });
    expect(syncProgress(5, 2)).toEqual({ done: 3, total: 5, ratio: 0.6 });
    expect(syncProgress(5, 0)).toEqual({ done: 5, total: 5, ratio: 1 });
  });

  test("unknown totals stay indeterminate instead of inventing a percent", () => {
    expect(syncProgress(0, 0)).toBeNull();
    expect(syncProgress(-3, 1)).toBeNull();
    expect(syncProgress(Number.NaN, 1)).toBeNull();
  });

  test("pending above the peak clamps, never negative done", () => {
    expect(syncProgress(3, 7)).toEqual({ done: 0, total: 3, ratio: 0 });
  });

  test("mosaic tiles fill proportionally and clamp", () => {
    expect(filledTiles(0)).toBe(0);
    expect(filledTiles(0.5)).toBe(6);
    expect(filledTiles(1)).toBe(12);
    expect(filledTiles(2)).toBe(12);
    expect(filledTiles(-1)).toBe(0);
  });
});

describe("first-run welcome pages", () => {
  test("four register sections, each fully written in both locales", () => {
    expect(ONBOARDING_PAGES).toHaveLength(4);
    for (const page of ONBOARDING_PAGES) {
      expect(t("ar", page.titleKey).length).toBeGreaterThan(3);
      expect(t("ar", page.bodyKey).length).toBeGreaterThan(30);
      expect(t("en", page.titleKey).length).toBeGreaterThan(3);
      expect(t("en", page.bodyKey).length).toBeGreaterThan(30);
    }
  });

  test("navigation clamps at both ends", () => {
    expect(nextOnboardingIndex(0)).toBe(1);
    expect(nextOnboardingIndex(3)).toBe(3);
    expect(previousOnboardingIndex(0)).toBe(0);
    expect(previousOnboardingIndex(2)).toBe(1);
    expect(isLastOnboardingPage(3)).toBe(true);
    expect(isLastOnboardingPage(2)).toBe(false);
  });

  test("seen-flag parses strictly", () => {
    expect(parseOnboardingSeen("1")).toBe(true);
    expect(parseOnboardingSeen(null)).toBe(false);
    expect(parseOnboardingSeen(undefined)).toBe(false);
    expect(parseOnboardingSeen("yes")).toBe(false);
    expect(ONBOARDING_SEEN_KEY).toBe("madrasti.onboarding.seen.v1");
  });
});

describe("wiring: opening, loading, sync, welcome", () => {
  test("root layout shows the opening first, even before fonts land", () => {
    const layout = source("app/_layout.tsx");
    expect(layout).toContain('<OpeningMosaic locale="ar" name={t("ar", "appName")} />');
    expect(layout).toContain("shouldShowOpening({");
    expect(layout).toContain("openingName({");
    expect(layout).toContain("<FirstRunWelcome locale={locale} />");
    // Privacy cover stays above both overlays.
    expect(layout).toContain("zIndex: 50");
  });

  test("cached school name is identity-guarded and cleared on user change", () => {
    const api = source("lib/madrasti/api.ts");
    expect(api).toContain("export async function cachedOrganizationName");
    expect(api).toContain("ctx.user_id !== scope.userId");
    const session = source("lib/madrasti/session.tsx");
    expect(session).toContain("refreshCachedOrgName(data.session.user.id)");
    expect(session).toContain("setCachedOrgName(null)");
    // Wipe-all removes the welcome seen-flag with the other seen-flags.
    expect(session).toContain("ONBOARDING_SEEN_KEY,");
  });

  test("loading speaks mosaic, no spinner, busy buttons refuse re-taps", () => {
    const ui = source("components/madrasti/ui.tsx");
    expect(ui).toContain("<MosaicLoading");
    expect(ui).not.toContain("ActivityIndicator");
    expect(ui).toContain("actionAcceptsTap(effective)");
    expect(ui).toContain("disabled={blocked}");
  });

  test("sync banner shows counted mosaic progress and one retry at a time", () => {
    const banner = source("lib/madrasti/offline-banner.tsx");
    expect(banner).toContain("<MosaicProgress");
    expect(banner).toContain("syncProgress(syncPeak.current, offline.pending)");
    expect(banner).toContain("runRetry(retryOfflinePending)");
    expect(banner).toContain("runRetry(retryOfflineRested)");
  });

  test("welcome is skippable, once-only, and دفتر-led", () => {
    const onboarding = source("components/madrasti/onboarding.tsx");
    expect(onboarding).toContain("onboardingSkip");
    expect(onboarding).toContain("ONBOARDING_SEEN_KEY");
    expect(onboarding).toContain("parseOnboardingSeen(value)");
    expect(onboarding).toContain("<WavingDaftar");
    // Nothing renders until storage answers, so it never flashes back.
    expect(onboarding).toContain("if (seen !== false) return null;");
  });

  test("mosaic motion is native-driver transform/opacity with reduced-motion stillness", () => {
    const mosaic = source("components/madrasti/mosaic-welcome.tsx");
    expect(mosaic).toContain("export function OpeningMosaic");
    expect(mosaic).toContain("export function MosaicLoading");
    expect(mosaic).toContain("export function MosaicProgress");
    expect(mosaic).toContain("useNativeDriver: true");
    expect(mosaic).not.toContain("useNativeDriver: false");
    expect(mosaic).toContain("useReduceMotion()");
  });
});

// Pure rules for the opening mosaic, the mosaic loading language and
// the first-run welcome pages. Kept free of React Native so every rule
// is unit-testable and the components stay thin renderers.

import type { MessageKey } from "./i18n";

/**
 * Non-sensitive first-run flag, stored plainly in AsyncStorage like
 * `madrasti.entrance.seen` (lib/motion.ts): it says only "the welcome
 * pages were shown on this device", never who saw them or which school
 * they belong to, so it needs no encryption and survives sign-out.
 * Wipe-all removes it with the other seen-flags (session.tsx).
 */
export const ONBOARDING_SEEN_KEY = "madrasti.onboarding.seen.v1";
export const ONBOARDING_SEEN_VALUE = "1";

export function parseOnboardingSeen(value: string | null | undefined): boolean {
  return value === ONBOARDING_SEEN_VALUE;
}

/**
 * Which name the opening mosaic assembles. Before sign-in it is always
 * the app name — a previous user's school must never leak on a shared
 * device. After sign-in it is the organization name read from the
 * local (encrypted) context cache, falling back to the app name while
 * that cache has nothing for this user yet.
 */
export function openingName(args: {
  signedIn: boolean;
  cachedOrgName: string | null | undefined;
  appName: string;
}): string {
  if (!args.signedIn) return args.appName;
  const org = args.cachedOrgName?.trim();
  return org ? org : args.appName;
}

/**
 * The opening mosaic is the first thing on screen and leaves the
 * moment the app is usable: it covers font/session restore, and the
 * brief context load right after sign-in (when the cached school name
 * assembles), then disappears immediately — it never adds a minimum
 * display time of its own. A context error ends it too, so the error
 * state is reachable instead of a greeting that never lifts.
 */
export function shouldShowOpening(args: {
  ready: boolean;
  signedIn: boolean;
  contextReady: boolean;
  contextError: boolean;
}): boolean {
  if (!args.ready) return true;
  return args.signedIn && !args.contextReady && !args.contextError;
}

export type SyncProgress = { done: number; total: number; ratio: number };

/**
 * Honest sync progress from the queue counts alone: `peak` is the
 * largest pending count seen since this sync began, so done/total is
 * operations actually sent out of operations actually waiting. When
 * no total is known (syncing with an empty-looking queue) it returns
 * null and the UI shows an indeterminate mosaic instead of inventing
 * a percentage.
 */
export function syncProgress(peak: number, pending: number): SyncProgress | null {
  if (!Number.isFinite(peak) || !Number.isFinite(pending) || peak <= 0) return null;
  const total = Math.floor(peak);
  const remaining = Math.min(total, Math.max(0, Math.floor(pending)));
  const done = total - remaining;
  return { done, total, ratio: total === 0 ? 0 : done / total };
}

/** Filled mosaic tiles for a ratio, out of `tiles` ruled segments. */
export function filledTiles(ratio: number, tiles = 12): number {
  if (!Number.isFinite(ratio) || tiles <= 0) return 0;
  return Math.min(tiles, Math.max(0, Math.round(ratio * tiles)));
}

export type OnboardingPage = {
  id: string;
  titleKey: MessageKey;
  bodyKey: MessageKey;
};

/**
 * First-run welcome, told as sections of the school register دفتر
 * carries — original to Madrasti, no borrowed mascot routine: the
 * register itself, the school morning, working without internet, and
 * the invitation-only account.
 */
export const ONBOARDING_PAGES: readonly OnboardingPage[] = [
  { id: "daftar", titleKey: "obDaftarTitle", bodyKey: "obDaftarBody" },
  { id: "morning", titleKey: "obMorningTitle", bodyKey: "obMorningBody" },
  { id: "offline", titleKey: "obOfflineTitle", bodyKey: "obOfflineBody" },
  { id: "account", titleKey: "obAccountTitle", bodyKey: "obAccountBody" },
];

export function isLastOnboardingPage(index: number): boolean {
  return index >= ONBOARDING_PAGES.length - 1;
}

export function nextOnboardingIndex(index: number): number {
  return Math.min(ONBOARDING_PAGES.length - 1, Math.max(0, index) + 1);
}

export function previousOnboardingIndex(index: number): number {
  return Math.max(0, Math.min(ONBOARDING_PAGES.length - 1, index) - 1);
}

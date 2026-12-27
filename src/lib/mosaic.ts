import { QueryClientContext } from "@tanstack/react-query";
import { useCallback, useContext, useRef, useState, useSyncExternalStore } from "react";

import { getOfflineUserId } from "@/lib/offline";
import { pickCurrentOrg } from "@/lib/org";
import { orgName, usePrefs } from "@/lib/prefs";
import type { Ctx } from "@/lib/session";

/** Split a name into user-perceived characters, capped for weak phones. */
export function mosaicTiles(name: string, cap = 32): string[] {
  const trimmed = name.trim();
  if (!trimmed) return [];
  let parts: string[];
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    parts = Array.from(
      new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed),
      (s) => s.segment,
    );
  } else {
    parts = Array.from(trimmed);
  }
  if (parts.length <= cap) return parts;
  return [...parts.slice(0, cap - 1), "…"];
}

/**
 * The current organization's display name if the session context is
 * already known (online or from the offline cache), else null. Reads the
 * query cache only — never triggers a fetch — so every loading surface
 * can greet by name without adding a request, and before sign-in (when
 * no organization may be shown) it honestly returns null.
 */
export function useKnownOrgName(): string | null {
  const queryClient = useContext(QueryClientContext);
  const lang = usePrefs((s) => s.lang);
  const read = (): string | null => {
    const ctx = queryClient?.getQueryData<Ctx>(["ctx"]);
    // Never greet with a previous session's organization: the cached
    // context must belong to the currently observed auth identity.
    if (!ctx || ctx.memberships.length === 0 || ctx.user_id !== getOfflineUserId()) return null;
    const storedId =
      typeof localStorage === "undefined" ? null : localStorage.getItem("madrasti.org");
    const membership = pickCurrentOrg(ctx.memberships, storedId);
    return membership ? orgName(membership, lang) : null;
  };
  return useSyncExternalStore(
    (notify) => queryClient?.getQueryCache().subscribe(notify) ?? (() => undefined),
    read,
    () => null,
  );
}

/* ------------------------------------------------------------------ */
/* Opening splash timing: short, offline, gone the moment the app is  */
/* ready. The mosaic needs ~0.7s to assemble; reduced motion means    */
/* no artificial hold at all, and a hard cap means a slow boot can    */
/* never trap the person behind the greeting.                         */
/* ------------------------------------------------------------------ */

export const SPLASH_MIN_MS = 700;
export const SPLASH_MAX_MS = 1600;

export function splashHoldMs(reducedMotion: boolean): number {
  return reducedMotion ? 0 : SPLASH_MIN_MS;
}

export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* First-run welcome: shown once on this device, then never again.    */
/* Storage failures (private mode, blocked storage) degrade to        */
/* "already seen" so the flow can never loop or block sign-in.        */
/* ------------------------------------------------------------------ */

export const WELCOME_SEEN_KEY = "madrasti.welcome.v1";

export function hasSeenWelcome(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem(WELCOME_SEEN_KEY) !== null;
  } catch {
    return true;
  }
}

export function markWelcomeSeen(): void {
  try {
    localStorage.setItem(WELCOME_SEEN_KEY, "done");
  } catch {
    // Session-only dismissal; the caller also hides it in state.
  }
}

/* ------------------------------------------------------------------ */
/* Honest sync progress. The queue only reports what remains, so a    */
/* percentage is only truthful against the peak observed in this      */
/* sync session: done = peak - remaining. No peak, no percentage —    */
/* the caller shows an indeterminate mosaic instead of inventing one. */
/* ------------------------------------------------------------------ */

export type SyncProgress = { done: number; total: number; percent: number };

export function syncProgress(peak: number, remaining: number): SyncProgress | null {
  if (!Number.isFinite(peak) || !Number.isFinite(remaining) || peak <= 0) return null;
  const clampedRemaining = Math.min(Math.max(remaining, 0), peak);
  const done = peak - clampedRemaining;
  return { done, total: peak, percent: Math.round((done / peak) * 100) };
}

/**
 * Duplicate-request guard for buttons that fire work: while the
 * action runs, further calls are ignored (double tap, Enter repeat,
 * impatient retry). The caller still disables its button from
 * `pending`; the ref closes the gap before React re-renders.
 */
export function useGuardedAction<Args extends unknown[]>(
  action: (...args: Args) => Promise<void> | void,
): { run: (...args: Args) => void; pending: boolean } {
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const run = useCallback(
    (...args: Args) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setPending(true);
      void (async () => {
        try {
          await action(...args);
        } finally {
          inFlight.current = false;
          setPending(false);
        }
      })();
    },
    [action],
  );
  return { run, pending };
}

/* ------------------------------------------------------------------ */
/* Opening splash: first entry of the session only, never on public   */
/* pages, instantly skippable. Public pages must open straight onto   */
/* their content — no loading gate in front of a page that needs no   */
/* connection at all.                                                 */
/* ------------------------------------------------------------------ */

export const SPLASH_SESSION_KEY = "madrasti.splash.v1";

/** Pages that open with the greeting; everything else opens directly. */
export function isSplashEntryPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/login";
}

export function hasSeenSplashThisSession(): boolean {
  try {
    if (typeof sessionStorage === "undefined") return true;
    return sessionStorage.getItem(SPLASH_SESSION_KEY) !== null;
  } catch {
    return true;
  }
}

export function markSplashSeenThisSession(): void {
  try {
    sessionStorage.setItem(SPLASH_SESSION_KEY, "done");
  } catch {
    // Session-only dismissal; the caller also hides it in state.
  }
}

/**
 * The welcome pages stay testable on a real device: `?welcome=1`
 * replays them even after they were seen, so anyone can check the
 * four pages actually appear. Harmless — it only replays a greeting.
 */
export function isWelcomeForced(search: string): boolean {
  try {
    return new URLSearchParams(search).get("welcome") === "1";
  } catch {
    return false;
  }
}

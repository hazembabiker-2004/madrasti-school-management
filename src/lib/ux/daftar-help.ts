/**
 * «دفتر يشرح» contextual-help logic (UX wave 2026-12-27): which
 * screen a pathname is, what the user has already seen, and how many
 * times a screen's error state has stumbled. Content itself lives in
 * locales (ux.help.*) per screen and per role; this module only
 * decides when the unasked banner may appear: first visit to a
 * screen, or after its error repeated. Closing marks it done for
 * that screen forever — help must never nag.
 */

export type DaftarHelpRole =
  "admin" | "teacher" | "finance" | "staff" | "family" | "student" | "guardian";

export const DAFTAR_HELP_STORAGE_KEY = "madrasti.ux.help.v1";
export const DAFTAR_ERROR_EVENT = "madrasti:daftar-error";
export const DAFTAR_HELP_CHANGE_EVENT = "madrasti:daftar-help-change";
/** Error mounts closer than this count as one stumble, not a repeat. */
const ERROR_DEDUPE_MS = 2_000;
export const DAFTAR_REPEATED_ERROR_THRESHOLD = 2;

const SCREEN_BY_PATH: readonly (readonly [string, string])[] = [
  ["/dashboard", "dashboard"],
  ["/org/attendance", "attendance"],
  ["/org/timetable", "timetable"],
  ["/org/grades", "grades"],
  ["/org/fees", "fees"],
  ["/org/students", "students"],
  ["/org/staff", "staff"],
  ["/org/enrollments", "enrollments"],
  ["/org/academics", "academics"],
  ["/org/reports", "reports"],
  ["/org/notifications", "notifications"],
  ["/org/users", "users"],
  ["/org/roles", "roles"],
  ["/org/branches", "branches"],
  ["/org/departments", "departments"],
  ["/org/registration", "registration"],
  ["/org/profile", "profile"],
  ["/org/subscription", "subscription"],
  ["/org/audit", "audit"],
  ["/org/branding", "branding"],
  ["/platform", "platform"],
  ["/org", "orgHome"],
];

/** Locale screen key for a pathname; unknown shell screens get generic help. */
export function daftarScreenKey(pathname: string): string {
  for (const [prefix, key] of SCREEN_BY_PATH) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return key;
  }
  return "generic";
}

type HelpState = {
  seen: string[];
  errorCounts: Record<string, number>;
  errorShown: string[];
  lastErrorAt: Record<string, number>;
};

const EMPTY_STATE: HelpState = { seen: [], errorCounts: {}, errorShown: [], lastErrorAt: {} };

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

/** Saved help state, validated field by field; anything odd falls back. */
export function loadDaftarHelpState(
  storage: Pick<Storage, "getItem"> | null = typeof window === "undefined"
    ? null
    : window.localStorage,
): HelpState {
  if (!storage) return { ...EMPTY_STATE };
  try {
    const raw = storage.getItem(DAFTAR_HELP_STORAGE_KEY);
    if (!raw) return { ...EMPTY_STATE };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { ...EMPTY_STATE };
    const record = parsed as Record<string, unknown>;
    return {
      seen: isStringArray(record["seen"]) ? record["seen"] : [],
      errorCounts: isNumberRecord(record["errorCounts"]) ? record["errorCounts"] : {},
      errorShown: isStringArray(record["errorShown"]) ? record["errorShown"] : [],
      lastErrorAt: isNumberRecord(record["lastErrorAt"]) ? record["lastErrorAt"] : {},
    };
  } catch {
    return { ...EMPTY_STATE };
  }
}

function saveDaftarHelpState(state: HelpState): void {
  try {
    window.localStorage.setItem(DAFTAR_HELP_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Help bookkeeping must never break the screen it explains.
  }
}

/**
 * Record one error-state mount for a screen. Returns the screen's
 * stumble count (mounts within the dedupe window count once, so a
 * page with two error panels is one stumble, not a repeat). Shell
 * screens only; public pages have no Daftar help to trigger.
 */
export function recordDaftarError(pathname: string, now: number = Date.now()): number {
  if (!/^\/(org|dashboard|platform)(\/|$)/.test(pathname)) return 0;
  const screen = daftarScreenKey(pathname);
  const state = loadDaftarHelpState();
  const last = state.lastErrorAt[screen] ?? 0;
  if (now - last < ERROR_DEDUPE_MS) return state.errorCounts[screen] ?? 0;
  const count = (state.errorCounts[screen] ?? 0) + 1;
  saveDaftarHelpState({
    ...state,
    errorCounts: { ...state.errorCounts, [screen]: count },
    lastErrorAt: { ...state.lastErrorAt, [screen]: now },
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(DAFTAR_ERROR_EVENT, { detail: { screen, count } }));
  }
  return count;
}

export type DaftarBannerKind = "first" | "error" | null;

export function daftarBannerFor(screen: string): DaftarBannerKind {
  const state = loadDaftarHelpState();
  if (
    (state.errorCounts[screen] ?? 0) >= DAFTAR_REPEATED_ERROR_THRESHOLD &&
    !state.errorShown.includes(screen)
  ) {
    return "error";
  }
  if (!state.seen.includes(screen)) return "first";
  return null;
}

export function markDaftarBannerDone(screen: string, kind: Exclude<DaftarBannerKind, null>): void {
  const state = loadDaftarHelpState();
  saveDaftarHelpState({
    ...state,
    seen: state.seen.includes(screen) ? state.seen : [...state.seen, screen],
    errorShown:
      kind === "error" && !state.errorShown.includes(screen)
        ? [...state.errorShown, screen]
        : state.errorShown,
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(DAFTAR_HELP_CHANGE_EVENT));
  }
}

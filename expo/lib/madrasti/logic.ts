// Pure domain logic for the Madrasti mobile app. No React, no network:
// every function here is unit-tested in logic.test.ts and mirrors the web
// contracts (attendance totals, published grade bands, invoice balances).

export type Locale = "ar" | "en";
export type AttendanceStatus = "present" | "absent" | "late" | "excused";

export const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = [
  "present",
  "absent",
  "late",
  "excused",
];

export type Mark = { studentId: string; status: AttendanceStatus | null; minutesLate: string };

/**
 * The letter written in the paper كشف beside each name — حاضر/غائب/متأخر/بعذر
 * — so a status is never carried by colour alone.
 */
export function markLetter(status: AttendanceStatus, locale: Locale): string {
  const letters: Record<Locale, Record<AttendanceStatus, string>> = {
    ar: { present: "ح", absent: "غ", late: "ت", excused: "ع" },
    en: { present: "P", absent: "A", late: "L", excused: "E" },
  };
  return letters[locale][status];
}

export type AttendanceTotals = {
  total: number;
  marked: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  /** Share of marked students who attended (present + late), 0..100. */
  percent: number | null;
};

export function attendanceTotals(marks: readonly Mark[]): AttendanceTotals {
  const count = (status: AttendanceStatus) => marks.filter((m) => m.status === status).length;
  const present = count("present");
  const absent = count("absent");
  const late = count("late");
  const excused = count("excused");
  const marked = present + absent + late + excused;
  const attended = present + late;
  const denominator = marked - excused;
  return {
    total: marks.length,
    marked,
    present,
    absent,
    late,
    excused,
    percent: denominator > 0 ? Math.round((attended / denominator) * 1000) / 10 : null,
  };
}

/** Late marks need whole minutes 1..600, exactly like the database guard. */
export function markError(mark: Mark): "minutes" | null {
  if (mark.status !== "late") return null;
  const minutes = Number(mark.minutesLate);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 600 ? null : "minutes";
}

export function canCloseRegister(marks: readonly Mark[]): boolean {
  return marks.length > 0 && marks.every((m) => m.status !== null && markError(m) === null);
}

export type GradeBand = "excellent" | "veryGood" | "good" | "pass" | "weak" | "fail";

export function gradeBand(percent: number | null): GradeBand | null {
  if (percent === null || Number.isNaN(percent)) return null;
  if (percent >= 90) return "excellent";
  if (percent >= 80) return "veryGood";
  if (percent >= 70) return "good";
  if (percent >= 60) return "pass";
  if (percent >= 50) return "weak";
  return "fail";
}

/**
 * Mean of subject percents that have a value; null when nothing
 * published. Two decimals, exactly like the web studentResults, so a
 * tie/band boundary never differs between phone and web.
 */
export function averagePercent(percents: readonly (number | null)[]): number | null {
  const values = percents.filter((p): p is number => p !== null && !Number.isNaN(p));
  if (values.length === 0) return null;
  return Math.round((values.reduce((sum, p) => sum + p, 0) / values.length) * 100) / 100;
}

/**
 * Page a PostgREST query to completion (the Data API silently caps a
 * response at 1000 rows, so a bare limit above that truncates).
 * Throws past the safety ceiling instead of truncating silently.
 * The caller's query must order deterministically with a unique
 * tiebreaker.
 */
export async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageSize = 1000,
  maxRows = 50_000,
): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000)
    throw new RangeError(`pageSize must be between 1 and 1000; got ${pageSize}.`);
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (rows.length > maxRows)
      throw new Error(`fetchAllPages exceeded its safety ceiling of ${maxRows} rows.`);
    if (page.length < pageSize) return rows;
  }
}

/** Competitive ranking (1, 1, 3) over averages, highest first. */
export function competitiveRanks(averages: readonly (number | null)[]): (number | null)[] {
  return averages.map((value) => {
    if (value === null) return null;
    return 1 + averages.filter((other) => other !== null && other > value).length;
  });
}

export type InvoiceLike = {
  status: string;
  total: number;
  paid_total: number;
  balance: number;
  due_date: string | null;
};

export function isOverdue(invoice: InvoiceLike, today: string): boolean {
  return (
    invoice.balance > 0 &&
    invoice.due_date !== null &&
    invoice.due_date < today &&
    invoice.status !== "cancelled" &&
    invoice.status !== "draft"
  );
}

export function invoiceTotals(invoices: readonly InvoiceLike[], today: string) {
  const live = invoices.filter((i) => i.status !== "cancelled" && i.status !== "draft");
  return {
    count: live.length,
    billed: live.reduce((sum, i) => sum + Number(i.total), 0),
    collected: live.reduce((sum, i) => sum + Number(i.paid_total), 0),
    outstanding: live.reduce((sum, i) => sum + Number(i.balance), 0),
    overdueCount: live.filter((i) => isOverdue(i, today)).length,
    overdueAmount: live
      .filter((i) => isOverdue(i, today))
      .reduce((sum, i) => sum + Number(i.balance), 0),
  };
}

/** Sudan school week: 0 = Sunday .. 6 = Saturday, as stored by phase 10. */
export const DAY_NAMES: Record<Locale, readonly string[]> = {
  ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};

export function dayName(day: number, locale: Locale): string {
  return DAY_NAMES[locale][day] ?? String(day);
}

export function formatMoney(amount: number, currency: string, locale: Locale): string {
  try {
    return new Intl.NumberFormat(locale === "ar" ? "ar-SD" : "en-US", {
      style: "currency",
      currency: currency || "SDG",
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-SD" : "en-US").format(value);
}

export function todayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type PermRow = {
  permission_key: string;
  org_wide: boolean;
  branch_ids: string[];
  denied_branch_ids?: string[];
};

export function can(rows: readonly PermRow[], key: string): boolean {
  return rows.some((r) => r.permission_key === key);
}

export function canIn(rows: readonly PermRow[], key: string, branchId: string): boolean {
  return rows.some(
    (r) =>
      r.permission_key === key &&
      !r.denied_branch_ids?.includes(branchId) &&
      (r.org_wide || r.branch_ids.includes(branchId)),
  );
}

// --- Auth (mirrors src/lib/auth-flow.ts contracts) ---

/**
 * Canonical minimum length for a *new* password. Mirrors
 * `minimum_password_length` in supabase/config.toml and the web
 * MIN_PASSWORD_LENGTH; sign-in deliberately does not enforce it.
 */
export const MIN_PASSWORD_LENGTH = 10;

/** Invitations are only claimed for a confirmed email (server re-checks). */
export function mayAcceptInvitations(
  user: { email_confirmed_at?: string | null } | null | undefined,
): boolean {
  return Boolean(user?.email_confirmed_at);
}

export type NewPasswordError = "shortPassword" | "passwordMismatch" | null;

/** Validate a set-password form: policy length, then confirmation match. */
export function validateNewPassword(password: string, confirmation: string): NewPasswordError {
  if (password.length < MIN_PASSWORD_LENGTH) return "shortPassword";
  if (password !== confirmation) return "passwordMismatch";
  return null;
}

/** Deep link the password-reset email must return to (allowlist it in Auth). */
export const SET_PASSWORD_REDIRECT = "madrasti://set-password";

export type AuthLinkType = "invite" | "recovery";

export type AuthLink =
  | { kind: "tokens"; accessToken: string; refreshToken: string; type: AuthLinkType }
  | { kind: "code"; code: string; type: AuthLinkType | null }
  | { kind: "tokenHash"; tokenHash: string; type: AuthLinkType }
  | null;

const CREDENTIAL_PARAMS = ["access_token", "refresh_token", "code", "token_hash"] as const;

function singleParam(params: URLSearchParams, name: string): string | null | undefined {
  const values = params.getAll(name);
  if (values.length > 1) return undefined;
  return values[0] ?? null;
}

function linkType(value: string | null | undefined): AuthLinkType | null | undefined {
  if (value === null) return null;
  if (value === "invite" || value === "recovery") return value;
  return undefined;
}

function credentialValue(value: string | null | undefined, maxLength: number): string | null {
  if (!value || value.length > maxLength || /\s/.test(value)) return null;
  return value;
}

/**
 * Parse a Supabase Auth return link (invite / recovery), strictly
 * (V-01): only madrasti://set-password, only the shapes Supabase
 * mints -- implicit tokens in the fragment with type=invite|recovery
 * (admin invitations), a PKCE ?code= (exchange needs the verifier
 * this device stored when the reset was requested), or
 * ?token_hash=…&type=invite|recovery. Wrong scheme/host/path/type,
 * mixed credential kinds, duplicated parameters, error parameters,
 * or credentials in the wrong URL component are not credential
 * links and must never create or replace a session. Tokens are
 * never logged or stored outside the Supabase client's own session
 * storage. Mirrors parseSetPasswordLink in src/lib/auth-flow.ts.
 */
export function parseAuthLink(url: string | null | undefined): AuthLink {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "madrasti:" ||
    parsed.hostname !== "set-password" ||
    (parsed.pathname !== "" && parsed.pathname !== "/") ||
    parsed.username ||
    parsed.password ||
    parsed.port
  ) {
    return null;
  }
  const query = parsed.searchParams;
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  for (const name of ["error", "error_code", "error_description"]) {
    if (query.has(name) || fragment.has(name)) return null;
  }
  const fromQuery = Object.fromEntries(
    CREDENTIAL_PARAMS.map((name) => [name, singleParam(query, name)]),
  ) as Record<(typeof CREDENTIAL_PARAMS)[number], string | null | undefined>;
  const fromFragment = Object.fromEntries(
    CREDENTIAL_PARAMS.map((name) => [name, singleParam(fragment, name)]),
  ) as Record<(typeof CREDENTIAL_PARAMS)[number], string | null | undefined>;
  if ([...Object.values(fromQuery), ...Object.values(fromFragment)].includes(undefined)) {
    return null;
  }
  const queryType = linkType(singleParam(query, "type"));
  const fragmentType = linkType(singleParam(fragment, "type"));
  if (queryType === undefined || fragmentType === undefined) return null;
  if (queryType && fragmentType && queryType !== fragmentType) return null;
  const type = fragmentType ?? queryType;

  const accessToken = credentialValue(fromFragment.access_token, 4096);
  const refreshToken = credentialValue(fromFragment.refresh_token, 4096);
  if (fromFragment.access_token || fromFragment.refresh_token) {
    if (!accessToken || !refreshToken || !type) return null;
    if (fromQuery.access_token || fromQuery.refresh_token) return null;
    if (fromQuery.code || fromFragment.code || fromQuery.token_hash || fromFragment.token_hash) {
      return null;
    }
    return { kind: "tokens", accessToken, refreshToken, type };
  }
  if (fromQuery.access_token || fromQuery.refresh_token || fromFragment.code) return null;
  const code = credentialValue(fromQuery.code, 512);
  if (fromQuery.code) {
    if (!code || fromQuery.token_hash || fromFragment.token_hash) return null;
    return { kind: "code", code, type };
  }
  const tokenHash = credentialValue(fromQuery.token_hash, 512);
  if (fromQuery.token_hash || fromFragment.token_hash) {
    if (!tokenHash || !type || fromFragment.token_hash) return null;
    return { kind: "tokenHash", tokenHash, type };
  }
  return null;
}

/**
 * True when a URL carries anything credential-shaped, whatever its
 * scheme/host -- the set-password screen reports a failed link
 * instead of silently ignoring a forged or mistyped one. The captcha
 * redirect (madrasti://captcha?token=…) deliberately does not match.
 */
export function looksLikeAuthLink(url: string | null | undefined): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  return [...CREDENTIAL_PARAMS, "error", "error_code", "error_description"].some(
    (name) => parsed.searchParams.has(name) || fragment.has(name),
  );
}

export type AuthTokenIdentity = { userId: string; email: string | null };

/**
 * Identity claims from an access token, UNVERIFIED: used only to show
 * whose account a link would sign in and to detect an identity change
 * before replacing a session. The server still validates the token
 * in setSession, and callers re-check the returned user against this.
 */
export function decodeAuthTokenIdentity(
  accessToken: string | null | undefined,
): AuthTokenIdentity | null {
  if (!accessToken) return null;
  const parts = accessToken.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    // Manual base64url + UTF-8 decode: the Expo tsconfig has no DOM
    // lib (no atob/TextDecoder types), and this must stay pure.
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (const char of parts[1]) {
      const value = alphabet.indexOf(char);
      if (value < 0) return null;
      buffer = (buffer << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xff);
      }
    }
    const text = decodeURIComponent(
      bytes.map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join(""),
    );
    const payload = JSON.parse(text) as {
      sub?: unknown;
      email?: unknown;
    };
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    return {
      userId: payload.sub,
      email: typeof payload.email === "string" && payload.email ? payload.email : null,
    };
  } catch {
    return null;
  }
}

/**
 * A credential link is consumed only after explicit confirmation,
 * unless it provably belongs to the account already signed in. That
 * covers the signed-out victim too: an attacker's invite/recovery
 * link must show whose account it would sign in (or that the account
 * is unknown, for a PKCE code / token hash) before any session is
 * created or replaced -- session fixation cannot ride on the form
 * merely displaying an e-mail after the fact.
 */
export function authLinkNeedsConfirmation(
  existingUserId: string | null | undefined,
  incoming: AuthTokenIdentity | null,
): boolean {
  return !existingUserId || !incoming || incoming.userId !== existingUserId;
}

// --- Teacher timetable ---

export type TeacherLesson = {
  id: string;
  teacher_staff_id: string | null;
  day_of_week: number;
  period: number;
};

/** One teacher's lessons for the week, ordered day then period. */
export function teacherWeek<T extends TeacherLesson>(
  entries: readonly T[],
  teacherId: string,
): { day: number; lessons: T[] }[] {
  if (!teacherId) return [];
  const mine = entries
    .filter((entry) => entry.teacher_staff_id === teacherId)
    .sort((a, b) => a.day_of_week - b.day_of_week || a.period - b.period);
  return [0, 1, 2, 3, 4, 5, 6]
    .map((day) => ({ day, lessons: mine.filter((entry) => entry.day_of_week === day) }))
    .filter((group) => group.lessons.length > 0);
}

export type TimedTeacherLesson = TeacherLesson & { starts_at: string | null };

export type TeacherLoadSummary<T extends TimedTeacherLesson> = {
  total: number;
  duplicates: { day: number; period: number; count: number }[];
  gaps: { day: number; periods: number[] }[];
  freePeriods: number;
  next: T | null;
};

/**
 * Weekly load detail for one teacher, mirroring the web TeacherGrid:
 * duplicate slots, internal gaps, free Sun–Thu periods within the
 * taught period range, and the next lesson from the local clock
 * (today's remaining timed lessons, then the next teaching day;
 * untimed lessons today cannot be ordered against the clock).
 */
export function teacherLoadSummary<T extends TimedTeacherLesson>(
  entries: readonly T[],
  teacherId: string,
  todayDay: number,
  nowMinutes: number,
): TeacherLoadSummary<T> {
  const mine = teacherId ? entries.filter((entry) => entry.teacher_staff_id === teacherId) : [];
  const bySlot = new Map<string, { day: number; period: number; count: number }>();
  for (const entry of mine) {
    const key = `${entry.day_of_week}:${entry.period}`;
    const slot = bySlot.get(key) ?? { day: entry.day_of_week, period: entry.period, count: 0 };
    slot.count += 1;
    bySlot.set(key, slot);
  }
  const duplicates = [...bySlot.values()]
    .filter((slot) => slot.count > 1)
    .sort((a, b) => a.day - b.day || a.period - b.period);
  const gaps: TeacherLoadSummary<T>["gaps"] = [];
  for (let day = 0; day <= 6; day += 1) {
    const periods = [
      ...new Set(mine.filter((e) => e.day_of_week === day).map((e) => e.period)),
    ].sort((a, b) => a - b);
    if (periods.length < 2) continue;
    const empty: number[] = [];
    for (
      let period = (periods[0] as number) + 1;
      period < (periods[periods.length - 1] as number);
      period += 1
    ) {
      if (!periods.includes(period)) empty.push(period);
    }
    if (empty.length) gaps.push({ day, periods: empty });
  }
  const maxPeriod = mine.reduce((max, e) => Math.max(max, e.period), 0);
  const occupiedSchool = new Set(
    mine
      .filter((e) => e.day_of_week >= 0 && e.day_of_week <= 4)
      .map((e) => `${e.day_of_week}:${e.period}`),
  );
  const startMinutes = (entry: T) =>
    entry.starts_at
      ? Number(entry.starts_at.slice(0, 2)) * 60 + Number(entry.starts_at.slice(3, 5))
      : null;
  const byTimeThenPeriod = (a: T, b: T) =>
    (startMinutes(a) ?? Number.MAX_SAFE_INTEGER) - (startMinutes(b) ?? Number.MAX_SAFE_INTEGER) ||
    a.period - b.period;
  let next: T | null =
    mine
      .filter((e) => e.day_of_week === todayDay && (startMinutes(e) ?? -1) > nowMinutes)
      .sort(byTimeThenPeriod)[0] ?? null;
  for (let offset = 1; !next && offset <= 7; offset += 1) {
    next =
      mine.filter((e) => e.day_of_week === (todayDay + offset) % 7).sort(byTimeThenPeriod)[0] ??
      null;
  }
  return {
    total: mine.length,
    duplicates,
    gaps,
    freePeriods: Math.max(0, 5 * maxPeriod - occupiedSchool.size),
    next,
  };
}

/**
 * Split an organization name into mosaic tiles (user-perceived
 * characters), capped so a very long name stays light on weak phones.
 * The full name is always announced to screen readers by the caller.
 */
export function mosaicTiles(name: string, cap = 32): string[] {
  const trimmed = name.trim();
  if (!trimmed) return [];
  const parts = Array.from(trimmed);
  if (parts.length <= cap) return parts;
  return [...parts.slice(0, cap - 1), "…"];
}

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
  fetchPage: (
    from: number,
    to: number,
    signal?: AbortSignal,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageSize = 1000,
  maxRows = 50_000,
  signal?: AbortSignal,
): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000)
    throw new RangeError(`pageSize must be between 1 and 1000; got ${pageSize}.`);
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    // Real cancellation between pages too (wave335 Expo-2): an aborted
    // loop stops instead of paging on under a new session.
    if (signal?.aborted) {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    }
    const { data, error } = await fetchPage(from, from + pageSize - 1, signal);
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

/**
 * Holds the permission SOMEWHERE in the organization (any branch).
 * Never enough on its own for an organization-wide list or action:
 * branch-scoped holders must be filtered to their branches (canIn) or
 * refused the org-wide surface (canAll), or a branch teacher sees every
 * branch's invoices/results. Screens fetch only after this gate and
 * then apply canIn/canAll to what they actually show.
 */
export function can(rows: readonly PermRow[], key: string): boolean {
  // Deny-aware (wave335 Expo-8): a branch-scoped grant whose every
  // branch is explicitly denied holds the permission NOWHERE, so the
  // gate must not open. An org-wide grant still holds it somewhere
  // outside the denied branches (the branch universe is not known
  // here); canIn decides each concrete branch, deny first.
  return rows.some((r) => {
    if (r.permission_key !== key) return false;
    if (r.org_wide) return true;
    const denied = new Set(r.denied_branch_ids ?? []);
    return r.branch_ids.some((branchId) => !denied.has(branchId));
  });
}

/**
 * Holds the permission for the WHOLE organization: an org-wide grant
 * with no explicit branch deny (wave335 Expo-8). An org-wide grant
 * carrying a deny is not "all" — treating it as such let unfiltered
 * org-wide surfaces carry the denied branch's rows.
 */
export function canAll(rows: readonly PermRow[], key: string): boolean {
  return rows.some(
    (r) => r.permission_key === key && r.org_wide && (r.denied_branch_ids?.length ?? 0) === 0,
  );
}

/**
 * Org-wide with no explicit branch deny: the only scope allowed to
 * render an unfiltered organization-wide list. An org-wide grant with
 * a branch deny must not carry the denied branch's rows into the list.
 */
export function canAllWithoutDeny(rows: readonly PermRow[], key: string): boolean {
  return rows.some(
    (r) => r.permission_key === key && r.org_wide && (r.denied_branch_ids?.length ?? 0) === 0,
  );
}

/** Holds the permission for this branch (explicit deny wins). */
export function canIn(rows: readonly PermRow[], key: string, branchId: string): boolean {
  return rows.some(
    (r) =>
      r.permission_key === key &&
      !r.denied_branch_ids?.includes(branchId) &&
      (r.org_wide || r.branch_ids.includes(branchId)),
  );
}

/**
 * Fail-closed context commit (wave335 Expo-5): when the fresh context
 * load succeeds but the permission load fails, the NEW context/org are
 * committed with NO permissions — never the previous org's or the
 * previous user's stale grants. `perms === null` means that partial
 * failure. A total context failure is handled by the caller (offline
 * cache may still serve the same user); it must not reuse this path.
 */
export function resolveContextCommit<T extends MembershipLike>(
  memberships: readonly T[],
  accountActive: boolean,
  perms: readonly PermRow[] | null,
  /**
   * The organization the user already chose this session (pentest5):
   * a context revalidation (foreground / 15-minute timer / reload)
   * must keep that choice while it is still active instead of
   * silently resetting the working org — and the offline scope with
   * it — to the first active membership. In-memory only: the choice
   * is still never persisted across sign-out (shared device).
   */
  preferredOrgId?: string | null,
): { org: T | null; perms: PermRow[]; error: boolean } {
  const org = accountActive ? pickActiveOrg(memberships, preferredOrgId ?? null) : null;
  if (perms === null) return { org, perms: [], error: true };
  return { org, perms: [...perms], error: false };
}

// --- Membership selection ---

export type MembershipLike = { organization_id: string; status: string };

/**
 * The working organization: the saved choice while it is still an
 * ACTIVE organization, otherwise the first active one, otherwise null.
 * A suspended/invited/removed membership is never selected as the
 * working org — selecting it would point the offline scope (cached
 * reads + queue flush) at an organization the user may no longer act
 * in. The membership list itself stays visible for explanation.
 * (my_context returns the organization's status in `status` and only
 * active memberships; a stale cached context can still name an org
 * that has since been suspended or removed.)
 */
export function pickActiveOrg<T extends MembershipLike>(
  memberships: readonly T[],
  savedOrgId: string | null | undefined,
): T | null {
  const active = memberships.filter((m) => m.status === "active");
  return active.find((m) => m.organization_id === savedOrgId) ?? active[0] ?? null;
}

// --- Auth (mirrors src/lib/auth-flow.ts contracts) ---

/**
 * Canonical minimum length for a *new* password. Mirrors
 * `minimum_password_length` in supabase/config.toml and the web
 * MIN_PASSWORD_LENGTH; sign-in deliberately does not enforce it.
 */
export const MIN_PASSWORD_LENGTH = 10;

/**
 * Input ceilings (wave335 Expo-11): every text field is bounded so a
 * pasted megabyte cannot wedge rendering, storage, or an auth request.
 * Email follows RFC 5321's 254-octet path limit; passwords are capped
 * well above any sane passphrase; search matches the server-side
 * global_search expectation of a short query.
 */
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PASSWORD_LENGTH = 128;
export const MAX_SEARCH_QUERY_LENGTH = 100;
export const MAX_MINUTES_LATE_LENGTH = 3;

/** True when an email is present, bounded, and plausibly shaped. */
export function isValidEmailInput(email: string): boolean {
  const trimmed = email.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_EMAIL_LENGTH &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
  );
}

/** Invitations are only claimed for a confirmed email (server re-checks). */
export function mayAcceptInvitations(
  user: { email_confirmed_at?: string | null } | null | undefined,
): boolean {
  return Boolean(user?.email_confirmed_at);
}

export type NewPasswordError = "shortPassword" | "longPassword" | "passwordMismatch" | null;

/** Validate a set-password form: policy length bounds, then match. */
export function validateNewPassword(password: string, confirmation: string): NewPasswordError {
  if (password.length < MIN_PASSWORD_LENGTH) return "shortPassword";
  if (password.length > MAX_PASSWORD_LENGTH) return "longPassword";
  if (password !== confirmation) return "passwordMismatch";
  return null;
}

/**
 * Verified-link host for App Links / Universal Links. The domain
 * serves /.well-known/assetlinks.json (release signing fingerprint)
 * and apple-app-site-association from public/; app.json carries the
 * matching associatedDomains + autoVerify intent filters. Until a
 * build with that config is installed and the files are deployed,
 * these https links simply open the website — nothing here claims
 * the association is live on a given device.
 */
export const SET_PASSWORD_HTTPS_HOST = "madrasti-azure.vercel.app";
export const SET_PASSWORD_HTTPS_REDIRECT = `https://${SET_PASSWORD_HTTPS_HOST}/set-password`;

/**
 * Where invite/recovery email links return: the verified https App
 * Link, never the hijackable custom scheme alone — any app can
 * claim madrasti:// and intercept a credential link, while the
 * https link opens this app only through the domain association
 * (and the website otherwise). Allowlist this exact URL in Auth.
 * The scheme form stays parseable for links already in flight,
 * behind the same explicit confirmation, and fragment bearer
 * tokens are refused in every form.
 */
export const SET_PASSWORD_REDIRECT = SET_PASSWORD_HTTPS_REDIRECT;

export type AuthLinkType = "invite" | "recovery";

/**
 * Only single-use, server-verified credentials are accepted: a PKCE
 * ?code= (exchange needs the verifier this device stored when the
 * reset was requested) or ?token_hash=...&type=invite|recovery.
 * Implicit fragment tokens (#access_token / #refresh_token) are
 * deliberately NOT a kind: any app can claim the madrasti:// scheme
 * and harvest a bearer session from such a link, so a fragment-token
 * link is rejected outright and never creates or replaces a session.
 * Invitations/recovery must be minted as token_hash (or PKCE) links.
 */
export type AuthLink =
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
 * Parse a Supabase Auth return link (invite / recovery), strictly:
 * only madrasti://set-password or the prepared https App Link
 * https://madrasti-azure.vercel.app/set-password, only a PKCE ?code=
 * or ?token_hash=...&type=invite|recovery in the query. Any fragment
 * credential, any access/refresh token anywhere, wrong
 * scheme/host/path/type, mixed credential kinds, duplicated
 * parameters, or error parameters are not credential links and must
 * never create or replace a session. Credentials are never logged or
 * stored outside the Supabase client's own session storage.
 */
export function parseAuthLink(url: string | null | undefined): AuthLink {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const customScheme =
    parsed.protocol === "madrasti:" &&
    parsed.hostname === "set-password" &&
    (parsed.pathname === "" || parsed.pathname === "/");
  const appLink =
    parsed.protocol === "https:" &&
    parsed.hostname === SET_PASSWORD_HTTPS_HOST &&
    parsed.pathname === "/set-password";
  if (!customScheme && !appLink) return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  const query = parsed.searchParams;
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  for (const name of ["error", "error_code", "error_description"]) {
    if (query.has(name) || fragment.has(name)) return null;
  }
  // Bearer tokens are refused in every component, and no credential
  // of any kind is accepted from the fragment.
  for (const name of CREDENTIAL_PARAMS) {
    if (fragment.has(name)) return null;
  }
  if (query.has("access_token") || query.has("refresh_token")) return null;
  const codeRaw = singleParam(query, "code");
  const tokenHashRaw = singleParam(query, "token_hash");
  if (codeRaw === undefined || tokenHashRaw === undefined) return null;
  const type = linkType(singleParam(query, "type"));
  if (type === undefined || fragment.has("type")) return null;
  if (codeRaw !== null && tokenHashRaw !== null) return null;
  if (codeRaw !== null) {
    const code = credentialValue(codeRaw, 512);
    return code ? { kind: "code", code, type } : null;
  }
  if (tokenHashRaw !== null) {
    const tokenHash = credentialValue(tokenHashRaw, 512);
    return tokenHash && type ? { kind: "tokenHash", tokenHash, type } : null;
  }
  return null;
}

/**
 * True when a URL carries anything credential-shaped, whatever its
 * scheme/host -- the set-password screen reports a failed link
 * instead of silently ignoring a forged, mistyped, or legacy
 * fragment-token one. The captcha redirect
 * (madrasti://captcha?token=...) deliberately does not match.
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

/**
 * A credential link is consumed only after explicit confirmation.
 * With fragment tokens refused, the account behind a PKCE code /
 * token hash cannot be known before the server verifies it, so
 * confirmation is always required -- signed in or not. An attacker's
 * invite/recovery link must never create or replace a session
 * silently (session fixation).
 */
export function authLinkNeedsConfirmation(): boolean {
  return true;
}

/**
 * Held credential links are bounded, never an open-ended memory sink.
 * The set-password screen queues links that arrive while a confirmation
 * is on screen (and remembers URLs it has already seen); a flood of
 * forged madrasti:// links must not grow either list without limit, and
 * a link held past its TTL is stale credential material that is dropped
 * instead of being offered for confirmation later. Oldest entries drop
 * first; the link currently being confirmed is not part of this queue
 * and is never evicted by it.
 */
export const MAX_HELD_AUTH_LINKS = 5;
export const HELD_AUTH_LINK_TTL_MS = 10 * 60_000;
export const MAX_SEEN_AUTH_LINKS = 20;

export type HeldAuthLink = { url: string; receivedAt: number };

/** Drop held links older than the TTL (age measured against `now`). */
export function pruneHeldAuthLinks(
  queue: readonly HeldAuthLink[],
  now: number,
  ttlMs: number = HELD_AUTH_LINK_TTL_MS,
): HeldAuthLink[] {
  return queue.filter((entry) => now - entry.receivedAt <= ttlMs);
}

/**
 * Enqueue one held link: expired entries are pruned, a URL already held
 * is not duplicated, and past the cap the oldest entries are dropped.
 */
export function enqueueHeldAuthLink(
  queue: readonly HeldAuthLink[],
  url: string,
  now: number,
  max: number = MAX_HELD_AUTH_LINKS,
  ttlMs: number = HELD_AUTH_LINK_TTL_MS,
): HeldAuthLink[] {
  const live = pruneHeldAuthLinks(queue, now, ttlMs);
  if (live.some((entry) => entry.url === url)) return live;
  const next = [...live, { url, receivedAt: now }];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Bounded seen-URL memory for credential links (dedupe of re-delivered
 * deep links): past the cap the oldest remembered URL is forgotten, so
 * the set cannot grow for the whole process lifetime.
 */
export function rememberSeenAuthLink(
  seen: readonly string[],
  url: string,
  max: number = MAX_SEEN_AUTH_LINKS,
): string[] {
  if (seen.includes(url)) return [...seen];
  const next = [...seen, url];
  return next.length > max ? next.slice(next.length - max) : next;
}

// --- Scoped confirmations (wave335 Expo-7) ---

/**
 * A destructive confirmation (discard queue entries, wipe device) is
 * bound to the exact user+organization scope that armed it and
 * expires quickly. Arming as one user and confirming after a session
 * switch in the same organization must never execute against the new
 * user's data, and an armed confirmation left on screen must not stay
 * live indefinitely.
 */
export const CONFIRMATION_TTL_MS = 60_000;

export type ScopedConfirmation<K extends string = string> = {
  kind: K;
  /** `${userId}:${orgId}` of the arming scope. */
  scopeKey: string;
  armedAt: number;
  /**
   * Fingerprint of the exact set the confirmation was armed against
   * (pentest5): e.g. `rested:3` for three stuck operations. If the
   * set changes while the confirmation is on screen — new failures
   * arrive, some resolve — confirming must not silently discard a
   * different set than the one the user read about; the confirmation
   * invalidates and must be re-armed against the new set.
   */
  setKey?: string;
};

export function armConfirmation<K extends string>(
  kind: K,
  scopeKey: string,
  now: number = Date.now(),
  setKey?: string,
): ScopedConfirmation<K> {
  return { kind, scopeKey, armedAt: now, ...(setKey !== undefined ? { setKey } : {}) };
}

export function isConfirmationValid<K extends string>(
  confirmation: ScopedConfirmation<K> | null | undefined,
  scopeKey: string,
  now: number = Date.now(),
  ttlMs: number = CONFIRMATION_TTL_MS,
  /** Current set fingerprint; when given it must match the armed one. */
  setKey?: string,
): confirmation is ScopedConfirmation<K> {
  return (
    confirmation !== null &&
    confirmation !== undefined &&
    confirmation.scopeKey === scopeKey &&
    scopeKey.length > 0 &&
    (setKey === undefined || confirmation.setKey === setKey) &&
    now - confirmation.armedAt >= 0 &&
    now - confirmation.armedAt <= ttlMs
  );
}

// --- Pentest5 display/race guards ---

/**
 * Bidi control characters (pentest5): embeddings/overrides
 * (U+202A–U+202E), isolates (U+2066–U+2069), directional marks
 * (U+200E/U+200F) and the Arabic letter mark (U+061C) inside a
 * user-controlled name/title can reorder or spoof the surrounding
 * UI text (a student name flipping an amount, a section name
 * masquerading as another row). They are stripped at DISPLAY time
 * only — stored data is untouched, and ZWJ/ZWNJ (needed by real
 * Arabic/Persian names) are kept.
 */
const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function stripBidiControls(value: string): string {
  return value.replace(BIDI_CONTROLS, "");
}

/**
 * Set-password link mode (pentest5): consuming a single-use link is
 * the reauthentication ONLY for the user that link signed in, and
 * only briefly. A bare boolean outlived session switches (the next
 * user inherited "no current password needed") and never expired.
 */
export const LINK_PASSWORD_TTL_MS = 15 * 60 * 1000;

export type LinkPasswordState = { userId: string; consumedAt: number } | null;

export function isLinkPasswordStateValid(
  state: LinkPasswordState,
  sessionUserId: string | null | undefined,
  now: number = Date.now(),
  ttlMs: number = LINK_PASSWORD_TTL_MS,
): boolean {
  return (
    state !== null &&
    sessionUserId !== null &&
    sessionUserId !== undefined &&
    state.userId === sessionUserId &&
    now - state.consumedAt >= 0 &&
    now - state.consumedAt <= ttlMs
  );
}

/**
 * Initial session restore (pentest5): the startup getSession() races
 * the auth-state listener. If a deep-link sign-in (or sign-out)
 * already delivered a DIFFERENT user through the listener, the stale
 * restored session must not overwrite it — identity, offline scope
 * and context would silently revert to the previous user.
 */
export function shouldApplyRestoredSession(
  restoredUserId: string | null,
  listenerUserId: string | null,
  listenerFired: boolean,
): boolean {
  if (!listenerFired) return true;
  return restoredUserId === listenerUserId;
}

/**
 * Attendance register binding (pentest5): an opened كشف belongs to
 * one section under one identity. Switching section (or user/org)
 * while the open/save is in flight must not commit the previous
 * section's marks under the newly selected section.
 */
export function shouldCommitRegister(args: {
  forSectionId: string;
  currentSectionId: string;
  forIdentity: string;
  currentIdentity: string;
}): boolean {
  return (
    args.forSectionId.length > 0 &&
    args.forSectionId === args.currentSectionId &&
    args.forIdentity === args.currentIdentity
  );
}

// --- Sign-out (local session always cleared) ---

export type SignOutOutcome = { error: unknown } | null | undefined;

/**
 * Sign-out that cannot leave a live local session behind: the server
 * revocation is attempted first (normal online sign-out unchanged), and
 * the local session is then cleared unconditionally — offline, on a
 * server error, on a timeout, or on a throw. supabase-js only removes
 * the persisted session itself when the global sign-out reaches the
 * server, so without the unconditional local clear an offline sign-out
 * could leave a restorable session in secure storage on a shared
 * device. Neither step throws out of here: sign-out must always finish
 * and let the UI leave the signed-in screens. This touches only the
 * session; other users' sealed offline queues are not affected (only
 * the explicit wipe-all deletes those).
 */
export async function signOutRevokingThenClearingLocal(deps: {
  revokeServerSession: () => PromiseLike<SignOutOutcome>;
  clearLocalSession: () => PromiseLike<SignOutOutcome>;
  /**
   * Checked immediately before the local clear (wave335 Expo-2): the
   * revocation can outlive a session switch (deep-link sign-in as
   * another user while the old sign-out is still in flight), and the
   * late local clear must never delete the NEW user's session.
   * Returning false skips the clear and reports localCleared=false
   * with skippedLocalClear=true so the caller can tell "not mine to
   * clear" apart from "clear failed".
   */
  shouldClearLocal?: () => boolean;
}): Promise<{ serverRevoked: boolean; localCleared: boolean; skippedLocalClear: boolean }> {
  let serverRevoked = false;
  try {
    serverRevoked = !(await deps.revokeServerSession())?.error;
  } catch {
    serverRevoked = false;
  }
  if (deps.shouldClearLocal && !deps.shouldClearLocal()) {
    return { serverRevoked, localCleared: false, skippedLocalClear: true };
  }
  let localCleared = false;
  try {
    localCleared = !(await deps.clearLocalSession())?.error;
  } catch {
    localCleared = false;
  }
  return { serverRevoked, localCleared, skippedLocalClear: false };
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

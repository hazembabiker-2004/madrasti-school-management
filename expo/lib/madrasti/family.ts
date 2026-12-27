// Family page («أبنائي» / «صفحتي») — pure contract, parsing and routing.
//
// Server contract (migration 20261226200000_family_portal_links; the
// database stays the authority — a portal link grants no membership
// or permission, only these two reads for the linked student or the
// guardian's linked children):
//
//   my_portal_links() returns jsonb [{ link_id, organization_id,
//     organization_name, organization_name_en, organization_status,
//     link_kind: 'student'|'guardian', student_id, guardian_id,
//     target_name, target_name_en, status, linked_at }]
//
//   my_portal_page(_org uuid) returns jsonb {
//     organization: { id, name, name_en, status, locale, timezone,
//                     currency_code, today } | null,
//     links: [{ link_id, link_kind, student_id, guardian_id,
//               target_name, target_name_en, status, linked_at }],
//     students: [{ student_id, name, name_en, status, is_self,
//       relationship, branch: { id, name },
//       section: { id, name, code, grade_level_name,
//                  grade_level_name_en, ... } | null,
//       attendance_today: [{ session_id, session_type, period_number,
//                            session_status, status, minutes_late }],
//       timetable: [{ id, day_of_week, period, starts_at, ends_at,
//                     subject_name, subject_name_en, room_name }],
//       results: [{ assessment_id, title, kind, subject_name,
//                   subject_name_en, status, score, max_score,
//                   assessment_date, published_at }],   // published only
//       fees: { total_outstanding, currency_code,
//               invoices: [{ id, invoice_number, status, total,
//                            paid_total, balance, currency_code,
//                            issued_on, due_date,
//                            installments: [{ seq, due_date, amount,
//                                             paid_amount, status }] }],
//               payments: [{ id, receipt_number, amount, method,
//                            received_on, invoice_id }] } }],
//     notifications: [{ id, kind, severity, title_ar, title_en,
//                       body_ar, body_en, branch_id, entity_type,
//                       entity_id, created_at }],
//     features: { attendance, grades, timetable, finance, notifications }
//   }
//
// A disabled module returns its section empty with the feature flag
// false: the screen renders the honest "not enabled yet" state from
// the flag, never an invented register. Results are published-only
// server-side; an empty results list is the waiting state.
//
// Linking: the school creates a one-time portal invitation and the
// family redeems its short code (redeem_portal_link_invitation) —
// from the verified https link or by typing the code once — with an
// authenticated, email-confirmed account. Membership invitations
// keep their own explicit-consent contract
// (list_my_invitations / respond_to_invitation); neither path ever
// joins or links silently.

export type FamilySectionKey = "attendance" | "results" | "timetable" | "fees" | "notifications";

export const FAMILY_SECTION_KEYS: readonly FamilySectionKey[] = [
  "attendance",
  "results",
  "timetable",
  "fees",
  "notifications",
];

export type AttendanceStatus = "present" | "absent" | "late" | "excused";

export type PortalLink = {
  linkId: string;
  organizationId: string;
  organizationName: string;
  organizationNameEn: string | null;
  linkKind: "student" | "guardian";
  studentId: string | null;
  status: string;
};

export type FamilyStudent = {
  studentId: string;
  name: string;
  nameEn: string | null;
  isSelf: boolean;
  relationship: string | null;
  sectionName: string | null;
  gradeName: string | null;
  gradeNameEn: string | null;
  attendanceToday: {
    status: AttendanceStatus;
    minutesLate: number | null;
    periodNumber: number | null;
  }[];
  timetable: {
    dayOfWeek: number;
    period: number;
    startsAt: string | null;
    endsAt: string | null;
    subject: string;
    subjectEn: string | null;
    room: string | null;
  }[];
  results: {
    title: string;
    subject: string;
    subjectEn: string | null;
    score: number | null;
    maxScore: number | null;
    assessmentDate: string | null;
  }[];
  fees: {
    totalOutstanding: number;
    currency: string | null;
    invoices: {
      invoiceNumber: string | null;
      status: string | null;
      total: number;
      paidTotal: number;
      balance: number;
      currency: string | null;
      dueDate: string | null;
      installments: {
        seq: number;
        dueDate: string | null;
        amount: number;
        paidAmount: number | null;
        status: string | null;
      }[];
    }[];
    payments: { amount: number; receivedOn: string | null; receiptNumber: string | null }[];
  };
};

export type FamilyNotification = {
  id: string;
  kind: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string | null;
  bodyEn: string | null;
  entityType: string | null;
  entityId: string | null;
  createdAt: string;
};

export type FamilyFeatures = {
  attendance: boolean;
  grades: boolean;
  timetable: boolean;
  finance: boolean;
  notifications: boolean;
};

export type FamilyPage = {
  organizationId: string;
  organizationName: string;
  organizationNameEn: string | null;
  today: string | null;
  linkKinds: ("student" | "guardian")[];
  students: FamilyStudent[];
  notifications: FamilyNotification[];
  features: FamilyFeatures;
};

export type FamilyInvitation = {
  membershipId: string;
  organizationId: string;
  organizationName: string;
  organizationNameEn: string | null;
  invitedAt: string | null;
  expiresAt: string | null;
  state: "pending" | "expired" | "blocked" | "org_inactive";
};

/** The family RPCs are not deployed yet (honest unavailable state). */
export class FamilyUnavailableError extends Error {
  readonly code = "family_unavailable";
  constructor() {
    super("Family data does not reach this account yet");
    this.name = "FamilyUnavailableError";
  }
}

/**
 * True when a PostgREST/Postgres error means "that function is not
 * there" (PGRST202 schema-cache miss, 42883 undefined function) —
 * the not-yet-deployed server contract, as opposed to a permission
 * denial or a transport failure, which keep their own states.
 */
export function isMissingFamilyRpc(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const rec = error as Record<string, unknown>;
  const code = typeof rec["code"] === "string" ? rec["code"] : "";
  if (code === "PGRST202" || code === "42883") return true;
  const message = typeof rec["message"] === "string" ? rec["message"] : "";
  return /could not find the function|function .* does not exist/i.test(message);
}

// ---- defensive parsing -------------------------------------------------
// Every value is checked; anything malformed drops the row rather
// than rendering a half-invented register. Arrays are capped so a
// hostile or buggy payload cannot flood the screen or the cache.

const MAX_LINKS = 20;
const MAX_STUDENTS = 30;
const MAX_ATTENDANCE = 16;
const MAX_TIMETABLE = 112;
const MAX_RESULTS = 40;
const MAX_INVOICES = 24;
const MAX_INSTALLMENTS = 36;
const MAX_PAYMENTS = 24;
const MAX_NOTIFICATIONS = 60;
const MAX_INVITATIONS = 20;
const MAX_TEXT = 300;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_TEXT ? trimmed : null;
}

function amount(value: unknown): number | null {
  // PostgREST may serialize numeric columns as strings.
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(parsed) && Math.abs(parsed) < 1e12 ? parsed : null;
}

function status(value: unknown): AttendanceStatus | null {
  return value === "present" || value === "absent" || value === "late" || value === "excused"
    ? value
    : null;
}

export function parsePortalLinks(value: unknown): PortalLink[] {
  if (!Array.isArray(value)) return [];
  const links: PortalLink[] = [];
  for (const item of value.slice(0, MAX_LINKS)) {
    const row = record(item);
    if (!row || !isUuid(row["link_id"]) || !isUuid(row["organization_id"])) continue;
    const name = text(row["organization_name"]);
    const kind = row["link_kind"];
    if (!name || (kind !== "student" && kind !== "guardian")) continue;
    links.push({
      linkId: row["link_id"],
      organizationId: row["organization_id"],
      organizationName: name,
      organizationNameEn: text(row["organization_name_en"]),
      linkKind: kind,
      studentId: isUuid(row["student_id"]) ? row["student_id"] : null,
      status: text(row["status"]) ?? "",
    });
  }
  return links;
}

function parseStudent(value: unknown): FamilyStudent | null {
  const row = record(value);
  if (!row || !isUuid(row["student_id"])) return null;
  const name = text(row["name"]);
  if (!name) return null;
  const section = record(row["section"]);

  const attendanceToday: FamilyStudent["attendanceToday"] = [];
  const rawAttendance = Array.isArray(row["attendance_today"]) ? row["attendance_today"] : [];
  for (const item of rawAttendance.slice(0, MAX_ATTENDANCE)) {
    const entry = record(item);
    const entryStatus = entry ? status(entry["status"]) : null;
    if (!entry || !entryStatus) continue;
    const minutes = amount(entry["minutes_late"]);
    const period = amount(entry["period_number"]);
    attendanceToday.push({
      status: entryStatus,
      minutesLate: minutes !== null && minutes > 0 ? Math.floor(minutes) : null,
      periodNumber: period !== null ? Math.floor(period) : null,
    });
  }

  const timetable: FamilyStudent["timetable"] = [];
  const rawTimetable = Array.isArray(row["timetable"]) ? row["timetable"] : [];
  for (const item of rawTimetable.slice(0, MAX_TIMETABLE)) {
    const entry = record(item);
    const day = entry ? amount(entry["day_of_week"]) : null;
    const period = entry ? amount(entry["period"]) : null;
    const subject = entry ? text(entry["subject_name"]) : null;
    if (!entry || day === null || day < 0 || day > 6 || period === null || !subject) continue;
    timetable.push({
      dayOfWeek: Math.floor(day),
      period: Math.floor(period),
      startsAt: text(entry["starts_at"]),
      endsAt: text(entry["ends_at"]),
      subject,
      subjectEn: text(entry["subject_name_en"]),
      room: text(entry["room_name"]),
    });
  }
  timetable.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.period - b.period);

  const results: FamilyStudent["results"] = [];
  const rawResults = Array.isArray(row["results"]) ? row["results"] : [];
  for (const item of rawResults.slice(0, MAX_RESULTS)) {
    const entry = record(item);
    const title = entry ? text(entry["title"]) : null;
    const subject = entry ? text(entry["subject_name"]) : null;
    if (!entry || !title || !subject) continue;
    results.push({
      title,
      subject,
      subjectEn: text(entry["subject_name_en"]),
      score: amount(entry["score"]),
      maxScore: amount(entry["max_score"]),
      assessmentDate: text(entry["assessment_date"]),
    });
  }

  const feesRow = record(row["fees"]);
  const invoices: FamilyStudent["fees"]["invoices"] = [];
  const rawInvoices = feesRow && Array.isArray(feesRow["invoices"]) ? feesRow["invoices"] : [];
  for (const item of rawInvoices.slice(0, MAX_INVOICES)) {
    const entry = record(item);
    if (!entry) continue;
    const installments: FamilyStudent["fees"]["invoices"][number]["installments"] = [];
    const rawInstallments = Array.isArray(entry["installments"]) ? entry["installments"] : [];
    for (const installmentItem of rawInstallments.slice(0, MAX_INSTALLMENTS)) {
      const installment = record(installmentItem);
      const installmentAmount = installment ? amount(installment["amount"]) : null;
      if (!installment || installmentAmount === null) continue;
      const seq = amount(installment["seq"]);
      installments.push({
        seq: seq !== null ? Math.floor(seq) : installments.length + 1,
        dueDate: text(installment["due_date"]),
        amount: installmentAmount,
        paidAmount: amount(installment["paid_amount"]),
        status: text(installment["status"]),
      });
    }
    invoices.push({
      invoiceNumber: text(entry["invoice_number"]),
      status: text(entry["status"]),
      total: amount(entry["total"]) ?? 0,
      paidTotal: amount(entry["paid_total"]) ?? 0,
      balance: amount(entry["balance"]) ?? 0,
      currency: text(entry["currency_code"]),
      dueDate: text(entry["due_date"]),
      installments,
    });
  }
  const payments: FamilyStudent["fees"]["payments"] = [];
  const rawPayments = feesRow && Array.isArray(feesRow["payments"]) ? feesRow["payments"] : [];
  for (const item of rawPayments.slice(0, MAX_PAYMENTS)) {
    const entry = record(item);
    const paymentAmount = entry ? amount(entry["amount"]) : null;
    if (!entry || paymentAmount === null) continue;
    payments.push({
      amount: paymentAmount,
      receivedOn: text(entry["received_on"]),
      receiptNumber: text(entry["receipt_number"]),
    });
  }

  return {
    studentId: row["student_id"],
    name,
    nameEn: text(row["name_en"]),
    isSelf: row["is_self"] === true,
    relationship: text(row["relationship"]),
    sectionName: section ? text(section["name"]) : null,
    gradeName: section ? text(section["grade_level_name"]) : null,
    gradeNameEn: section ? text(section["grade_level_name_en"]) : null,
    attendanceToday,
    timetable,
    results,
    fees: {
      totalOutstanding: feesRow ? (amount(feesRow["total_outstanding"]) ?? 0) : 0,
      currency: feesRow ? text(feesRow["currency_code"]) : null,
      invoices,
      payments,
    },
  };
}

/**
 * Parse my_portal_page for exactly the organization asked about. A
 * null organization (no link / invented org — the server answers
 * both the same way) parses to null: the honest no-link state.
 */
export function parseFamilyPage(value: unknown, expectedOrgId: string): FamilyPage | null {
  const row = record(value);
  if (!row) return null;
  const org = record(row["organization"]);
  if (!org || org["id"] !== expectedOrgId) return null;
  const orgName = text(org["name"]);
  if (!orgName) return null;
  const featuresRow = record(row["features"]);
  const features: FamilyFeatures = {
    attendance: featuresRow?.["attendance"] === true,
    grades: featuresRow?.["grades"] === true,
    timetable: featuresRow?.["timetable"] === true,
    finance: featuresRow?.["finance"] === true,
    notifications: featuresRow?.["notifications"] === true,
  };
  const linkKinds: ("student" | "guardian")[] = [];
  const rawLinks = Array.isArray(row["links"]) ? row["links"] : [];
  for (const item of rawLinks.slice(0, MAX_LINKS)) {
    const link = record(item);
    const kind = link?.["link_kind"];
    if ((kind === "student" || kind === "guardian") && !linkKinds.includes(kind)) {
      linkKinds.push(kind);
    }
  }
  const rawStudents = Array.isArray(row["students"]) ? row["students"] : [];
  const students = rawStudents
    .slice(0, MAX_STUDENTS)
    .map(parseStudent)
    .filter((student): student is FamilyStudent => student !== null);
  const notifications: FamilyNotification[] = [];
  const rawNotifications = Array.isArray(row["notifications"]) ? row["notifications"] : [];
  for (const item of rawNotifications.slice(0, MAX_NOTIFICATIONS)) {
    const entry = record(item);
    if (!entry || !isUuid(entry["id"])) continue;
    const titleAr = text(entry["title_ar"]);
    const titleEn = text(entry["title_en"]);
    const createdAt = text(entry["created_at"]);
    if (!titleAr || !titleEn || !createdAt) continue;
    notifications.push({
      id: entry["id"],
      kind: text(entry["kind"]) ?? "",
      titleAr,
      titleEn,
      bodyAr: text(entry["body_ar"]),
      bodyEn: text(entry["body_en"]),
      entityType: text(entry["entity_type"]),
      entityId: isUuid(entry["entity_id"]) ? entry["entity_id"] : null,
      createdAt,
    });
  }
  return {
    organizationId: expectedOrgId,
    organizationName: orgName,
    organizationNameEn: text(org["name_en"]),
    today: text(org["today"]),
    linkKinds,
    students,
    notifications,
    features,
  };
}

export function parseInvitations(value: unknown): FamilyInvitation[] {
  if (!Array.isArray(value)) return [];
  const invitations: FamilyInvitation[] = [];
  for (const item of value.slice(0, MAX_INVITATIONS)) {
    const row = record(item);
    if (!row || !isUuid(row["membership_id"]) || !isUuid(row["organization_id"])) continue;
    const name = text(row["organization_name"]);
    const state = row["state"];
    if (!name) continue;
    if (
      state !== "pending" &&
      state !== "expired" &&
      state !== "blocked" &&
      state !== "org_inactive"
    ) {
      continue;
    }
    invitations.push({
      membershipId: row["membership_id"],
      organizationId: row["organization_id"],
      organizationName: name,
      organizationNameEn: text(row["organization_name_en"]),
      invitedAt: text(row["invited_at"]),
      expiresAt: text(row["expires_at"]),
      state,
    });
  }
  return invitations;
}

// ---- landing decision ----------------------------------------------------

export type FamilyLanding =
  | { kind: "children"; students: FamilyStudent[] }
  | { kind: "child"; student: FamilyStudent; direct: boolean }
  | { kind: "none" };

/**
 * Where «أبنائي»/«صفحتي» lands: a guardian with several children gets
 * the big-card list; exactly one child (or the student themself)
 * opens directly with no extra tap; no provable link is the honest
 * empty state, never an invented child.
 */
export function familyLanding(page: FamilyPage | null): FamilyLanding {
  if (!page || page.students.length === 0) return { kind: "none" };
  const only = page.students.length === 1 ? page.students[0] : undefined;
  if (only) return { kind: "child", student: only, direct: true };
  return { kind: "children", students: page.students };
}

export function isFamilySection(value: unknown): value is FamilySectionKey {
  return (
    value === "attendance" ||
    value === "results" ||
    value === "timetable" ||
    value === "fees" ||
    value === "notifications"
  );
}

// ---- portal link code ------------------------------------------------------

/**
 * Normalize a portal invitation code as the server does: strip
 * separators, uppercase; valid is exactly 16 hex characters.
 * Returns null for anything else — the code is a one-time
 * credential: never logged, never stored, sent only to the redeem
 * RPC after explicit confirmation.
 */
export function normalizePortalCode(value: string): string | null {
  const normalized = value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return /^[0-9A-F]{16}$/.test(normalized) ? normalized : null;
}

/** Group a code for display/typing: XXXX-XXXX-XXXX-XXXX. */
export function formatPortalCode(value: string): string {
  const normalized = value
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 16);
  return normalized.replace(/(.{4})(?=.)/g, "$1-");
}

export type RedeemOutcome =
  | { ok: true; organizationId: string | null }
  | { ok: false; error: "invalid" | "already_linked" | "rate_limited" | "unknown" };

export function parseRedeemOutcome(value: unknown): RedeemOutcome {
  const row = record(value);
  if (!row) return { ok: false, error: "unknown" };
  if (row["ok"] === true) {
    return {
      ok: true,
      organizationId: isUuid(row["organization_id"]) ? row["organization_id"] : null,
    };
  }
  const error = row["error"];
  if (error === "PORTAL_CODE_INVALID") return { ok: false, error: "invalid" };
  if (error === "PORTAL_ALREADY_LINKED") return { ok: false, error: "already_linked" };
  if (error === "PORTAL_RATE_LIMITED") return { ok: false, error: "rate_limited" };
  return { ok: false, error: "unknown" };
}

// ---- notification → the right place ---------------------------------------

export type NotificationTarget =
  | { route: "family-child"; studentId: string; section: FamilySectionKey }
  | { route: "family-home"; section: FamilySectionKey }
  | { route: "invitations" }
  | { route: "notifications" };

const KIND_SECTIONS: Record<string, FamilySectionKey> = {
  attendance_absence: "attendance",
  attendance_session: "attendance",
  grades_published: "results",
  invoice_issued: "fees",
  invoice_due: "fees",
  invoice_overdue: "fees",
};

/**
 * A notification opens the place it is about: absence → attendance,
 * published grades → results, invoice → fees, invitation → the
 * invitation screen. When the server names the student
 * (entity_type='student'), that child's page opens at the section;
 * otherwise the family home resolves it (one child/student goes
 * straight there, several children choose from «أبنائي»). Anything
 * unrecognised stays on the notification itself — never a guess.
 */
export function notificationTarget(notification: {
  kind: string;
  entity_type?: string | null;
  entity_id?: string | null;
}): NotificationTarget {
  if (notification.kind === "invitation_received") return { route: "invitations" };
  const section = KIND_SECTIONS[notification.kind];
  if (!section) return { route: "notifications" };
  if (notification.entity_type === "student" && isUuid(notification.entity_id)) {
    return { route: "family-child", studentId: notification.entity_id, section };
  }
  return { route: "family-home", section };
}

// ---- verified-link (App Link / Universal Link) routes ---------------------

/** Host whose /.well-known files vouch for this app (see public/). */
export const FAMILY_LINK_HOST = "madrasti-azure.vercel.app";

export type FamilyLinkRoute =
  | { route: "family-home"; section: FamilySectionKey | null }
  | { route: "family-child"; studentId: string; section: FamilySectionKey | null }
  | { route: "invitations"; code: string | null };

/**
 * Parse a family link. Only the verified https host is accepted — a
 * custom scheme anyone can claim never carries a family route (and
 * Auth credential links keep their own strict parser in logic.ts).
 * The one credential allowed here is the one-time portal code on
 * /invitations?code=… (the unified invitation link; /join is the
 * legacy alias for the same link), which is only ever redeemed
 * after explicit confirmation on that screen; Auth tokens are
 * refused everywhere.
 */
export function parseFamilyLink(url: string | null | undefined): FamilyLinkRoute | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== FAMILY_LINK_HOST) return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  for (const name of ["token_hash", "access_token", "refresh_token"]) {
    if (parsed.searchParams.has(name) || parsed.hash.includes(name)) return null;
  }
  const sectionRaw = parsed.searchParams.get("section");
  const section = isFamilySection(sectionRaw) ? sectionRaw : null;
  const path = parsed.pathname.replace(/\/+$/, "") || "/";
  if (parsed.searchParams.has("code") && path !== "/invitations" && path !== "/join") return null;
  if (path === "/family" || path === "/me") return { route: "family-home", section };
  if (path === "/invitations" || path === "/join") {
    const codeRaw = parsed.searchParams.get("code");
    return { route: "invitations", code: codeRaw ? normalizePortalCode(codeRaw) : null };
  }
  const child = /^\/family\/([0-9a-f-]{36})$/i.exec(path);
  if (child && isUuid(child[1])) {
    return { route: "family-child", studentId: child[1], section };
  }
  return null;
}

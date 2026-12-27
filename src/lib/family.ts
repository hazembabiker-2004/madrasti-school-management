// Family surface («أبنائي» / «صفحتي») pure logic + server contract
// (UI/UX wave 2026-12-27, integrated against the real server slice).
//
// Server contract — migration 20261226200000_family_portal_links,
// the same contract the Expo slice already speaks. There are no
// family_* RPCs and no server aliases; the web data layer calls
// exactly these:
//
//   my_portal_links() -> jsonb array of the caller's live links
//     [{ link_id, organization_id, organization_name,
//        organization_name_en, organization_status, link_kind,
//        student_id, guardian_id, target_name, target_name_en,
//        status: "active"|"suspended", linked_at }]
//   my_portal_page(_org uuid) -> jsonb
//     { organization: { id, name, name_en, status, locale,
//         timezone, currency_code, today } | null,
//       links: [...], students: [...], notifications: [...],
//       features: { attendance, grades, timetable, finance,
//                   notifications } }
//     A null organization means no live link (an invented org
//     answers the same way — no existence oracle). A portal link
//     grants NO membership, role or permission; this page and the
//     link list are the only surfaces it opens. Results are
//     published-only and draft/cancelled invoices never appear,
//     both enforced server-side. A disabled module returns its
//     section empty with its feature flag false.
//   redeem_portal_link_invitation(_code text) -> jsonb
//     { ok: true, link_id, organization_id, link_kind, student_id,
//       guardian_id } or { ok: false, error: "PORTAL_CODE_INVALID"
//       | "PORTAL_ALREADY_LINKED" | "PORTAL_RATE_LIMITED" }.
//     Invalid, expired, revoked and consumed codes all answer
//     PORTAL_CODE_INVALID — there is deliberately no preview RPC,
//     so the interface never shows whose invitation a code is
//     before it is redeemed. Redeeming needs an authenticated,
//     e-mail-confirmed, active account; public sign-up stays
//     closed and no Edge Function creates accounts from a code.
//   create_portal_link_invitation(_org, _link_kind, _student_id,
//     _guardian_id, _expires_in_hours) -> jsonb
//     { invitation_id, code, expires_at, ... } — the 16-hex code
//     (XXXX-XXXX-XXXX-XXXX) is returned exactly once; only its
//     SHA-256 hash is stored. One target only: a student record
//     or a guardian record, never both.
//   revoke_portal_link_invitation(_invitation uuid) -> jsonb
//   set_portal_account_link_status(_link uuid, _status
//     "active"|"suspended"|"revoked") -> jsonb — revoked is
//     terminal ("unlink"); a new link needs a new invitation.
//   list_portal_account_links(_org, _student_id?, _guardian_id?)
//     -> jsonb { links: [...], invitations: [...] } metadata only,
//     never a code or hash.
//
// Every payload is parsed strictly at this boundary: a shape drift
// fails closed (null -> honest error state), never a guessed row.
// Until the migration is applied live, family-api maps the
// missing-function answer to FamilyUnavailableError and the pages
// say exactly that.

export type FamilyKind = "guardian" | "student" | "unlinked";
export type FamilySection = "attendance" | "results" | "timetable" | "fees" | "notifications";
export const FAMILY_SECTIONS: readonly FamilySection[] = [
  "attendance",
  "results",
  "timetable",
  "fees",
  "notifications",
];

export function isFamilySection(value: unknown): value is FamilySection {
  return typeof value === "string" && (FAMILY_SECTIONS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------- invite code

/**
 * Portal invitation code as the server mints it: exactly 16 hex
 * characters, shown grouped XXXX-XXXX-XXXX-XXXX. The client only
 * normalizes what a person types (spaces, dashes, Arabic-Indic
 * digits, lower case) and refuses anything else before it reaches
 * the network — the same normalization the server applies.
 */
export const INVITE_CODE_LENGTH = 16;

export function normalizeInviteCode(raw: string): string | null {
  const latin = raw.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  const compact = latin.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[0-9A-F]{16}$/.test(compact) ? compact : null;
}

/** "XXXX-XXXX-XXXX-XXXX" grouping for display; input normalized. */
export function formatInviteCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, "$1-");
}

/**
 * The one invite URL shape, for QR, copy-link and paper:
 * https://<host>/invitations?code=XXXX-… — the same path the
 * Expo app claims as a verified App Link / Universal Link, so the
 * link opens the app when it is installed and this website's
 * /invitations page when it is not. /join stays as a web alias
 * for links already printed, but nothing new is minted with it.
 */
export function buildInviteUrl(origin: string, code: string): string | null {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" && base.hostname !== "localhost") return null;
  return `${base.origin}/invitations?code=${formatInviteCode(normalized)}`;
}

/**
 * Read the code out of an invite link the person opened or pasted.
 * Only the `code` query parameter of our own /invitations path
 * (or the legacy /join alias) counts; a foreign URL that merely
 * contains a code-shaped string is refused, and Auth credential
 * parameters are refused everywhere so a set-password link can
 * never be mistaken for an invitation.
 */
export function inviteCodeFromUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.pathname !== "/invitations" && url.pathname !== "/join") return null;
  for (const name of ["token_hash", "access_token", "refresh_token"]) {
    if (url.searchParams.has(name) || url.hash.includes(name)) return null;
  }
  const code = url.searchParams.get("code");
  return code ? normalizeInviteCode(code) : null;
}

// ---------------------------------------------------------------- deep links

/**
 * In-web deep link to the exact place a notification concerns:
 * one child (or «صفحتي» without an id) and one section. The shape
 * is allow-listed in url-safety.ts so a stored link_path of this
 * form survives safeInternalPath; anything else stays refused.
 */
export function familyDeepLink(studentId: string | null, section: FamilySection): string {
  const base = studentId ? `/org/family/${encodeURIComponent(studentId)}` : "/org/family";
  return `${base}?tab=${section}`;
}

type NotificationLike = {
  kind: string;
  entity_type: string | null;
  entity_id: string | null;
  link_path: string | null;
};

const KIND_SECTION: readonly (readonly [RegExp, FamilySection])[] = [
  [/absen|attendance|late/i, "attendance"],
  [/result|grade|score/i, "results"],
  [/invoice|fee|payment|due/i, "fees"],
  [/timetable|lesson|schedule/i, "timetable"],
];

/**
 * Where opening a notification should land for a family member.
 * A stored link_path that is already a family deep link wins (the
 * server knows the exact child). Otherwise the kind names the
 * section, and the child id is used only when the entity IS the
 * student -- an invoice id must never pose as a child id. Unknown
 * kinds return null and the caller keeps its existing behaviour.
 */
export function familyNotificationTarget(notification: NotificationLike): string | null {
  const stored = notification.link_path;
  if (stored && /^\/org\/family(\/[A-Za-z0-9._~-]+)?\?tab=[a-z]+$/.test(stored)) {
    const tab = stored.split("?tab=")[1];
    if (isFamilySection(tab)) return stored;
  }
  for (const [pattern, section] of KIND_SECTION) {
    if (pattern.test(notification.kind)) {
      const studentId =
        notification.entity_type === "student" && notification.entity_id
          ? notification.entity_id
          : null;
      return familyDeepLink(studentId, section);
    }
  }
  return null;
}

// ---------------------------------------------------------------- view choice

export type FamilyChildSummary = {
  studentId: string;
  name: string;
  nameEn: string | null;
  sectionName: string | null;
};

export type FamilyView =
  | { mode: "unlinked" }
  | { mode: "list"; children: FamilyChildSummary[] }
  | { mode: "detail"; child: FamilyChildSummary; direct: boolean }
  | { mode: "not-found"; children: FamilyChildSummary[] };

/**
 * «أبنائي» shape: no linked child is the honest unlinked state;
 * exactly one child opens directly (no pointless one-card list to
 * tap through, for a grandmother or a seven-year-old alike); more
 * than one shows big cards; an explicitly requested child that is
 * not among the linked ones is not-found, never another child.
 */
export function chooseFamilyView(
  children: readonly FamilyChildSummary[],
  requestedStudentId: string | null,
): FamilyView {
  if (children.length === 0) return { mode: "unlinked" };
  if (requestedStudentId) {
    const child = children.find((c) => c.studentId === requestedStudentId);
    return child
      ? { mode: "detail", child, direct: children.length === 1 }
      : { mode: "not-found", children: [...children] };
  }
  const only = children[0];
  if (children.length === 1 && only) return { mode: "detail", child: only, direct: true };
  return { mode: "list", children: [...children] };
}

// ---------------------------------------------------------------- simple mode

export const FAMILY_SIMPLE_STORAGE_KEY = "madrasti.family.simple.v1";

/**
 * Simplified mode is the family default: bigger type, bigger
 * buttons, one thing at a time. It stays on until the person
 * themselves turns it off on this device; an unreadable or absent
 * stored value means the default, never an error.
 */
export function resolveFamilySimple(stored: string | null): boolean {
  if (stored === "off") return false;
  return true;
}

export function loadFamilySimple(
  storage: Pick<Storage, "getItem"> | null = typeof window === "undefined"
    ? null
    : window.localStorage,
): boolean {
  try {
    return resolveFamilySimple(storage?.getItem(FAMILY_SIMPLE_STORAGE_KEY) ?? null);
  } catch {
    return true;
  }
}

export function saveFamilySimple(
  simple: boolean,
  storage: Pick<Storage, "setItem"> | null = typeof window === "undefined"
    ? null
    : window.localStorage,
): boolean {
  try {
    storage?.setItem(FAMILY_SIMPLE_STORAGE_KEY, simple ? "on" : "off");
    return storage !== null;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- payloads

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function str(value: unknown): value is string {
  return typeof value === "string";
}
function strOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
/** jsonb numbers arrive as numbers; numeric columns may be strings. */
function num(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(parsed) && Math.abs(parsed) < 1e12 ? parsed : null;
}

export type PortalLinkKind = "student" | "guardian";
export type PortalLinkStatus = "active" | "suspended";

/** One row of my_portal_links — which schools this account sees. */
export type PortalLinkSummary = {
  linkId: string;
  organizationId: string;
  organizationName: string;
  organizationNameEn: string | null;
  organizationStatus: string;
  kind: PortalLinkKind;
  studentId: string | null;
  guardianId: string | null;
  targetName: string;
  targetNameEn: string | null;
  status: PortalLinkStatus;
  linkedAt: string;
};

export function parsePortalLinks(value: unknown): PortalLinkSummary[] | null {
  if (!Array.isArray(value)) return null;
  const links: PortalLinkSummary[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const {
      link_id,
      organization_id,
      organization_name,
      organization_name_en,
      organization_status,
      link_kind,
      student_id,
      guardian_id,
      target_name,
      target_name_en,
      status,
      linked_at,
    } = item;
    if (
      !str(link_id) ||
      !str(organization_id) ||
      !str(organization_name) ||
      !strOrNull(organization_name_en) ||
      !str(organization_status) ||
      (link_kind !== "student" && link_kind !== "guardian") ||
      !strOrNull(student_id) ||
      !strOrNull(guardian_id) ||
      !str(target_name) ||
      !strOrNull(target_name_en) ||
      (status !== "active" && status !== "suspended") ||
      !str(linked_at)
    )
      return null;
    links.push({
      linkId: link_id,
      organizationId: organization_id,
      organizationName: organization_name,
      organizationNameEn: organization_name_en,
      organizationStatus: organization_status,
      kind: link_kind,
      studentId: student_id,
      guardianId: guardian_id,
      targetName: target_name,
      targetNameEn: target_name_en,
      status,
      linkedAt: linked_at,
    });
  }
  return links;
}

export type RedeemOutcome =
  | {
      ok: true;
      linkId: string;
      organizationId: string;
      kind: PortalLinkKind;
      studentId: string | null;
      guardianId: string | null;
    }
  | { ok: false; error: "invalid" | "already_linked" | "rate_limited" };

/**
 * redeem_portal_link_invitation outcome. The server deliberately
 * answers one generic invalid for invalid/expired/revoked/consumed
 * codes; the client keeps that honesty and never guesses which.
 */
export function parseRedeemOutcome(value: unknown): RedeemOutcome | null {
  if (!isRecord(value)) return null;
  if (value["ok"] === true) {
    const { link_id, organization_id, link_kind, student_id, guardian_id } = value;
    if (
      !str(link_id) ||
      !str(organization_id) ||
      (link_kind !== "student" && link_kind !== "guardian") ||
      !strOrNull(student_id) ||
      !strOrNull(guardian_id)
    )
      return null;
    return {
      ok: true,
      linkId: link_id,
      organizationId: organization_id,
      kind: link_kind,
      studentId: student_id,
      guardianId: guardian_id,
    };
  }
  if (value["ok"] === false) {
    if (value["error"] === "PORTAL_CODE_INVALID") return { ok: false, error: "invalid" };
    if (value["error"] === "PORTAL_ALREADY_LINKED") return { ok: false, error: "already_linked" };
    if (value["error"] === "PORTAL_RATE_LIMITED") return { ok: false, error: "rate_limited" };
  }
  return null;
}

export type FamilyAttendanceToday = {
  /** ISO date the marks belong to (organization today). */
  date: string | null;
  status: "present" | "absent" | "late" | "excused" | null;
  present: number;
  absent: number;
  late: number;
  excused: number;
};

export type FamilyResult = {
  assessmentId: string;
  title: string;
  subjectName: string | null;
  subjectNameEn: string | null;
  score: number | null;
  maxScore: number | null;
  date: string | null;
};

export type FamilyLesson = {
  id: string;
  period: number;
  subjectName: string | null;
  subjectNameEn: string | null;
  roomName: string | null;
  startsAt: string | null;
  endsAt: string | null;
};

export type FamilyInvoice = {
  id: string;
  invoiceNumber: string | null;
  status: string;
  total: number;
  paidTotal: number;
  balance: number;
  currency: string | null;
  dueDate: string | null;
};

export type FamilyFees = {
  invoiceCount: number;
  outstanding: number;
  currency: string | null;
  nextDueDate: string | null;
  invoices: FamilyInvoice[];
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

export type FamilyChild = FamilyChildSummary & {
  isSelf: boolean;
  relationship: string | null;
  gradeName: string | null;
  gradeNameEn: string | null;
  attendanceToday: FamilyAttendanceToday;
  results: FamilyResult[];
  lessonsToday: FamilyLesson[];
  fees: FamilyFees;
};

export type FamilyFeatures = {
  attendance: boolean;
  grades: boolean;
  timetable: boolean;
  finance: boolean;
  notifications: boolean;
};

export type FamilyHome = {
  kind: FamilyKind;
  organizationId: string;
  organizationName: string;
  organizationNameEn: string | null;
  today: string | null;
  /** suspended = link exists but the school paused it (no rows). */
  linkStatus: PortalLinkStatus;
  features: FamilyFeatures;
  children: FamilyChild[];
  notifications: FamilyNotification[];
};

const ATTENDANCE_STATUSES = ["present", "absent", "late", "excused"] as const;
type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

function parseChild(value: unknown, today: string | null): FamilyChild | null {
  if (!isRecord(value)) return null;
  const { student_id, name, name_en, is_self, relationship, section } = value;
  if (!str(student_id) || !str(name) || !strOrNull(name_en)) return null;
  if (typeof is_self !== "boolean" || !strOrNull(relationship)) return null;
  if (section !== null && !isRecord(section)) return null;
  const sectionName = section ? section["name"] : null;
  const gradeName = section ? section["grade_level_name"] : null;
  const gradeNameEn = section ? section["grade_level_name_en"] : null;
  if (!strOrNull(sectionName) || !strOrNull(gradeName) || !strOrNull(gradeNameEn)) return null;

  const rawAttendance = value["attendance_today"];
  const rawTimetable = value["timetable"];
  const rawResults = value["results"];
  const fees = value["fees"];
  if (!Array.isArray(rawAttendance) || !Array.isArray(rawTimetable) || !Array.isArray(rawResults))
    return null;
  if (!isRecord(fees)) return null;

  // Today's marks, one per session: the headline status is the
  // most serious mark of the day (absent > late > excused >
  // present); unmarked is null, never invented as present.
  const counts: Record<AttendanceStatus, number> = {
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
  };
  for (const entry of rawAttendance) {
    if (!isRecord(entry)) return null;
    const status = entry["status"];
    if (!(ATTENDANCE_STATUSES as readonly unknown[]).includes(status)) return null;
    counts[status as AttendanceStatus] += 1;
  }
  const attendanceStatus: AttendanceStatus | null =
    counts.absent > 0
      ? "absent"
      : counts.late > 0
        ? "late"
        : counts.excused > 0
          ? "excused"
          : counts.present > 0
            ? "present"
            : null;

  // The page carries the whole week; «جدول اليوم» is today's
  // slice (day_of_week 0 = Sunday, organization today).
  const weekday = today ? new Date(`${today}T00:00:00Z`).getUTCDay() : null;
  const lessonsToday: FamilyLesson[] = [];
  for (const entry of rawTimetable) {
    if (!isRecord(entry)) return null;
    const { id, day_of_week, period, starts_at, ends_at, subject_name, subject_name_en } = entry;
    const day = num(day_of_week);
    const periodNumber = num(period);
    if (
      !str(id) ||
      day === null ||
      periodNumber === null ||
      !strOrNull(starts_at) ||
      !strOrNull(ends_at) ||
      !strOrNull(subject_name) ||
      !strOrNull(subject_name_en) ||
      !strOrNull(entry["room_name"])
    )
      return null;
    if (weekday !== null && day === weekday)
      lessonsToday.push({
        id,
        period: periodNumber,
        subjectName: subject_name,
        subjectNameEn: subject_name_en,
        roomName: entry["room_name"],
        startsAt: starts_at,
        endsAt: ends_at,
      });
  }
  lessonsToday.sort((a, b) => a.period - b.period);

  const results: FamilyResult[] = [];
  for (const entry of rawResults) {
    if (!isRecord(entry)) return null;
    const { assessment_id, title, subject_name, subject_name_en, assessment_date } = entry;
    if (
      !str(assessment_id) ||
      !str(title) ||
      !strOrNull(subject_name) ||
      !strOrNull(subject_name_en) ||
      !strOrNull(assessment_date)
    )
      return null;
    results.push({
      assessmentId: assessment_id,
      title,
      subjectName: subject_name,
      subjectNameEn: subject_name_en,
      score: num(entry["score"]),
      maxScore: num(entry["max_score"]),
      date: assessment_date,
    });
  }

  const outstanding = num(fees["total_outstanding"]);
  const rawInvoices = fees["invoices"];
  if (outstanding === null || !strOrNull(fees["currency_code"]) || !Array.isArray(rawInvoices))
    return null;
  const invoices: FamilyInvoice[] = [];
  for (const entry of rawInvoices) {
    if (!isRecord(entry)) return null;
    const { id, invoice_number, status, currency_code, due_date } = entry;
    const total = num(entry["total"]);
    const paidTotal = num(entry["paid_total"]);
    const balance = num(entry["balance"]);
    if (
      !str(id) ||
      !strOrNull(invoice_number) ||
      !str(status) ||
      total === null ||
      paidTotal === null ||
      balance === null ||
      !strOrNull(currency_code) ||
      !strOrNull(due_date)
    )
      return null;
    invoices.push({
      id,
      invoiceNumber: invoice_number,
      status,
      total,
      paidTotal,
      balance,
      currency: currency_code,
      dueDate: due_date,
    });
  }
  const nextDueDate =
    invoices
      .filter((invoice) => invoice.balance > 0 && invoice.dueDate !== null)
      .map((invoice) => invoice.dueDate as string)
      .sort()[0] ?? null;

  return {
    studentId: student_id,
    name,
    nameEn: name_en,
    sectionName,
    isSelf: is_self,
    relationship,
    gradeName,
    gradeNameEn,
    attendanceToday: { date: today, status: attendanceStatus, ...counts },
    results,
    lessonsToday,
    fees: {
      invoiceCount: invoices.length,
      outstanding,
      currency: fees["currency_code"],
      nextDueDate,
      invoices,
    },
  };
}

/**
 * my_portal_page payload for exactly the organization asked
 * about. Returns null when the server answers a null organization
 * (no live link, or an invented org — the same answer either
 * way); a shape drift also fails closed to null and the caller
 * distinguishes the two only by what it already knows.
 */
export function parsePortalPage(value: unknown, expectedOrgId: string): FamilyHome | null {
  if (!isRecord(value)) return null;
  const org = value["organization"];
  if (org === null) return null;
  if (!isRecord(org) || org["id"] !== expectedOrgId) return null;
  if (!str(org["name"]) || !strOrNull(org["name_en"]) || !strOrNull(org["today"])) return null;
  const features = value["features"];
  const links = value["links"];
  const students = value["students"];
  const rawNotifications = value["notifications"];
  if (!isRecord(features) || !Array.isArray(links) || !Array.isArray(students)) return null;
  if (!Array.isArray(rawNotifications)) return null;
  const featureFlags: FamilyFeatures = {
    attendance: features["attendance"] === true,
    grades: features["grades"] === true,
    timetable: features["timetable"] === true,
    finance: features["finance"] === true,
    notifications: features["notifications"] === true,
  };
  let hasActive = false;
  let hasGuardian = false;
  let hasStudent = false;
  for (const link of links) {
    if (!isRecord(link)) return null;
    if (link["status"] === "active") hasActive = true;
    else if (link["status"] !== "suspended") return null;
    if (link["link_kind"] === "guardian") hasGuardian = true;
    else if (link["link_kind"] === "student") hasStudent = true;
    else return null;
  }
  if (links.length === 0) return null;
  const children: FamilyChild[] = [];
  for (const student of students) {
    const child = parseChild(student, org["today"]);
    if (!child) return null;
    children.push(child);
  }
  const notifications: FamilyNotification[] = [];
  for (const entry of rawNotifications) {
    if (!isRecord(entry)) return null;
    const { id, kind, title_ar, title_en, body_ar, body_en, entity_type, entity_id, created_at } =
      entry;
    if (
      !str(id) ||
      !str(kind) ||
      !str(title_ar) ||
      !str(title_en) ||
      !strOrNull(body_ar) ||
      !strOrNull(body_en) ||
      !strOrNull(entity_type) ||
      !strOrNull(entity_id) ||
      !str(created_at)
    )
      return null;
    notifications.push({
      id,
      kind,
      titleAr: title_ar,
      titleEn: title_en,
      bodyAr: body_ar,
      bodyEn: body_en,
      entityType: entity_type,
      entityId: entity_id,
      createdAt: created_at,
    });
  }
  return {
    // A guardian link names the page «أبنائي» even if the same
    // account is also linked as a student; student-only is «صفحتي».
    kind: hasGuardian ? "guardian" : hasStudent ? "student" : "unlinked",
    organizationId: expectedOrgId,
    organizationName: org["name"],
    organizationNameEn: org["name_en"],
    today: org["today"],
    linkStatus: hasActive ? "active" : "suspended",
    features: featureFlags,
    children,
    notifications,
  };
}

// ---------------------------------------------------------------- admin payloads

export type CreatedFamilyInvite = { inviteId: string; code: string; expiresAt: string };

export function parseCreatedFamilyInvite(value: unknown): CreatedFamilyInvite | null {
  if (!isRecord(value)) return null;
  const { invitation_id, code, expires_at } = value;
  if (!str(invitation_id) || !str(code) || !str(expires_at)) return null;
  const normalized = normalizeInviteCode(code);
  if (!normalized) return null;
  return { inviteId: invitation_id, code: normalized, expiresAt: expires_at };
}

export type FamilyAdminRow = {
  /** Invitation id while outstanding, link id once claimed. */
  id: string;
  rowKind: "invitation" | "link";
  kind: PortalLinkKind;
  studentId: string | null;
  guardianId: string | null;
  /** The student/guardian record the invitation or link targets. */
  targetName: string;
  targetNameEn: string | null;
  /** Linked account e-mail (links only). */
  accountEmail: string | null;
  state: "pending" | "expired" | "revoked" | "active" | "suspended" | "link_revoked";
  expiresAt: string | null;
  createdAt: string;
};

/**
 * list_portal_account_links payload: links and invitations in one
 * school list. Consumed invitations are history behind their link
 * row and are not shown twice.
 */
export function parseFamilyAdminRows(value: unknown): FamilyAdminRow[] | null {
  if (!isRecord(value)) return null;
  const rawLinks = value["links"];
  const rawInvitations = value["invitations"];
  if (!Array.isArray(rawLinks) || !Array.isArray(rawInvitations)) return null;
  const rows: FamilyAdminRow[] = [];
  for (const item of rawInvitations) {
    if (!isRecord(item)) return null;
    const {
      invitation_id,
      link_kind,
      student_id,
      guardian_id,
      target_name,
      target_name_en,
      state,
      expires_at,
      created_at,
    } = item;
    if (
      !str(invitation_id) ||
      (link_kind !== "student" && link_kind !== "guardian") ||
      !strOrNull(student_id) ||
      !strOrNull(guardian_id) ||
      !str(target_name) ||
      !strOrNull(target_name_en) ||
      !(
        state === "pending" ||
        state === "expired" ||
        state === "revoked" ||
        state === "consumed"
      ) ||
      !str(expires_at) ||
      !str(created_at)
    )
      return null;
    if (state === "consumed") continue;
    rows.push({
      id: invitation_id,
      rowKind: "invitation",
      kind: link_kind,
      studentId: student_id,
      guardianId: guardian_id,
      targetName: target_name,
      targetNameEn: target_name_en,
      accountEmail: null,
      state,
      expiresAt: expires_at,
      createdAt: created_at,
    });
  }
  for (const item of rawLinks) {
    if (!isRecord(item)) return null;
    const {
      link_id,
      link_kind,
      student_id,
      guardian_id,
      target_name,
      target_name_en,
      account_email,
      status,
      linked_at,
    } = item;
    if (
      !str(link_id) ||
      (link_kind !== "student" && link_kind !== "guardian") ||
      !strOrNull(student_id) ||
      !strOrNull(guardian_id) ||
      !str(target_name) ||
      !strOrNull(target_name_en) ||
      !strOrNull(account_email) ||
      !(status === "active" || status === "suspended" || status === "revoked") ||
      !str(linked_at)
    )
      return null;
    rows.push({
      id: link_id,
      rowKind: "link",
      kind: link_kind,
      studentId: student_id,
      guardianId: guardian_id,
      targetName: target_name,
      targetNameEn: target_name_en,
      accountEmail: account_email,
      state: status === "revoked" ? "link_revoked" : status,
      expiresAt: null,
      createdAt: linked_at,
    });
  }
  return rows;
}

/** Split a family deep link into router parts (typed navigation). */
export function parseFamilyDeepLink(
  value: string,
): { studentId: string | null; tab: FamilySection } | null {
  const match = /^\/org\/family(?:\/([A-Za-z0-9._~-]+))?\?tab=([a-z]+)$/.exec(value);
  if (!match || !isFamilySection(match[2])) return null;
  return { studentId: match[1] ?? null, tab: match[2] };
}

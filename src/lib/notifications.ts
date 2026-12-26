// Pure phase-12 logic: notification shapes, ⌘K search ranking, report
// columns and CSV export. The database (RLS + permission-gated RPCs)
// stays the authority; these helpers only shape what the UI shows.

export type NotificationSeverity = "info" | "success" | "warning" | "danger";
export type NotificationFilter = "all" | "unread" | "read" | "archived";

export type AppNotification = {
  id: string;
  organization_id: string;
  branch_id: string | null;
  audience: string;
  kind: string;
  severity: NotificationSeverity;
  title_ar: string;
  title_en: string;
  body_ar: string | null;
  body_en: string | null;
  entity_type: string | null;
  entity_id: string | null;
  link_path: string | null;
  read_at: string | null;
  archived_at: string | null;
  created_at: string;
};

export const SEVERITY_CLASSES: Record<NotificationSeverity, string> = {
  info: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-destructive/10 text-destructive",
};

/**
 * Bidi spoofing guard (pentest3 #12). Directional control characters
 * (embeddings, overrides, isolates, marks) let a stored name/title
 * render as different text than it contains -- e.g. an override that
 * visually reverses a student name, an amount or a file name in lists,
 * notifications, print and CSV. They are stripped at display/export
 * here and at input for org/branch/department names (org-api) and
 * broadcasts (sanitizeBroadcastInput). Legitimate Arabic is untouched:
 * letters, diacritics, tatweel and the joiner controls ZWJ/ZWNJ
 * (U+200C/U+200D, needed for correct joining) are preserved.
 */
const BIDI_CONTROLS_RE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u206a-\u206f\ufeff]/g;

export function stripBidiControls(value: string): string {
  return value.replace(BIDI_CONTROLS_RE, "");
}

/**
 * Wrap already-stripped text in a first-strong isolate for contexts
 * that concatenate user text with surrounding UI text, so even the
 * legitimate direction of an Arabic/Latin name cannot reorder its
 * neighbours. Display-only: never store the wrapped form.
 */
export function isolateBidiText(value: string): string {
  return `\u2068${stripBidiControls(value)}\u2069`;
}

export function notificationTitle(n: AppNotification, lang: string): string {
  return stripBidiControls(lang === "en" ? n.title_en : n.title_ar);
}

export function notificationBody(n: AppNotification, lang: string): string | null {
  const body = lang === "en" ? n.body_en : n.body_ar;
  return body === null ? null : stripBidiControls(body);
}

export function isUnread(n: AppNotification): boolean {
  return n.read_at === null && n.archived_at === null;
}

export function unreadCount(rows: readonly AppNotification[]): number {
  return rows.filter(isUnread).length;
}

/** Badge label capped at 99+ so the bell never stretches. */
export function badgeLabel(count: number): string {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}

export type BroadcastInput = {
  audience: "organization" | "branch";
  branchId: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  severity: NotificationSeverity;
};

/** Returns a translation key suffix, or null when the broadcast is valid. */
export const EMPTY_BROADCAST: BroadcastInput = {
  audience: "organization",
  branchId: "",
  titleAr: "",
  titleEn: "",
  bodyAr: "",
  bodyEn: "",
  severity: "info",
};

/** Dirty check for the broadcast form (phase-09/10/11 guard pattern). */
export function isBroadcastDirty(input: BroadcastInput): boolean {
  return JSON.stringify(input) !== JSON.stringify(EMPTY_BROADCAST);
}

/** Input-side stripping: what is stored never carries bidi controls. */
export function sanitizeBroadcastInput(input: BroadcastInput): BroadcastInput {
  return {
    ...input,
    titleAr: stripBidiControls(input.titleAr),
    titleEn: stripBidiControls(input.titleEn),
    bodyAr: stripBidiControls(input.bodyAr),
    bodyEn: stripBidiControls(input.bodyEn),
  };
}

export function validateBroadcast(rawInput: BroadcastInput): string | null {
  const input = sanitizeBroadcastInput(rawInput);
  if (input.audience === "branch" && !input.branchId) return "branchRequired";
  if (input.titleAr.trim().length < 2 || input.titleAr.trim().length > 160) return "titleAr";
  if (input.titleEn.trim().length < 2 || input.titleEn.trim().length > 160) return "titleEn";
  if (input.bodyAr.length > 600 || input.bodyEn.length > 600) return "bodyTooLong";
  return null;
}

// ---------------------------------------------------------------- search
export type SearchKind = "student" | "staff" | "section" | "branch" | "organization" | "page";

export type SearchHit = {
  kind: SearchKind;
  id: string;
  organization_id: string;
  branch_id: string | null;
  title: string;
  subtitle: string;
  link_path: string;
};

export type PageEntry = {
  to: string;
  labelKey: string;
  keywords: string;
  /** Organization permission that must be held somewhere, if any. */
  perm?: string;
  platformOnly?: boolean;
};

/** Static page catalogue for ⌘K; visibility mirrors the sidebar. */
export const SEARCH_PAGES: readonly PageEntry[] = [
  { to: "/dashboard", labelKey: "nav.dashboard", keywords: "home dashboard بداية لوحة" },
  { to: "/org", labelKey: "nav.orgHome", keywords: "organization مؤسسة لوحة" },
  {
    to: "/org/students",
    labelKey: "nav.students",
    keywords: "students pupils طلاب",
    perm: "students.view",
  },
  {
    to: "/org/staff",
    labelKey: "nav.staff",
    keywords: "teachers staff معلمون موظفون",
    perm: "staff.view",
  },
  {
    to: "/org/academics",
    labelKey: "nav.academics",
    keywords: "classes sections subjects شعب صفوف مواد",
    perm: "academics.view",
  },
  {
    to: "/org/enrollments",
    labelKey: "nav.enrollments",
    keywords: "admissions enrollment قبول تسجيل",
    perm: "enrollments.view",
  },
  {
    to: "/org/attendance",
    labelKey: "nav.attendance",
    keywords: "attendance absence حضور غياب",
    perm: "attendance.view",
  },
  {
    to: "/org/grades",
    labelKey: "nav.grades",
    keywords: "grades results درجات نتائج",
    perm: "grades.view",
  },
  {
    to: "/org/timetable",
    labelKey: "nav.timetable",
    keywords: "timetable schedule جدول حصص",
    perm: "timetable.view",
  },
  {
    to: "/org/fees",
    labelKey: "nav.fees",
    keywords: "fees finance invoices payments رسوم فواتير مالية",
    perm: "finance.view",
  },
  {
    to: "/org/reports",
    labelKey: "nav.reports",
    keywords: "reports analytics تقارير إحصاءات",
    perm: "reports.view",
  },
  {
    to: "/org/notifications",
    labelKey: "nav.notifications",
    keywords: "notifications alerts إشعارات تنبيهات",
    perm: "notifications.view",
  },
  {
    to: "/org/users",
    labelKey: "nav.users",
    keywords: "users members مستخدمون أعضاء",
    perm: "users.view",
  },
  {
    to: "/org/roles",
    labelKey: "nav.roles",
    keywords: "roles permissions أدوار صلاحيات",
    perm: "roles.view",
  },
  {
    to: "/org/branches",
    labelKey: "nav.branches",
    keywords: "branches فروع",
    perm: "branches.view",
  },
  {
    to: "/org/departments",
    labelKey: "nav.departments",
    keywords: "departments أقسام",
    perm: "departments.view",
  },
  {
    to: "/org/registration",
    labelKey: "nav.registration",
    keywords: "registration numbers أرقام تسجيل",
    perm: "registration.view",
  },
  {
    to: "/org/subscription",
    labelKey: "nav.subscription",
    keywords: "subscription plan اشتراك باقة",
    perm: "subscriptions.view",
  },
  {
    to: "/org/audit",
    labelKey: "nav.audit",
    keywords: "audit log تدقيق سجل",
    perm: "audit_logs.view",
  },
  {
    to: "/org/branding",
    labelKey: "nav.branding",
    keywords: "branding logo هوية شعار",
    perm: "organizations.view",
  },
  {
    to: "/org/profile",
    labelKey: "nav.orgProfile",
    keywords: "profile settings ملف إعدادات",
    perm: "organizations.view",
  },
];

export function normalizeSearchText(value: string): string {
  return stripBidiControls(value)
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\s+/g, " ")
    .trim();
}

// Internal navigation targets carried by search hits and notifications
// come from the database; the open-redirect gate lives in url-safety.
export { safeInternalPath } from "@/lib/url-safety";

export function matchPages(
  query: string,
  labels: ReadonlyMap<string, string>,
  can: (perm: string) => boolean,
  hasMembership: boolean,
): SearchHit[] {
  const q = normalizeSearchText(query);
  if (q.length < 2) return [];
  return SEARCH_PAGES.filter((page) => {
    if (page.to.startsWith("/org") && !hasMembership) return false;
    if (page.perm && !can(page.perm)) return false;
    const label = labels.get(page.to) ?? "";
    return normalizeSearchText(`${label} ${page.keywords}`).includes(q);
  }).map((page) => ({
    kind: "page" as const,
    id: page.to,
    organization_id: "",
    branch_id: null,
    title: stripBidiControls(labels.get(page.to) ?? page.to),
    subtitle: "",
    link_path: page.to,
  }));
}

const KIND_ORDER: Record<SearchKind, number> = {
  student: 0,
  staff: 1,
  section: 2,
  branch: 3,
  organization: 4,
  page: 5,
};

/** Exact-prefix titles first, then by kind, then alphabetically. */
export function rankHits(hits: readonly SearchHit[], query: string): SearchHit[] {
  const q = normalizeSearchText(query);
  return [...hits].sort((a, b) => {
    const aPrefix = normalizeSearchText(a.title).startsWith(q) ? 0 : 1;
    const bPrefix = normalizeSearchText(b.title).startsWith(q) ? 0 : 1;
    if (aPrefix !== bPrefix) return aPrefix - bPrefix;
    if (KIND_ORDER[a.kind] !== KIND_ORDER[b.kind]) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    return a.title.localeCompare(b.title);
  });
}

// ---------------------------------------------------------------- reports
export type ReportKind = "attendance" | "grades" | "finance" | "admissions";
export type ReportRow = Record<string, string | number | null>;
export type AdvancedReport = { kind: ReportKind; from: string; to: string; rows: ReportRow[] };

export const REPORT_KINDS: readonly ReportKind[] = [
  "attendance",
  "grades",
  "finance",
  "admissions",
];

/** Permission each report kind additionally requires (mirrors the RPC). */
export const REPORT_PERMS: Record<ReportKind, string> = {
  attendance: "attendance.view",
  grades: "grades.view",
  finance: "finance.view",
  admissions: "enrollments.view",
};

export const REPORT_COLUMNS: Record<ReportKind, readonly string[]> = {
  attendance: [
    "branch_name",
    "section_name",
    "marked",
    "present",
    "absent",
    "late",
    "excused",
    "attendance_pct",
  ],
  grades: [
    "branch_name",
    "section_name",
    "subject_name",
    "assessments",
    "scored",
    "absent",
    "excused",
    "average_pct",
    "lowest_pct",
    "highest_pct",
  ],
  finance: [
    "branch_name",
    "currency_code",
    "invoiced_total",
    "collected_total",
    "outstanding_total",
    "overdue_total",
    "discount_total",
    "invoice_count",
    "paid_count",
  ],
  admissions: ["branch_name", "status", "applications", "enrolled"],
};

export function validateReportRange(from: string, to: string): string | null {
  if (!from || !to) return "rangeRequired";
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return "rangeInvalid";
  if ((end - start) / 86_400_000 > 1830) return "rangeTooWide";
  return null;
}

/** Sums numeric columns for the KPI strip; nulls count as zero. */
export function reportTotals(
  rows: readonly ReportRow[],
  columns: readonly string[],
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const column of columns) {
    let sum = 0;
    let seen = false;
    for (const row of rows) {
      const value = row[column];
      if (typeof value === "number") {
        sum += value;
        seen = true;
      }
    }
    if (seen) totals.set(column, Math.round(sum * 100) / 100);
  }
  return totals;
}

function csvCell(value: string | number | null | undefined): string {
  // Bidi controls are stripped from every exported cell (pentest3 #12):
  // in a spreadsheet they can visually reorder a name/amount, and the
  // formula guard below must see the same text the parser will.
  const raw =
    value === null || value === undefined
      ? ""
      : typeof value === "string"
        ? stripBidiControls(value)
        : String(value);
  // Spreadsheet formula injection (OWASP CSV Injection cheat sheet):
  // a text cell must never open as a formula/DDE command. Triggers are
  // =, +, -, @, | and % — including after leading whitespace/control
  // characters spreadsheet parsers skip (space, tab, CR, LF, other C0
  // controls, BOM/zero-width marks) and in fullwidth forms some
  // parsers normalize. Neutralize with a leading apostrophe, which
  // Excel/Sheets/LibreOffice render as "text follows" without showing
  // it. Genuine numeric cells keep their sign so totals stay numbers;
  // numeric-looking strings (phone numbers like +249…) stay text.
  let text = raw;
  if (typeof value === "string") {
    // eslint-disable-next-line no-control-regex -- C0 controls are the point: parsers skip them
    const stripped = raw.replace(/^[\s\u0000-\u0020\u007f\ufeff\u200b-\u200f\u202a-\u202e]+/, "");
    if (/^[=+\-@|%\uff1d\uff0b\uff0d\uff20\uff5c\uff05]/.test(stripped)) {
      text = `'${stripped}`;
    }
  }
  // RFC 4180 quoting, plus ';' and tab: in semicolon/tab-delimited
  // locales an unquoted separator would split one cell into two and
  // could resurrect a formula in the second half. Leading/trailing
  // spaces are quoted so parsers cannot trim them into a trigger.
  return /[",\n\r;\t]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

/** RFC 4180 CSV with a UTF-8 BOM so Arabic opens correctly in Excel. */
export function reportCsv(
  rows: readonly ReportRow[],
  columns: readonly string[],
  headers: ReadonlyMap<string, string>,
): string {
  const lines = [columns.map((c) => csvCell(headers.get(c) ?? c)).join(",")];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * Fail-closed completeness check for a CSV export: the exported report
 * must be the report that was asked for (kind + range) and must carry
 * exactly as many rows as the view of the same parameters. A truncated
 * or silently filtered export therefore errors instead of downloading
 * as if complete; if data changed between view and export the caller
 * retries against a fresh view. Row cells must be scalars of the
 * declared columns, so a malformed payload cannot smuggle objects
 * into the CSV.
 */
export function assertCompleteReportExport(
  view: AdvancedReport,
  exported: AdvancedReport,
  expected: { kind: ReportKind; from: string; to: string },
): void {
  const incomplete = () => {
    throw new Error("REPORT_EXPORT_INCOMPLETE");
  };
  if (
    exported.kind !== expected.kind ||
    exported.from !== expected.from ||
    exported.to !== expected.to ||
    !Array.isArray(exported.rows) ||
    exported.rows.length !== view.rows.length
  )
    incomplete();
  const columns = new Set(REPORT_COLUMNS[expected.kind]);
  for (const row of exported.rows) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) incomplete();
    for (const [key, value] of Object.entries(row)) {
      if (!columns.has(key)) incomplete();
      if (value !== null && typeof value !== "string" && typeof value !== "number") incomplete();
      if (typeof value === "number" && !Number.isFinite(value)) incomplete();
    }
  }
}

export function downloadCsv(filename: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

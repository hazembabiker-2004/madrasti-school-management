// Role-shaped navigation and daily shortcuts (UI/UX wave 2026-12-27).
//
// The organization index used to show all twenty destinations to
// everyone: a student or guardian saw subscription, audit, roles and
// administration, and every role got the same phone bar. This module
// is the single pure source for which destinations a member sees:
// each item names the permission(s) its route already requires
// (RequireOrg `perm` in src/routes/org/*.tsx), so the index never
// links into a page the member cannot open. Hiding is UX only --
// RLS policies and RPC guards in the database stay the authority,
// exactly as RequireOrg documents.
//
// Fail-closed while permissions load or fail: only the always-open
// destinations (organization home and «أبنائي/صفحتي») show,
// so an admin item can never flash in front of a student.

import { hasPerm, ORG_PERMS, type OrgPerm, type PermRow } from "@/lib/org";

export type OrgNavGroupKey = "today" | "school" | "admin";

export type OrgNavItem = {
  to: string;
  /** Locale key under nav.* for the full label. */
  key: string;
  shortKey?: string;
  group: OrgNavGroupKey;
  /**
   * Any-of permissions mirroring the route gate. Empty means every
   * active member may open it (the organization home only).
   */
  perms: readonly OrgPerm[];
};

export const ORG_NAV_ITEMS: readonly OrgNavItem[] = [
  { to: "/org", key: "nav.orgHome", group: "today", perms: [] },
  // «أبنائي / صفحتي»: every active member may open it; the page
  // itself shows only their own linked record (or the honest
  // unlinked state), and the server stays the authority.
  { to: "/org/family", key: "nav.family", group: "today", perms: [] },
  {
    to: "/org/attendance",
    key: "nav.attendance",
    shortKey: "nav.attendanceShort",
    group: "today",
    perms: [ORG_PERMS.attendanceView],
  },
  {
    to: "/org/timetable",
    key: "nav.timetable",
    group: "today",
    perms: [ORG_PERMS.timetableView],
  },
  { to: "/org/grades", key: "nav.grades", group: "today", perms: [ORG_PERMS.gradesView] },
  {
    to: "/org/fees",
    key: "nav.fees",
    shortKey: "nav.feesShort",
    group: "today",
    perms: [ORG_PERMS.financeView],
  },
  {
    to: "/org/notifications",
    key: "nav.notifications",
    group: "today",
    perms: [ORG_PERMS.notificationsView],
  },
  {
    to: "/org/students",
    key: "nav.students",
    shortKey: "nav.studentsShort",
    group: "school",
    perms: [ORG_PERMS.studentsView],
  },
  { to: "/org/staff", key: "nav.staff", group: "school", perms: [ORG_PERMS.staffView] },
  {
    to: "/org/enrollments",
    key: "nav.enrollments",
    group: "school",
    perms: [ORG_PERMS.enrollmentsView],
  },
  {
    to: "/org/academics",
    key: "nav.academics",
    group: "school",
    perms: [ORG_PERMS.academicsView],
  },
  { to: "/org/reports", key: "nav.reports", group: "school", perms: [ORG_PERMS.reportsView] },
  {
    to: "/org/profile",
    key: "nav.orgProfile",
    group: "admin",
    // The profile route is ungated but its content is organization
    // settings; only members who may see the organization get the
    // link (teacher starter roles hold organizations.view).
    perms: [ORG_PERMS.view, ORG_PERMS.update, ORG_PERMS.manage],
  },
  { to: "/org/branches", key: "nav.branches", group: "admin", perms: [ORG_PERMS.branchesView] },
  {
    to: "/org/departments",
    key: "nav.departments",
    group: "admin",
    perms: [ORG_PERMS.departmentsView],
  },
  { to: "/org/users", key: "nav.users", group: "admin", perms: [ORG_PERMS.usersView] },
  { to: "/org/roles", key: "nav.roles", group: "admin", perms: [ORG_PERMS.rolesView] },
  {
    to: "/org/registration",
    key: "nav.registration",
    group: "admin",
    perms: [ORG_PERMS.registrationView],
  },
  {
    to: "/org/subscription",
    key: "nav.subscription",
    group: "admin",
    perms: [ORG_PERMS.subscriptionsView],
  },
  { to: "/org/audit", key: "nav.audit", group: "admin", perms: [ORG_PERMS.auditView] },
  {
    to: "/org/branding",
    key: "nav.branding",
    group: "admin",
    perms: [ORG_PERMS.view, ORG_PERMS.update],
  },
] as const;

export const ORG_NAV_GROUPS: readonly { group: OrgNavGroupKey; key: string }[] = [
  { group: "today", key: "nav.groupToday" },
  { group: "school", key: "nav.groupSchool" },
  { group: "admin", key: "nav.groupAdmin" },
] as const;

/**
 * Destinations this member may actually open. `ready` is false while
 * permissions load or after they fail: then only always-open items
 * show (fail closed, no admin flash, no dead links).
 */
export function visibleOrgNav(
  rows: readonly PermRow[] | null | undefined,
  ready: boolean,
): OrgNavItem[] {
  return ORG_NAV_ITEMS.filter(
    (item) => item.perms.length === 0 || (ready && item.perms.some((p) => hasPerm(rows, p))),
  );
}

/**
 * Coarse role for ordering daily work, derived from permissions only
 * (the client never receives role keys). A member with no staff or
 * admin permission is treated as family (student/guardian): their
 * home is «لي/أبنائي», never administration. Identity refinement
 * (student vs guardian) comes from the self record, not from here.
 */
export type MemberRole = "admin" | "teacher" | "finance" | "staff" | "family";

const ADMIN_PERMS: readonly OrgPerm[] = [
  ORG_PERMS.manage,
  ORG_PERMS.update,
  ORG_PERMS.usersView,
  ORG_PERMS.rolesView,
  ORG_PERMS.subscriptionsView,
  ORG_PERMS.auditView,
  // branches/departments view are deliberately absent: the teacher
  // starter role holds them, and a teacher is not administration.
  ORG_PERMS.registrationView,
];

const TEACHER_PERMS: readonly OrgPerm[] = [
  ORG_PERMS.attendanceRecord,
  ORG_PERMS.gradesRecord,
  ORG_PERMS.attendanceApprove,
  ORG_PERMS.gradesApprove,
];

export function classifyMemberRole(rows: readonly PermRow[] | null | undefined): MemberRole {
  const has = (perms: readonly OrgPerm[]) => perms.some((p) => hasPerm(rows, p));
  if (has(ADMIN_PERMS)) return "admin";
  if (has(TEACHER_PERMS)) return "teacher";
  if (hasPerm(rows, ORG_PERMS.financeView) || hasPerm(rows, ORG_PERMS.financeCollect))
    return "finance";
  // A member holding only daily view permissions (timetable, grades,
  // attendance, notifications) with nothing to record or manage is
  // the family shape a school grants a student/guardian to see their
  // own day. Anything wider (students/staff/enrollments/academics
  // views, any manage) is a staff surface: viewer, registrar, ...
  const familyViewPerms: readonly string[] = [
    ORG_PERMS.notificationsView,
    ORG_PERMS.timetableView,
    ORG_PERMS.gradesView,
    ORG_PERMS.attendanceView,
  ];
  const held = (rows ?? []).map((r) => r.permission_key);
  if (held.every((key) => familyViewPerms.includes(key))) return "family";
  return "staff";
}

export type DailyShortcut = {
  key: string;
  to: string;
  /** Locale keys under roleHome.*. */
  labelKey: string;
  hintKey: string;
  perms: readonly OrgPerm[];
};

const SHORTCUTS: Record<string, DailyShortcut> = {
  attendance: {
    key: "attendance",
    to: "/org/attendance",
    labelKey: "roleHome.shortcutAttendance",
    hintKey: "roleHome.shortcutAttendanceHint",
    perms: [ORG_PERMS.attendanceView],
  },
  timetable: {
    key: "timetable",
    to: "/org/timetable",
    labelKey: "roleHome.shortcutTimetable",
    hintKey: "roleHome.shortcutTimetableHint",
    perms: [ORG_PERMS.timetableView],
  },
  grades: {
    key: "grades",
    to: "/org/grades",
    labelKey: "roleHome.shortcutGrades",
    hintKey: "roleHome.shortcutGradesHint",
    perms: [ORG_PERMS.gradesView],
  },
  fees: {
    key: "fees",
    to: "/org/fees",
    labelKey: "roleHome.shortcutFees",
    hintKey: "roleHome.shortcutFeesHint",
    perms: [ORG_PERMS.financeView],
  },
  students: {
    key: "students",
    to: "/org/students",
    labelKey: "roleHome.shortcutStudents",
    hintKey: "roleHome.shortcutStudentsHint",
    perms: [ORG_PERMS.studentsView],
  },
  enrollments: {
    key: "enrollments",
    to: "/org/enrollments",
    labelKey: "roleHome.shortcutEnrollments",
    hintKey: "roleHome.shortcutEnrollmentsHint",
    perms: [ORG_PERMS.enrollmentsView],
  },
  reports: {
    key: "reports",
    to: "/org/reports",
    labelKey: "roleHome.shortcutReports",
    hintKey: "roleHome.shortcutReportsHint",
    perms: [ORG_PERMS.reportsView],
  },
  notifications: {
    key: "notifications",
    to: "/org/notifications",
    labelKey: "roleHome.shortcutNotifications",
    hintKey: "roleHome.shortcutNotificationsHint",
    perms: [ORG_PERMS.notificationsView],
  },
  users: {
    key: "users",
    to: "/org/users",
    labelKey: "roleHome.shortcutUsers",
    hintKey: "roleHome.shortcutUsersHint",
    perms: [ORG_PERMS.usersView],
  },
  academics: {
    key: "academics",
    to: "/org/academics",
    labelKey: "roleHome.shortcutAcademics",
    hintKey: "roleHome.shortcutAcademicsHint",
    perms: [ORG_PERMS.academicsView],
  },
};

/** Daily order per role: the first entry the member may open is the
 *  one primary action of the home; the rest are secondary. Family
 *  members get no staff shortcuts -- their section is «لي/أبنائي». */
const ROLE_ORDER: Record<MemberRole, readonly string[]> = {
  admin: ["attendance", "students", "fees", "enrollments", "reports", "notifications", "users"],
  teacher: ["attendance", "timetable", "grades", "notifications"],
  finance: ["fees", "reports", "notifications"],
  staff: ["students", "enrollments", "academics", "timetable", "notifications"],
  family: [],
};

export function dailyShortcuts(
  rows: readonly PermRow[] | null | undefined,
  role: MemberRole = classifyMemberRole(rows),
): (DailyShortcut & { primary: boolean })[] {
  const allowed = ROLE_ORDER[role]
    .map((key) => SHORTCUTS[key])
    .filter((s): s is DailyShortcut => Boolean(s))
    .filter((s) => s.perms.some((p) => hasPerm(rows, p)));
  return allowed.map((s, index) => ({ ...s, primary: index === 0 }));
}

/**
 * Phone thumb-bar destinations (after the dashboard slot): the
 * member's own daily destinations, never a fixed admin trio.
 * Family members land on «لي/أبنائي» (/org) plus whatever daily
 * page their permissions genuinely open.
 */
export function primaryOrgNav(
  rows: readonly PermRow[] | null | undefined,
  ready: boolean,
): OrgNavItem[] {
  const visible = visibleOrgNav(rows, ready);
  const byTo = new Map(visible.map((item) => [item.to, item]));
  const role = classifyMemberRole(rows);
  const wanted =
    role === "family"
      ? ["/org/family", "/org", "/org/notifications"]
      : dailyShortcuts(rows, role).map((s) => s.to);
  const picked: OrgNavItem[] = [];
  for (const to of wanted) {
    const item = byTo.get(to);
    if (item && !picked.includes(item)) picked.push(item);
    if (picked.length >= 3) break;
  }
  // A member whose daily list is empty still gets the home slot.
  if (picked.length === 0) {
    const home = byTo.get("/org");
    if (home) picked.push(home);
  }
  return picked;
}

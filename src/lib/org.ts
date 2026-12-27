// Pure organization-admin logic. Permission keys, column grants and RLS
// policies come from the SQL foundation; the database stays the authority
// and these helpers only decide what the interface shows and validate forms
// before they reach it.

import { searchArabic } from "@/lib/ux/arabic-search";

export const ORG_PERMS = {
  view: "organizations.view",
  update: "organizations.update",
  manage: "organizations.manage",
  branchesView: "branches.view",
  branchesCreate: "branches.create",
  branchesUpdate: "branches.update",
  branchesArchive: "branches.archive",
  departmentsView: "departments.view",
  departmentsManage: "departments.manage",
  usersView: "users.view",
  usersCreate: "users.create",
  usersUpdate: "users.update",
  usersSuspend: "users.suspend",
  usersAssignRoles: "users.assign_roles",
  rolesView: "roles.view",
  rolesCreate: "roles.create",
  rolesUpdate: "roles.update",
  rolesDelete: "roles.delete",
  rolesAssignPermissions: "roles.assign_permissions",
  permissionsView: "permissions.view",
  permissionsManage: "permissions.manage",
  registrationView: "registration.view",
  registrationConfigure: "registration.configure",
  registrationGenerate: "registration.generate",
  registrationImport: "registration.import",
  subscriptionsView: "subscriptions.view",
  subscriptionsManage: "subscriptions.manage",
  auditView: "audit_logs.view",
  academicsView: "academics.view",
  academicsManage: "academics.manage",
  studentsView: "students.view",
  studentsManage: "students.manage",
  staffView: "staff.view",
  staffManage: "staff.manage",
  enrollmentsView: "enrollments.view",
  enrollmentsManage: "enrollments.manage",
  attendanceView: "attendance.view",
  attendanceRecord: "attendance.record",
  attendanceApprove: "attendance.approve",
  attendanceCorrect: "attendance.correct",
  gradesView: "grades.view",
  gradesRecord: "grades.record",
  gradesApprove: "grades.approve",
  gradesPublish: "grades.publish",
  gradesCorrect: "grades.correct",
  timetableView: "timetable.view",
  timetableManage: "timetable.manage",
  financeView: "finance.view",
  financeManage: "finance.manage",
  financeInvoice: "finance.invoice",
  financeCollect: "finance.collect",
  financeCorrect: "finance.correct",
  notificationsView: "notifications.view",
  notificationsSend: "notifications.send",
  reportsView: "reports.view",
  reportsExport: "reports.export",
} as const;

export type OrgPerm = (typeof ORG_PERMS)[keyof typeof ORG_PERMS];

/** One row of my_permissions(_org): where the caller holds a permission. */
export type PermRow = {
  permission_key: string;
  org_wide: boolean;
  branch_ids: string[];
  /** Branches with an explicit deny override (120000); absent on old rows. */
  denied_branch_ids?: string[];
};

export function hasPerm(rows: readonly PermRow[] | null | undefined, key: OrgPerm): boolean {
  return Boolean(rows?.some((r) => r.permission_key === key));
}

export function hasPermAll(rows: readonly PermRow[] | null | undefined, key: OrgPerm): boolean {
  return Boolean(rows?.some((r) => r.permission_key === key && r.org_wide));
}

/**
 * Org-wide with no explicit branch deny: the all-branches export
 * scope (A-D2). The server (export_advanced_report) fails closed
 * when any branch carries a reports.export deny, because the
 * org-wide check alone ignores branch denies; this mirrors it so
 * the CSV/print buttons do not offer an export the server refuses
 * (and print cannot carry the denied branch's rows out either).
 * Naming an allowed branch still uses hasPermIn.
 */
export function hasPermAllWithoutDeny(
  rows: readonly PermRow[] | null | undefined,
  key: OrgPerm,
): boolean {
  return Boolean(
    rows?.some(
      (r) => r.permission_key === key && r.org_wide && (r.denied_branch_ids?.length ?? 0) === 0,
    ),
  );
}

export function hasPermIn(
  rows: readonly PermRow[] | null | undefined,
  key: OrgPerm,
  branchId: string,
): boolean {
  return Boolean(
    rows?.some(
      (r) =>
        r.permission_key === key &&
        !r.denied_branch_ids?.includes(branchId) &&
        (r.org_wide || r.branch_ids.includes(branchId)),
    ),
  );
}

export type MembershipLike = {
  organization_id: string;
  status: string;
};

/**
 * The organization the person is working in: their saved choice while it is
 * still one of their memberships, otherwise the first active organization,
 * otherwise the first membership at all (so a suspended organization can
 * still be shown with an explanation instead of a blank screen).
 */
export function pickCurrentOrg<T extends MembershipLike>(
  memberships: readonly T[],
  storedId: string | null | undefined,
): T | null {
  if (memberships.length === 0) return null;
  const stored = storedId ? memberships.find((m) => m.organization_id === storedId) : undefined;
  if (stored) return stored;
  return memberships.find((m) => m.status === "active") ?? memberships[0] ?? null;
}

export const UNIT_STATUSES = ["active", "inactive", "archived"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

type BadgeVariant = "default" | "secondary" | "destructive" | "outline";

export function unitStatusVariant(status: string): BadgeVariant {
  if (status === "active") return "default";
  if (status === "inactive") return "outline";
  return "secondary";
}

// Mirrors the branches/departments code check: ^[A-Za-z0-9]{1,10}$
export const UNIT_CODE_RE = /^[A-Za-z0-9]{1,10}$/;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function nameError(value: string): string | undefined {
  const v = value.trim();
  return v.length < 2 || v.length > 120 ? "name" : undefined;
}

function optionalEmailError(value: string): string | undefined {
  const v = value.trim();
  return v && !EMAIL_RE.test(v) ? "email" : undefined;
}

export type OrgProfileInput = {
  name: string;
  nameEn: string;
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
};

export type OrgProfileErrors = Partial<Record<keyof OrgProfileInput, string>>;

/** Error values are translation keys under org.validation.* */
export function validateOrgProfile(input: OrgProfileInput): OrgProfileErrors {
  const errors: OrgProfileErrors = {};
  const name = nameError(input.name);
  if (name) errors.name = name;
  if (input.nameEn.trim().length > 120) errors.nameEn = "tooLong";
  if (!/^[A-Za-z]{2}$/.test(input.country.trim())) errors.country = "country";
  if (!/^[A-Za-z]{3}$/.test(input.currency.trim())) errors.currency = "currency";
  if (input.locale !== "ar" && input.locale !== "en") errors.locale = "locale";
  if (!input.timezone.trim()) errors.timezone = "required";
  const email = optionalEmailError(input.contactEmail);
  if (email) errors.contactEmail = email;
  if (input.contactPhone.trim().length > 40) errors.contactPhone = "tooLong";
  if (input.address.trim().length > 300) errors.address = "tooLong";
  return errors;
}

export const DATE_FORMATS = ["dd/MM/yyyy", "MM/dd/yyyy", "yyyy-MM-dd"] as const;
export const NUMBER_FORMATS = ["latn", "arab"] as const;

export type OrgSettingsInput = {
  dateFormat: string;
  numberFormat: string;
  weekStart: number;
};

export type OrgSettingsErrors = Partial<Record<keyof OrgSettingsInput, string>>;

export function validateOrgSettings(input: OrgSettingsInput): OrgSettingsErrors {
  const errors: OrgSettingsErrors = {};
  if (!(DATE_FORMATS as readonly string[]).includes(input.dateFormat))
    errors.dateFormat = "dateFormat";
  if (!(NUMBER_FORMATS as readonly string[]).includes(input.numberFormat))
    errors.numberFormat = "numberFormat";
  if (!Number.isInteger(input.weekStart) || input.weekStart < 0 || input.weekStart > 6)
    errors.weekStart = "weekStart";
  return errors;
}

export type BranchInput = {
  name: string;
  code: string;
  address: string;
  phone: string;
  email: string;
  status: string;
};

export type BranchErrors = Partial<Record<keyof BranchInput, string>>;

export function validateBranch(input: BranchInput): BranchErrors {
  const errors: BranchErrors = {};
  const name = nameError(input.name);
  if (name) errors.name = name;
  if (!UNIT_CODE_RE.test(input.code.trim())) errors.code = "code";
  if (input.address.trim().length > 300) errors.address = "tooLong";
  if (input.phone.trim().length > 40) errors.phone = "tooLong";
  const email = optionalEmailError(input.email);
  if (email) errors.email = email;
  if (!(UNIT_STATUSES as readonly string[]).includes(input.status)) errors.status = "status";
  return errors;
}

export type DepartmentInput = {
  name: string;
  code: string;
  branchId: string; // "" means organization-wide (branch_id null in the database)
  status: string;
};

export type DepartmentErrors = Partial<Record<keyof DepartmentInput, string>>;

export function validateDepartment(input: DepartmentInput): DepartmentErrors {
  const errors: DepartmentErrors = {};
  const name = nameError(input.name);
  if (name) errors.name = name;
  if (!UNIT_CODE_RE.test(input.code.trim())) errors.code = "code";
  if (!(UNIT_STATUSES as readonly string[]).includes(input.status)) errors.status = "status";
  return errors;
}

export type BranchListItem = {
  id: string;
  name: string;
  code: string;
  status: string;
  email: string | null;
  phone: string | null;
};

export function filterBranches<T extends BranchListItem>(
  branches: readonly T[],
  query: string,
  status: string,
): T[] {
  const filtered = branches.filter((b) => status === "all" || b.status === status);
  return searchArabic(filtered, query, (b) => [b.name, b.code, b.email, b.phone], {
    emptyQuery: "all",
  }).map((result) => result.item);
}

export type DepartmentListItem = {
  id: string;
  name: string;
  code: string;
  status: string;
  branch_id: string | null;
};

/** branchFilter: "all", "org" (organization-wide only) or a branch id. */
export function filterDepartments<T extends DepartmentListItem>(
  departments: readonly T[],
  query: string,
  status: string,
  branchFilter: string,
): T[] {
  const filtered = departments.filter((d) => {
    if (status !== "all" && d.status !== status) return false;
    if (branchFilter === "org" && d.branch_id !== null) return false;
    if (branchFilter !== "all" && branchFilter !== "org" && d.branch_id !== branchFilter)
      return false;
    return true;
  });
  return searchArabic(filtered, query, (d) => [d.name, d.code], { emptyQuery: "all" }).map(
    (result) => result.item,
  );
}

/**
 * Whether the caller may save a branch form. Mirrors branches_update:
 * branches.update may edit a live branch but never archive one, and any
 * save that touches an already-archived branch (editing it, or bringing
 * it back to active/inactive) needs branches.archive. currentStatus is
 * the branch's stored status, null when creating.
 */
export function canSaveBranch(
  rows: readonly PermRow[] | null | undefined,
  branchId: string | null,
  currentStatus: string | null,
  nextStatus: string,
): boolean {
  if (branchId === null) return hasPermAll(rows, ORG_PERMS.branchesCreate);
  if (currentStatus === "archived" || nextStatus === "archived")
    return hasPermIn(rows, ORG_PERMS.branchesArchive, branchId);
  return (
    hasPermIn(rows, ORG_PERMS.branchesUpdate, branchId) ||
    hasPermIn(rows, ORG_PERMS.branchesArchive, branchId)
  );
}

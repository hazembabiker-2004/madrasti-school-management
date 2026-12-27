// Pure users/roles logic for one organization. Table shapes, permission
// keys, RLS policies and RPC guards come from the SQL foundation
// (persons, organization_memberships, roles, permissions, role_permissions,
// user_roles, user_permission_overrides, user_branch_access,
// user_department_access, invite_member, set_membership_status,
// role_within_authority). The database stays the authority; these helpers
// only decide what the interface shows and validate forms before they
// reach it, mirroring the same guards so people are not offered actions
// the database will refuse.

import { stripBidiControls } from "@/lib/notifications";
import { searchArabic } from "@/lib/ux/arabic-search";
import { ORG_PERMS, type PermRow } from "@/lib/org";

export const MEMBER_STATUSES = ["invited", "active", "suspended", "archived"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const ROLE_SCOPES = ["organization", "branch", "department"] as const;
export type RoleScope = (typeof ROLE_SCOPES)[number];

type BadgeVariant = "default" | "secondary" | "destructive" | "outline";

export function memberStatusVariant(status: string): BadgeVariant {
  if (status === "active") return "default";
  if (status === "invited") return "outline";
  if (status === "suspended") return "destructive";
  return "secondary";
}

/** Holds a permission key anywhere in the organization (any scope). */
export function holdsAny(rows: readonly PermRow[] | null | undefined, key: string): boolean {
  return Boolean(rows?.some((r) => r.permission_key === key));
}

/** Holds a permission key organization-wide: has_permission(_org, key, null). */
export function holdsAll(rows: readonly PermRow[] | null | undefined, key: string): boolean {
  return Boolean(rows?.some((r) => r.permission_key === key && r.org_wide));
}

/** Holds a permission key in one branch: has_permission(_org, key, branch). */
export function holdsIn(
  rows: readonly PermRow[] | null | undefined,
  key: string,
  branchId: string | null,
): boolean {
  if (branchId === null) return holdsAll(rows, key);
  return Boolean(
    rows?.some(
      (r) =>
        r.permission_key === key &&
        !r.denied_branch_ids?.includes(branchId) &&
        (r.org_wide || r.branch_ids.includes(branchId)),
    ),
  );
}

/**
 * Mirrors role_within_authority(_org, _role, _branch): every permission in
 * the role must already be held by the caller at that scope. A role whose
 * permissions could not be read (no roles.view) is never within authority
 * in the interface, because the check cannot be shown honestly.
 */
export function roleWithinAuthority(
  rows: readonly PermRow[] | null | undefined,
  rolePermissionKeys: readonly string[] | null | undefined,
  branchId: string | null,
): boolean {
  if (!rolePermissionKeys) return false;
  return rolePermissionKeys.every((key) => holdsIn(rows, key, branchId));
}

/**
 * Whether the caller may hand out a role at a scope. Mirrors the
 * user_roles_insert policy: users.assign_roles at the branch (organization
 * scope and department scope both pass branch_id null there, so both need
 * it organization-wide) plus role_within_authority at the same scope.
 */
export function canAssignRole(
  rows: readonly PermRow[] | null | undefined,
  rolePermissionKeys: readonly string[] | null | undefined,
  scope: RoleScope,
  branchId: string | null,
): boolean {
  const branch = scope === "branch" ? branchId : null;
  if (scope === "branch" && !branchId) return false;
  return (
    holdsIn(rows, ORG_PERMS.usersAssignRoles, branch) &&
    roleWithinAuthority(rows, rolePermissionKeys, branch)
  );
}

export type MemberRoleLike = {
  role_id: string;
  scope_type: string;
  branch_id: string | null;
  department_id: string | null;
};

export type MemberLike = {
  id: string;
  status: string;
  user_id: string | null;
  invite_email: string;
  name: string;
  roles: readonly MemberRoleLike[];
};

/** Members holding the owner role in a status that still counts as owner. */
export function activeOwnerCount(
  members: readonly MemberLike[],
  ownerRoleIds: ReadonlySet<string>,
): number {
  return members.filter(
    (m) =>
      (m.status === "active" || m.status === "invited") &&
      m.roles.some((r) => ownerRoleIds.has(r.role_id)),
  ).length;
}

export function isOwner(member: MemberLike, ownerRoleIds: ReadonlySet<string>): boolean {
  return member.roles.some((r) => ownerRoleIds.has(r.role_id));
}

/**
 * Whether the caller may change a membership status. Mirrors
 * set_membership_status: users.suspend organization-wide, never oneself,
 * every role the member holds within the caller's authority at its scope,
 * and the last owner can never be suspended or archived.
 */
export function canSetMemberStatus(args: {
  rows: readonly PermRow[] | null | undefined;
  member: MemberLike;
  nextStatus: string;
  selfMembershipId: string | null | undefined;
  ownerRoleIds: ReadonlySet<string>;
  ownerCount: number;
  rolePermissions: ReadonlyMap<string, readonly string[] | undefined>;
}): boolean {
  const { rows, member, nextStatus } = args;
  if (!holdsAll(rows, ORG_PERMS.usersSuspend)) return false;
  if (member.id === args.selfMembershipId) return false;
  if (member.status === nextStatus) return false;
  const within = member.roles.every((r) =>
    roleWithinAuthority(rows, args.rolePermissions.get(r.role_id), r.branch_id),
  );
  if (!within) return false;
  if (
    nextStatus !== "active" &&
    isOwner(member, args.ownerRoleIds) &&
    (member.status === "active" || member.status === "invited") &&
    args.ownerCount <= 1
  )
    return false;
  return true;
}

/**
 * Whether an owner role assignment may be removed. Mirrors the
 * protect_last_owner trigger plus the user_roles_delete policy.
 */
export function canRemoveRoleAssignment(args: {
  rows: readonly PermRow[] | null | undefined;
  assignment: MemberRoleLike;
  rolePermissionKeys: readonly string[] | null | undefined;
  ownerRoleIds: ReadonlySet<string>;
  ownerAssignmentCount: number;
}): boolean {
  const branch = args.assignment.scope_type === "branch" ? args.assignment.branch_id : null;
  if (!holdsIn(args.rows, ORG_PERMS.usersAssignRoles, branch)) return false;
  if (!roleWithinAuthority(args.rows, args.rolePermissionKeys, branch)) return false;
  if (args.ownerRoleIds.has(args.assignment.role_id) && args.ownerAssignmentCount <= 1)
    return false;
  return true;
}

export type RoleLike = {
  id: string;
  key: string;
  is_system: boolean;
  scope: string;
};

/** Mirrors roles_insert: organization scope plus roles.create org-wide. */
export function canCreateRole(rows: readonly PermRow[] | null | undefined): boolean {
  return holdsAll(rows, ORG_PERMS.rolesCreate);
}

/** Mirrors roles_update: never system roles, roles.update org-wide. */
export function canEditRole(rows: readonly PermRow[] | null | undefined, role: RoleLike): boolean {
  return !role.is_system && role.scope === "organization" && holdsAll(rows, ORG_PERMS.rolesUpdate);
}

/** Mirrors roles_delete: never system roles, roles.delete org-wide, unused. */
export function canDeleteRole(
  rows: readonly PermRow[] | null | undefined,
  role: RoleLike,
  assignmentCount: number,
): boolean {
  return (
    !role.is_system &&
    role.scope === "organization" &&
    assignmentCount === 0 &&
    holdsAll(rows, ORG_PERMS.rolesDelete)
  );
}

/**
 * Mirrors role_permissions_insert/delete: the role must be editable (not a
 * system role) and the caller needs roles.assign_permissions org-wide;
 * granting additionally requires holding the permission oneself org-wide.
 */
export function canGrantPermission(
  rows: readonly PermRow[] | null | undefined,
  role: RoleLike,
  permissionKey: string,
): boolean {
  return (
    !role.is_system &&
    role.scope === "organization" &&
    holdsAll(rows, ORG_PERMS.rolesAssignPermissions) &&
    holdsAll(rows, permissionKey)
  );
}

export function canRevokePermission(
  rows: readonly PermRow[] | null | undefined,
  role: RoleLike,
): boolean {
  return (
    !role.is_system &&
    role.scope === "organization" &&
    holdsAll(rows, ORG_PERMS.rolesAssignPermissions)
  );
}

/**
 * Role id → permission keys, distinguishing "readable and empty" ([])
 * from "not readable" (undefined). Without roles.view the
 * role_permissions select returns zero rows under RLS, which must never
 * be read as "this role grants nothing": roleWithinAuthority treats
 * undefined as outside authority, so no assignment or status change is
 * offered on the strength of grants the caller could not see.
 */
export function buildRolePermissions(
  roleIds: readonly string[],
  grants: readonly { role_id: string; permission_key: string }[],
  readable: boolean,
): Map<string, string[] | undefined> {
  return new Map(
    roleIds.map((id) => [
      id,
      readable ? grants.filter((g) => g.role_id === id).map((g) => g.permission_key) : undefined,
    ]),
  );
}

/**
 * Mirrors overrides_insert/delete: permissions.manage org-wide, never on
 * oneself, and a grant only for a permission held at that branch scope.
 * A deny override is additionally never offered against an owner, so an
 * owner's authority cannot be trimmed person-by-person in the interface.
 */
export function canManageOverride(args: {
  rows: readonly PermRow[] | null | undefined;
  membershipId: string;
  selfMembershipId: string | null | undefined;
  targetIsOwner: boolean;
  effect: string;
  permissionKey: string;
  branchId: string | null;
}): boolean {
  if (!holdsAll(args.rows, ORG_PERMS.permissionsManage)) return false;
  if (args.membershipId === args.selfMembershipId) return false;
  if (args.effect === "grant") return holdsIn(args.rows, args.permissionKey, args.branchId);
  if (args.effect === "deny") return !args.targetIsOwner;
  return false;
}

/**
 * Removing an existing override: same guards as managing one, and never
 * on an owner (neither a grant nor a deny), so owner overrides can only
 * change through role management, not person-by-person.
 */
export function canRemoveOverride(args: {
  rows: readonly PermRow[] | null | undefined;
  membershipId: string;
  selfMembershipId: string | null | undefined;
  targetIsOwner: boolean;
  effect: string;
  permissionKey: string;
  branchId: string | null;
}): boolean {
  if (args.targetIsOwner) return false;
  return canManageOverride(args);
}

/**
 * Branch/department access grants need users.assign_roles org-wide, and
 * are never offered on oneself or on an owner: access rows must not be
 * used to widen one's own reach or to fence an owner out of a branch.
 */
export function canManageAccess(
  rows: readonly PermRow[] | null | undefined,
  target: {
    membershipId: string;
    selfMembershipId: string | null | undefined;
    targetIsOwner: boolean;
  },
): boolean {
  if (target.membershipId === target.selfMembershipId) return false;
  if (target.targetIsOwner) return false;
  return holdsAll(rows, ORG_PERMS.usersAssignRoles);
}

/** Inviting needs users.create org-wide (invite_member checks exactly that). */
export function canInvite(rows: readonly PermRow[] | null | undefined): boolean {
  return holdsAll(rows, ORG_PERMS.usersCreate);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type InviteInput = {
  fullName: string;
  email: string;
  roleId: string; // "" invites without a role
  scopeType: string; // organization | branch (invite_member supports no department scope)
  branchId: string;
};

export type InviteErrors = Partial<Record<keyof InviteInput, string>>;

/** Error values are translation keys under users.validation.* */
export function validateInvite(input: InviteInput): InviteErrors {
  const errors: InviteErrors = {};
  // Judged on the bidi-stripped name that will be stored (pentest5).
  const name = stripBidiControls(input.fullName).trim();
  if (name.length < 2 || name.length > 160) errors.fullName = "name";
  if (!EMAIL_RE.test(input.email.trim())) errors.email = "email";
  if (input.scopeType !== "organization" && input.scopeType !== "branch")
    errors.scopeType = "scope";
  if (input.scopeType === "branch" && !input.branchId) errors.branchId = "branchRequired";
  if (input.scopeType === "organization" && input.branchId) errors.branchId = "branchNotAllowed";
  return errors;
}

// Mirrors the roles key check: ^[a-z0-9_]{2,40}$
export const ROLE_KEY_RE = /^[a-z0-9_]{2,40}$/;

export function suggestRoleKey(nameEn: string): string {
  return nameEn
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

export type RoleInput = {
  key: string;
  nameAr: string;
  nameEn: string;
  description: string;
};

export type RoleErrors = Partial<Record<keyof RoleInput, string>>;

export function validateRole(input: RoleInput, existingKeys: readonly string[]): RoleErrors {
  const errors: RoleErrors = {};
  const key = input.key.trim().toLowerCase();
  if (!ROLE_KEY_RE.test(key)) errors.key = "key";
  else if (existingKeys.includes(key)) errors.key = "keyTaken";
  const nameAr = input.nameAr.trim();
  if (nameAr.length < 2 || nameAr.length > 80) errors.nameAr = "name";
  const nameEn = input.nameEn.trim();
  if (nameEn.length < 2 || nameEn.length > 80) errors.nameEn = "name";
  if (input.description.trim().length > 300) errors.description = "tooLong";
  return errors;
}

export function filterMembers<T extends MemberLike>(
  members: readonly T[],
  query: string,
  status: string,
): T[] {
  const filtered = members.filter((m) => status === "all" || m.status === status);
  return searchArabic(filtered, query, (m) => [m.name, m.invite_email], {
    emptyQuery: "all",
  }).map((result) => result.item);
}

export type PermissionLike = {
  key: string;
  module: string;
  sort_order: number;
};

/** Permission catalogue grouped by module, in catalogue order. */
export function groupPermissions<T extends PermissionLike>(
  permissions: readonly T[],
): { module: string; permissions: T[] }[] {
  const sorted = [...permissions].sort((a, b) => a.sort_order - b.sort_order);
  const groups: { module: string; permissions: T[] }[] = [];
  for (const p of sorted) {
    const group = groups.find((g) => g.module === p.module);
    if (group) group.permissions.push(p);
    else groups.push({ module: p.module, permissions: [p] });
  }
  return groups;
}

import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Database, Tables } from "@/integrations/supabase/types";
import type { InviteDelivery } from "@/lib/invitations";
import { stripBidiControls } from "@/lib/notifications";
import { fetchAllRows } from "@/lib/pagination";
import { unwrap } from "@/lib/session";
import { buildRolePermissions, type InviteInput, type RoleInput } from "@/lib/users";

export type Membership = Tables<"organization_memberships">;
export type Person = Tables<"persons">;
export type Role = Tables<"roles">;
export type Permission = Tables<"permissions">;
export type RolePermission = Tables<"role_permissions">;
export type UserRole = Tables<"user_roles">;
export type PermissionOverride = Tables<"user_permission_overrides">;
export type BranchAccess = Tables<"user_branch_access">;
export type DepartmentAccess = Tables<"user_department_access">;

// Explicit column lists instead of select("*"), so sensitive columns are
// never shipped to the browser by default. In particular persons is read
// without national_id, date_of_birth, gender or email: the members page
// needs only the display name and phone.
const MEMBERSHIP_COLUMNS =
  "id, organization_id, person_id, user_id, invite_email, status, invited_by, invited_at, activated_at, suspended_at, created_at, updated_at";
const PERSON_COLUMNS = "id, organization_id, full_name, full_name_en, phone, status";
const USER_ROLE_COLUMNS =
  "id, organization_id, membership_id, user_id, role_id, scope_type, branch_id, department_id, assigned_by, created_at";
const BRANCH_ACCESS_COLUMNS = "organization_id, membership_id, branch_id";
const DEPARTMENT_ACCESS_COLUMNS = "organization_id, membership_id, department_id";
const OVERRIDE_COLUMNS =
  "id, organization_id, membership_id, permission_key, effect, branch_id, reason, expires_at, created_by, created_at";
const ROLE_COLUMNS =
  "id, organization_id, scope, key, name_ar, name_en, description, is_system, created_by, created_at, updated_at";
const ROLE_PERMISSION_COLUMNS = "organization_id, role_id, permission_key";
const PERMISSION_COLUMNS = "key, module, name_ar, name_en, scope, sort_order";

// RLS can turn a forbidden write into a silent zero-row change. Ask for the
// rows back and treat "nothing changed" as the permission error it is.
function expectRows<T>(rows: T[] | null): T[] {
  if (!rows || rows.length === 0) throw new Error("FORBIDDEN");
  return rows;
}

export type MemberRow = Membership & {
  name: string;
  name_en: string | null;
  phone: string | null;
  roles: UserRole[];
  branchAccess: string[];
  departmentAccess: string[];
  overrides: PermissionOverride[];
};

/**
 * Everything the members page renders, joined in the client. Each table is
 * read under its own RLS policy (users.view for members/persons/access,
 * roles.view for role_permissions); a caller without roles.view simply
 * receives no role_permissions and the interface disables role handing-out
 * rather than guessing at authority.
 */
export function membersOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "members"],
    queryFn: async () => {
      const [memberships, persons, userRoles, branchAccess, departmentAccess, overrides] =
        await Promise.all([
          fetchAllRows<Membership>((from, to) =>
            supabase
              .from("organization_memberships")
              .select(MEMBERSHIP_COLUMNS)
              .eq("organization_id", orgId)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          ),
          fetchAllRows<
            Pick<
              Person,
              "id" | "organization_id" | "full_name" | "full_name_en" | "phone" | "status"
            >
          >((from, to) =>
            supabase
              .from("persons")
              .select(PERSON_COLUMNS)
              .eq("organization_id", orgId)
              .order("id", { ascending: true })
              .range(from, to),
          ),
          fetchAllRows<UserRole>((from, to) =>
            supabase
              .from("user_roles")
              .select(USER_ROLE_COLUMNS)
              .eq("organization_id", orgId)
              .order("id", { ascending: true })
              .range(from, to),
          ),
          fetchAllRows<Pick<BranchAccess, "organization_id" | "membership_id" | "branch_id">>(
            (from, to) =>
              supabase
                .from("user_branch_access")
                .select(BRANCH_ACCESS_COLUMNS)
                .eq("organization_id", orgId)
                .order("membership_id", { ascending: true })
                .order("branch_id", { ascending: true })
                .range(from, to),
          ),
          fetchAllRows<
            Pick<DepartmentAccess, "organization_id" | "membership_id" | "department_id">
          >((from, to) =>
            supabase
              .from("user_department_access")
              .select(DEPARTMENT_ACCESS_COLUMNS)
              .eq("organization_id", orgId)
              .order("membership_id", { ascending: true })
              .order("department_id", { ascending: true })
              .range(from, to),
          ),
          fetchAllRows<PermissionOverride>((from, to) =>
            supabase
              .from("user_permission_overrides")
              .select(OVERRIDE_COLUMNS)
              .eq("organization_id", orgId)
              .order("id", { ascending: true })
              .range(from, to),
          ),
        ]);
      const personById = new Map(persons.map((p) => [p.id, p]));
      const roles = userRoles;
      const branches = branchAccess;
      const departments = departmentAccess;
      const overrideRows = overrides;
      return memberships.map((m): MemberRow => {
        const person = personById.get(m.person_id);
        return {
          ...m,
          // Strip at the read boundary too: rows stored before
          // input-side stripping (pentest5) must not reorder the
          // members list or anything printed from it.
          name: stripBidiControls(person?.full_name ?? m.invite_email),
          name_en: person?.full_name_en ? stripBidiControls(person.full_name_en) : null,
          phone: person?.phone ?? null,
          roles: roles.filter((r) => r.membership_id === m.id),
          branchAccess: branches.filter((a) => a.membership_id === m.id).map((a) => a.branch_id),
          departmentAccess: departments
            .filter((a) => a.membership_id === m.id)
            .map((a) => a.department_id),
          overrides: overrideRows.filter((o) => o.membership_id === m.id),
        };
      });
    },
    staleTime: 30_000,
  });
}

export function rolesOptions(orgId: string, canReadRolePermissions: boolean) {
  return queryOptions({
    queryKey: ["org", orgId, "roles", canReadRolePermissions ? "grants-readable" : "grants-hidden"],
    queryFn: async () => {
      const [roles, rolePermissions, permissions, userRoles] = await Promise.all([
        fetchAllRows<Role>((from, to) =>
          supabase
            .from("roles")
            .select(ROLE_COLUMNS)
            .eq("organization_id", orgId)
            .eq("scope", "organization")
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<Pick<RolePermission, "organization_id" | "role_id" | "permission_key">>(
          (from, to) =>
            supabase
              .from("role_permissions")
              .select(ROLE_PERMISSION_COLUMNS)
              .eq("organization_id", orgId)
              .order("role_id", { ascending: true })
              .order("permission_key", { ascending: true })
              .range(from, to),
        ),
        fetchAllRows<Permission>((from, to) =>
          supabase
            .from("permissions")
            .select(PERMISSION_COLUMNS)
            .eq("scope", "organization")
            .order("sort_order", { ascending: true })
            .order("key", { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<Pick<UserRole, "id" | "role_id">>((from, to) =>
          supabase
            .from("user_roles")
            .select("id, role_id")
            .eq("organization_id", orgId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);
      const roleRows = roles;
      const grants = rolePermissions;
      const assignments = userRoles;
      return {
        roles: roleRows,
        permissions,
        /**
         * role id → permission keys; undefined when the caller cannot
         * read role_permissions (no roles.view), never a false empty list.
         */
        rolePermissions: buildRolePermissions(
          roleRows.map((r) => r.id),
          grants,
          canReadRolePermissions,
        ),
        assignmentCounts: new Map(
          roleRows.map((r) => [r.id, assignments.filter((a) => a.role_id === r.id).length]),
        ),
      };
    },
    staleTime: 30_000,
  });
}

/**
 * invite_member(_org, _full_name, _email, _role_id, _scope_type, _branch_id).
 * The function accepts a null role and organization/branch scopes only;
 * the generated types mark _role_id as required, so a role-less invite is
 * sent through the same call with an explicit null.
 */
type InviteMemberGeneratedArgs = Database["public"]["Functions"]["invite_member"]["Args"];
// The SQL parameters _role_id/_branch_id are nullable (a role-less invite
// sends an explicit null), but the generated Args mark every parameter
// without a default as a required string. This is the honest call shape;
// the single cast at the rpc boundary bridges only that generator gap.
type InviteMemberArgs = Omit<InviteMemberGeneratedArgs, "_role_id" | "_branch_id"> & {
  _role_id: string | null;
  _branch_id: string | null;
};

/**
 * Creates the invited membership only. The browser holds no privileged server key
 * secret and there is no server Auth-invite endpoint yet, so this cannot
 * create the invitee's Auth account or send e-mail — the returned
 * delivery state says so explicitly and the UI must not claim "sent"
 * (docs/invitation-consent-and-delivery.md).
 */
export async function inviteMember(orgId: string, input: InviteInput): Promise<InviteDelivery> {
  const args: InviteMemberArgs = {
    _org: orgId,
    _full_name: stripBidiControls(input.fullName).trim(),
    _email: input.email.trim().toLowerCase(),
    _role_id: input.roleId || null,
    _scope_type: input.scopeType,
    _branch_id: input.scopeType === "branch" ? input.branchId : null,
  };
  const membershipId = unwrap(
    await supabase.rpc("invite_member", args as InviteMemberGeneratedArgs),
  ) as string;
  return { membershipId, authAccount: "not_created_by_app", emailDelivery: "not_sent" };
}

export async function setMembershipStatus(membershipId: string, status: string) {
  unwrap(
    await supabase.rpc("set_membership_status", { _membership: membershipId, _status: status }),
  );
}

// RBAC writes are RPC-only since the 070000 RLS/RBAC closure: direct
// authenticated insert/update/delete on these tables is revoked, and
// each RPC enforces authority ceiling, scope binding, no self/owner
// targeting and server-stamped authorship (the userId arguments below
// are kept for call-site compatibility and are no longer sent).

export async function assignRole(args: {
  orgId: string;
  membershipId: string;
  roleId: string;
  scopeType: string;
  branchId: string | null;
  departmentId: string | null;
}) {
  const assignmentId = unwrap(
    await supabase.rpc("assign_user_role", {
      _org: args.orgId,
      _membership: args.membershipId,
      _role: args.roleId,
      _scope_type: args.scopeType,
      ...(args.scopeType === "branch" && args.branchId ? { _branch: args.branchId } : {}),
      ...(args.scopeType === "department" && args.departmentId
        ? { _department: args.departmentId }
        : {}),
    }),
  ) as string;
  return expectRows(
    unwrap(
      await supabase.from("user_roles").select(USER_ROLE_COLUMNS).eq("id", assignmentId),
    ) as UserRole[],
  )[0] as UserRole;
}

export async function removeRoleAssignment(assignmentId: string) {
  unwrap(await supabase.rpc("remove_user_role", { _assignment: assignmentId }));
}

export async function setBranchAccess(args: {
  orgId: string;
  membershipId: string;
  branchId: string;
  granted: boolean;
  userId: string;
}) {
  unwrap(
    await supabase.rpc(args.granted ? "grant_branch_access" : "revoke_branch_access", {
      _org: args.orgId,
      _membership: args.membershipId,
      _branch: args.branchId,
    }),
  );
}

export async function setDepartmentAccess(args: {
  orgId: string;
  membershipId: string;
  departmentId: string;
  granted: boolean;
  userId: string;
}) {
  unwrap(
    await supabase.rpc(args.granted ? "grant_department_access" : "revoke_department_access", {
      _org: args.orgId,
      _membership: args.membershipId,
      _department: args.departmentId,
    }),
  );
}

export async function addOverride(args: {
  orgId: string;
  membershipId: string;
  permissionKey: string;
  effect: string;
  branchId: string | null;
  userId: string;
}) {
  const overrideId = unwrap(
    await supabase.rpc("set_permission_override", {
      _org: args.orgId,
      _membership: args.membershipId,
      _permission_key: args.permissionKey,
      _effect: args.effect,
      ...(args.branchId ? { _branch: args.branchId } : {}),
    }),
  ) as string;
  return expectRows(
    unwrap(
      await supabase
        .from("user_permission_overrides")
        .select(OVERRIDE_COLUMNS)
        .eq("id", overrideId),
    ) as PermissionOverride[],
  )[0] as PermissionOverride;
}

export async function removeOverride(overrideId: string) {
  unwrap(await supabase.rpc("remove_permission_override", { _override: overrideId }));
}

export async function createRole(orgId: string, _userId: string, input: RoleInput) {
  const roleId = unwrap(
    await supabase.rpc("create_role", {
      _org: orgId,
      _key: input.key.trim().toLowerCase(),
      _name_ar: input.nameAr.trim(),
      _name_en: input.nameEn.trim(),
      ...(input.description.trim() ? { _description: input.description.trim() } : {}),
    }),
  ) as string;
  return expectRows(
    unwrap(await supabase.from("roles").select(ROLE_COLUMNS).eq("id", roleId)) as Role[],
  )[0] as Role;
}

export async function updateRole(roleId: string, input: RoleInput) {
  unwrap(
    await supabase.rpc("update_role", {
      _role: roleId,
      _name_ar: input.nameAr.trim(),
      _name_en: input.nameEn.trim(),
      ...(input.description.trim() ? { _description: input.description.trim() } : {}),
    }),
  );
  return expectRows(
    unwrap(await supabase.from("roles").select(ROLE_COLUMNS).eq("id", roleId)) as Role[],
  )[0] as Role;
}

export async function deleteRole(roleId: string) {
  unwrap(await supabase.rpc("delete_role", { _role: roleId }));
}

export async function setRolePermission(args: {
  roleId: string;
  permissionKey: string;
  granted: boolean;
}) {
  unwrap(
    await supabase.rpc(args.granted ? "add_role_permission" : "remove_role_permission", {
      _role: args.roleId,
      _permission_key: args.permissionKey,
    }),
  );
}

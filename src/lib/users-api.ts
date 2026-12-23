import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { unwrap } from "@/lib/session";
import type { InviteInput, RoleInput } from "@/lib/users";

export type Membership = Tables<"organization_memberships">;
export type Person = Tables<"persons">;
export type Role = Tables<"roles">;
export type Permission = Tables<"permissions">;
export type RolePermission = Tables<"role_permissions">;
export type UserRole = Tables<"user_roles">;
export type PermissionOverride = Tables<"user_permission_overrides">;
export type BranchAccess = Tables<"user_branch_access">;
export type DepartmentAccess = Tables<"user_department_access">;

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
          supabase
            .from("organization_memberships")
            .select("*")
            .eq("organization_id", orgId)
            .order("created_at", { ascending: true }),
          supabase.from("persons").select("*").eq("organization_id", orgId),
          supabase.from("user_roles").select("*").eq("organization_id", orgId),
          supabase.from("user_branch_access").select("*").eq("organization_id", orgId),
          supabase.from("user_department_access").select("*").eq("organization_id", orgId),
          supabase.from("user_permission_overrides").select("*").eq("organization_id", orgId),
        ]);
      const personById = new Map((unwrap(persons) as Person[]).map((p) => [p.id, p]));
      const roles = unwrap(userRoles) as UserRole[];
      const branches = unwrap(branchAccess) as BranchAccess[];
      const departments = unwrap(departmentAccess) as DepartmentAccess[];
      const overrideRows = unwrap(overrides) as PermissionOverride[];
      return (unwrap(memberships) as Membership[]).map((m): MemberRow => {
        const person = personById.get(m.person_id);
        return {
          ...m,
          name: person?.full_name ?? m.invite_email,
          name_en: person?.full_name_en ?? null,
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

export function rolesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "roles"],
    queryFn: async () => {
      const [roles, rolePermissions, permissions, userRoles] = await Promise.all([
        supabase
          .from("roles")
          .select("*")
          .eq("organization_id", orgId)
          .eq("scope", "organization")
          .order("created_at", { ascending: true }),
        supabase.from("role_permissions").select("*").eq("organization_id", orgId),
        supabase
          .from("permissions")
          .select("*")
          .eq("scope", "organization")
          .order("sort_order", { ascending: true }),
        supabase.from("user_roles").select("id, role_id").eq("organization_id", orgId),
      ]);
      const roleRows = unwrap(roles) as Role[];
      const grants = unwrap(rolePermissions) as RolePermission[];
      const assignments = unwrap(userRoles) as Pick<UserRole, "id" | "role_id">[];
      return {
        roles: roleRows,
        permissions: unwrap(permissions) as Permission[],
        /** role id → permission keys, only for roles whose grants were readable. */
        rolePermissions: new Map(
          roleRows.map((r) => [
            r.id,
            grants.filter((g) => g.role_id === r.id).map((g) => g.permission_key),
          ]),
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
export async function inviteMember(orgId: string, input: InviteInput) {
  const args: Record<string, string | null> = {
    _org: orgId,
    _full_name: input.fullName.trim(),
    _email: input.email.trim().toLowerCase(),
    _role_id: input.roleId || null,
    _scope_type: input.scopeType,
    _branch_id: input.scopeType === "branch" ? input.branchId : null,
  };
  return unwrap(
    await supabase.rpc(
      "invite_member",
      args as unknown as { _org: string; _full_name: string; _email: string; _role_id: string },
    ),
  ) as string;
}

export async function setMembershipStatus(membershipId: string, status: string) {
  unwrap(
    await supabase.rpc("set_membership_status", { _membership: membershipId, _status: status }),
  );
}

export async function assignRole(args: {
  orgId: string;
  membershipId: string;
  roleId: string;
  scopeType: string;
  branchId: string | null;
  departmentId: string | null;
}) {
  return expectRows(
    unwrap(
      await supabase
        .from("user_roles")
        .insert({
          organization_id: args.orgId,
          membership_id: args.membershipId,
          role_id: args.roleId,
          scope_type: args.scopeType,
          branch_id: args.scopeType === "branch" ? args.branchId : null,
          department_id: args.scopeType === "department" ? args.departmentId : null,
        })
        .select("*"),
    ) as UserRole[],
  )[0] as UserRole;
}

export async function removeRoleAssignment(assignmentId: string) {
  expectRows(
    unwrap(await supabase.from("user_roles").delete().eq("id", assignmentId).select("id")) as {
      id: string;
    }[],
  );
}

export async function setBranchAccess(args: {
  orgId: string;
  membershipId: string;
  branchId: string;
  granted: boolean;
  userId: string;
}) {
  if (args.granted) {
    expectRows(
      unwrap(
        await supabase
          .from("user_branch_access")
          .insert({
            organization_id: args.orgId,
            membership_id: args.membershipId,
            branch_id: args.branchId,
            granted_by: args.userId,
          })
          .select("*"),
      ) as BranchAccess[],
    );
  } else {
    expectRows(
      unwrap(
        await supabase
          .from("user_branch_access")
          .delete()
          .eq("membership_id", args.membershipId)
          .eq("branch_id", args.branchId)
          .select("*"),
      ) as BranchAccess[],
    );
  }
}

export async function setDepartmentAccess(args: {
  orgId: string;
  membershipId: string;
  departmentId: string;
  granted: boolean;
  userId: string;
}) {
  if (args.granted) {
    expectRows(
      unwrap(
        await supabase
          .from("user_department_access")
          .insert({
            organization_id: args.orgId,
            membership_id: args.membershipId,
            department_id: args.departmentId,
            granted_by: args.userId,
          })
          .select("*"),
      ) as DepartmentAccess[],
    );
  } else {
    expectRows(
      unwrap(
        await supabase
          .from("user_department_access")
          .delete()
          .eq("membership_id", args.membershipId)
          .eq("department_id", args.departmentId)
          .select("*"),
      ) as DepartmentAccess[],
    );
  }
}

export async function addOverride(args: {
  orgId: string;
  membershipId: string;
  permissionKey: string;
  effect: string;
  branchId: string | null;
  userId: string;
}) {
  return expectRows(
    unwrap(
      await supabase
        .from("user_permission_overrides")
        .insert({
          organization_id: args.orgId,
          membership_id: args.membershipId,
          permission_key: args.permissionKey,
          effect: args.effect,
          branch_id: args.branchId,
          created_by: args.userId,
        })
        .select("*"),
    ) as PermissionOverride[],
  )[0] as PermissionOverride;
}

export async function removeOverride(overrideId: string) {
  expectRows(
    unwrap(
      await supabase.from("user_permission_overrides").delete().eq("id", overrideId).select("id"),
    ) as { id: string }[],
  );
}

export async function createRole(orgId: string, userId: string, input: RoleInput) {
  return expectRows(
    unwrap(
      await supabase
        .from("roles")
        .insert({
          organization_id: orgId,
          scope: "organization",
          key: input.key.trim().toLowerCase(),
          name_ar: input.nameAr.trim(),
          name_en: input.nameEn.trim(),
          description: input.description.trim() || null,
          created_by: userId,
        })
        .select("*"),
    ) as Role[],
  )[0] as Role;
}

export async function updateRole(roleId: string, input: RoleInput) {
  return expectRows(
    unwrap(
      await supabase
        .from("roles")
        .update({
          name_ar: input.nameAr.trim(),
          name_en: input.nameEn.trim(),
          description: input.description.trim() || null,
        })
        .eq("id", roleId)
        .select("*"),
    ) as Role[],
  )[0] as Role;
}

export async function deleteRole(roleId: string) {
  expectRows(
    unwrap(await supabase.from("roles").delete().eq("id", roleId).select("id")) as {
      id: string;
    }[],
  );
}

export async function setRolePermission(args: {
  roleId: string;
  permissionKey: string;
  granted: boolean;
}) {
  if (args.granted) {
    expectRows(
      unwrap(
        await supabase
          .from("role_permissions")
          .insert({ role_id: args.roleId, permission_key: args.permissionKey })
          .select("*"),
      ) as RolePermission[],
    );
  } else {
    expectRows(
      unwrap(
        await supabase
          .from("role_permissions")
          .delete()
          .eq("role_id", args.roleId)
          .eq("permission_key", args.permissionKey)
          .select("*"),
      ) as RolePermission[],
    );
  }
}

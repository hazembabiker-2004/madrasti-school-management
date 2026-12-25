import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

import type { PermRow } from "@/lib/org";
import {
  activeOwnerCount,
  buildRolePermissions,
  canAssignRole,
  canCreateRole,
  canDeleteRole,
  canEditRole,
  canGrantPermission,
  canInvite,
  canManageAccess,
  canManageOverride,
  canRemoveOverride,
  canRemoveRoleAssignment,
  canRevokePermission,
  canSetMemberStatus,
  filterMembers,
  groupPermissions,
  memberStatusVariant,
  roleWithinAuthority,
  suggestRoleKey,
  validateInvite,
  validateRole,
  type MemberLike,
} from "@/lib/users";

// Owner-like caller: everything organization-wide.
const ownerRows: PermRow[] = [
  "users.view",
  "users.create",
  "users.suspend",
  "users.assign_roles",
  "roles.view",
  "roles.create",
  "roles.update",
  "roles.delete",
  "roles.assign_permissions",
  "permissions.manage",
  "branches.view",
].map((key) => ({ permission_key: key, org_wide: true, branch_ids: ["b1", "b2"] }));

// Branch manager: assign_roles and users.view only inside branch b1.
const branchRows: PermRow[] = [
  { permission_key: "users.view", org_wide: false, branch_ids: ["b1"] },
  { permission_key: "users.assign_roles", org_wide: false, branch_ids: ["b1"] },
  { permission_key: "branches.view", org_wide: false, branch_ids: ["b1"] },
];

const ownerRole = { id: "r-owner", key: "owner", is_system: true, scope: "organization" };
const customRole = { id: "r-custom", key: "custom", is_system: false, scope: "organization" };
const rolePermissions = new Map<string, string[]>([
  ["r-owner", ["users.view", "users.create", "roles.delete"]],
  ["r-custom", ["users.view"]],
  ["r-branch", ["branches.view"]],
]);

function member(partial: Partial<MemberLike>): MemberLike {
  return {
    id: "m1",
    status: "active",
    user_id: "u1",
    invite_email: "a@school.edu",
    name: "أحمد",
    roles: [],
    ...partial,
  };
}

// Pages split for the file-size standard (docs/clean-code-standard.md)
// keep their container in the route and move tabs/dialogs to
// src/components/org/<page>/; source assertions read both together so
// they keep pinning the whole page surface, wherever a chunk now lives.
const SPLIT_PAGES = new Set([
  "academics",
  "attendance",
  "fees",
  "grades",
  "registration",
  "students",
  "timetable",
  "users",
]);
const readPageSource = (path: string): string => {
  const base = readFileSync(path, "utf8");
  const page = /^src\/routes\/org\/(\w+)\.tsx$/.exec(path)?.[1];
  if (!page || !SPLIT_PAGES.has(page)) return base;
  const dir = `src/components/org/${page}`;
  const parts = readdirSync(dir)
    .sort()
    .map((name) => readFileSync(`${dir}/${name}`, "utf8"));
  return [base, ...parts].join("\n");
};

describe("role authority mirrors role_within_authority", () => {
  it("requires every role permission at the same scope", () => {
    expect(roleWithinAuthority(ownerRows, ["users.view", "roles.delete"], null)).toBe(true);
    expect(roleWithinAuthority(branchRows, ["branches.view"], "b1")).toBe(true);
    expect(roleWithinAuthority(branchRows, ["branches.view"], "b2")).toBe(false);
    expect(roleWithinAuthority(branchRows, ["branches.view"], null)).toBe(false);
    expect(roleWithinAuthority(ownerRows, undefined, null)).toBe(false);
  });

  it("assigning needs users.assign_roles plus authority; department scope needs org-wide", () => {
    expect(canAssignRole(ownerRows, ["users.view"], "organization", null)).toBe(true);
    expect(canAssignRole(branchRows, ["branches.view"], "branch", "b1")).toBe(true);
    expect(canAssignRole(branchRows, ["branches.view"], "branch", "b2")).toBe(false);
    expect(canAssignRole(branchRows, ["branches.view"], "branch", null)).toBe(false);
    expect(canAssignRole(branchRows, ["branches.view"], "department", null)).toBe(false);
    expect(canAssignRole(ownerRows, ["users.view"], "department", null)).toBe(true);
    expect(canAssignRole(ownerRows, ["platform.organizations.view"], "organization", null)).toBe(
      false,
    );
  });

  it("unreadable role grants are undefined, never a false empty list", () => {
    const grants = [{ role_id: "r-custom", permission_key: "users.view" }];
    const readable = buildRolePermissions(["r-custom", "r-empty"], grants, true);
    expect(readable.get("r-custom")).toEqual(["users.view"]);
    expect(readable.get("r-empty")).toEqual([]);
    const unreadable = buildRolePermissions(["r-custom", "r-empty"], grants, false);
    expect(unreadable.get("r-custom")).toBeUndefined();
    expect(unreadable.get("r-empty")).toBeUndefined();
    // No assignment or suspension is offered on unreadable authority,
    // even for a caller holding every permission org-wide.
    expect(canAssignRole(ownerRows, unreadable.get("r-empty"), "organization", null)).toBe(false);
    expect(
      canSetMemberStatus({
        rows: ownerRows,
        member: member({
          id: "m-plain",
          roles: [
            {
              role_id: "r-empty",
              scope_type: "organization",
              branch_id: null,
              department_id: null,
            },
          ],
        }),
        nextStatus: "suspended",
        selfMembershipId: "m-self",
        ownerRoleIds: new Set(["r-owner"]),
        ownerCount: 1,
        rolePermissions: unreadable,
      }),
    ).toBe(false);
  });
});

describe("membership status mirrors set_membership_status", () => {
  const ownerMember = member({
    id: "m-owner",
    roles: [
      { role_id: "r-owner", scope_type: "organization", branch_id: null, department_id: null },
    ],
  });
  const plain = member({ id: "m-plain" });
  const base = {
    rows: ownerRows,
    selfMembershipId: "m-self",
    ownerRoleIds: new Set(["r-owner"]),
    rolePermissions,
  };

  it("counts only active/invited owners", () => {
    expect(
      activeOwnerCount(
        [ownerMember, { ...ownerMember, id: "m2", status: "invited" }, plain],
        new Set(["r-owner"]),
      ),
    ).toBe(2);
    expect(activeOwnerCount([{ ...ownerMember, status: "suspended" }], new Set(["r-owner"]))).toBe(
      0,
    );
  });

  it("protects the last owner and oneself, allows ordinary changes", () => {
    expect(
      canSetMemberStatus({ ...base, member: ownerMember, nextStatus: "suspended", ownerCount: 1 }),
    ).toBe(false);
    expect(
      canSetMemberStatus({ ...base, member: ownerMember, nextStatus: "archived", ownerCount: 2 }),
    ).toBe(true);
    expect(
      canSetMemberStatus({
        ...base,
        member: member({ id: "m-self" }),
        nextStatus: "suspended",
        ownerCount: 2,
      }),
    ).toBe(false);
    expect(
      canSetMemberStatus({ ...base, member: plain, nextStatus: "suspended", ownerCount: 1 }),
    ).toBe(true);
    expect(
      canSetMemberStatus({ ...base, member: plain, nextStatus: "active", ownerCount: 1 }),
    ).toBe(false);
    expect(
      canSetMemberStatus({
        ...base,
        rows: branchRows,
        member: plain,
        nextStatus: "suspended",
        ownerCount: 1,
      }),
    ).toBe(false);
  });

  it("removing the last owner assignment is refused", () => {
    const assignment = {
      role_id: "r-owner",
      scope_type: "organization",
      branch_id: null,
      department_id: null,
    };
    expect(
      canRemoveRoleAssignment({
        rows: ownerRows,
        assignment,
        rolePermissionKeys: rolePermissions.get("r-owner"),
        ownerRoleIds: new Set(["r-owner"]),
        ownerAssignmentCount: 1,
      }),
    ).toBe(false);
    expect(
      canRemoveRoleAssignment({
        rows: ownerRows,
        assignment,
        rolePermissionKeys: rolePermissions.get("r-owner"),
        ownerRoleIds: new Set(["r-owner"]),
        ownerAssignmentCount: 2,
      }),
    ).toBe(true);
  });
});

describe("role management mirrors roles/role_permissions policies", () => {
  it("system roles are never editable, deletable or re-permissioned", () => {
    expect(canCreateRole(ownerRows)).toBe(true);
    expect(canCreateRole(branchRows)).toBe(false);
    expect(canEditRole(ownerRows, customRole)).toBe(true);
    expect(canEditRole(ownerRows, ownerRole)).toBe(false);
    expect(canDeleteRole(ownerRows, customRole, 0)).toBe(true);
    expect(canDeleteRole(ownerRows, customRole, 3)).toBe(false);
    expect(canDeleteRole(ownerRows, ownerRole, 0)).toBe(false);
    expect(canGrantPermission(ownerRows, customRole, "users.view")).toBe(true);
    expect(canGrantPermission(ownerRows, customRole, "organizations.manage")).toBe(false);
    expect(canGrantPermission(ownerRows, ownerRole, "users.view")).toBe(false);
    expect(canRevokePermission(ownerRows, customRole)).toBe(true);
    expect(canRevokePermission(branchRows, customRole)).toBe(false);
  });

  it("invite and access grants need org-wide permissions", () => {
    const target = { membershipId: "m1", selfMembershipId: "m-self", targetIsOwner: false };
    expect(canInvite(ownerRows)).toBe(true);
    expect(canInvite(branchRows)).toBe(false);
    expect(canManageAccess(ownerRows, target)).toBe(true);
    expect(canManageAccess(branchRows, target)).toBe(false);
    // Never on oneself, never on an owner.
    expect(canManageAccess(ownerRows, { ...target, membershipId: "m-self" })).toBe(false);
    expect(canManageAccess(ownerRows, { ...target, targetIsOwner: true })).toBe(false);
  });

  it("overrides: never on oneself, grants only for held permissions", () => {
    const base = {
      rows: ownerRows,
      membershipId: "m1",
      selfMembershipId: "m-self",
      targetIsOwner: false,
      permissionKey: "users.view",
      branchId: null,
    };
    expect(canManageOverride({ ...base, effect: "grant" })).toBe(true);
    expect(canManageOverride({ ...base, effect: "deny" })).toBe(true);
    expect(canManageOverride({ ...base, membershipId: "m-self", effect: "deny" })).toBe(false);
    expect(
      canManageOverride({ ...base, effect: "grant", permissionKey: "organizations.manage" }),
    ).toBe(false);
    expect(canManageOverride({ ...base, rows: branchRows, effect: "deny" })).toBe(false);
    // A deny is never offered against an owner; removing any override
    // from an owner is refused too.
    expect(canManageOverride({ ...base, targetIsOwner: true, effect: "deny" })).toBe(false);
    expect(canRemoveOverride({ ...base, targetIsOwner: true, effect: "deny" })).toBe(false);
    expect(canRemoveOverride({ ...base, targetIsOwner: true, effect: "grant" })).toBe(false);
    expect(canRemoveOverride({ ...base, effect: "deny" })).toBe(true);
    expect(canRemoveOverride({ ...base, membershipId: "m-self", effect: "grant" })).toBe(false);
  });
});

describe("invite and role form validation mirrors database checks", () => {
  it("validates invite name, email and scope/branch pairing", () => {
    expect(
      validateInvite({
        fullName: "سارة خالد",
        email: "sara@school.edu",
        roleId: "",
        scopeType: "organization",
        branchId: "",
      }),
    ).toEqual({});
    expect(
      validateInvite({
        fullName: "س",
        email: "not-an-email",
        roleId: "r1",
        scopeType: "branch",
        branchId: "",
      }),
    ).toEqual({ fullName: "name", email: "email", branchId: "branchRequired" });
    expect(
      validateInvite({
        fullName: "سارة خالد",
        email: "sara@school.edu",
        roleId: "",
        scopeType: "department",
        branchId: "b1",
      }).scopeType,
    ).toBe("scope");
  });

  it("validates role key shape, uniqueness and names", () => {
    expect(suggestRoleKey("Head of Department!")).toBe("head_of_department");
    expect(
      validateRole({ key: "head_teacher", nameAr: "وكيل", nameEn: "Deputy", description: "" }, []),
    ).toEqual({});
    expect(
      validateRole({ key: "Bad Key", nameAr: "و", nameEn: "D", description: "x".repeat(301) }, []),
    ).toEqual({ key: "key", nameAr: "name", nameEn: "name", description: "tooLong" });
    expect(
      validateRole({ key: "admin", nameAr: "مدير", nameEn: "Admin", description: "" }, ["admin"])
        .key,
    ).toBe("keyTaken");
  });
});

describe("member filtering and permission grouping", () => {
  it("filters by status and name/email search", () => {
    const members = [
      member({ id: "1", name: "أحمد علي", invite_email: "ahmed@school.edu", status: "active" }),
      member({ id: "2", name: "سارة", invite_email: "sara@school.edu", status: "invited" }),
    ];
    expect(filterMembers(members, "sara", "all").map((m) => m.id)).toEqual(["2"]);
    expect(filterMembers(members, "", "active").map((m) => m.id)).toEqual(["1"]);
    expect(filterMembers(members, "أحمد", "invited")).toEqual([]);
    expect(memberStatusVariant("suspended")).toBe("destructive");
  });

  it("groups permissions by module in catalogue order", () => {
    const groups = groupPermissions([
      { key: "roles.view", module: "roles", sort_order: 50 },
      { key: "users.view", module: "users", sort_order: 40 },
      { key: "users.create", module: "users", sort_order: 41 },
    ]);
    expect(groups.map((g) => g.module)).toEqual(["users", "roles"]);
    expect(groups[0]?.permissions.map((p) => p.key)).toEqual(["users.view", "users.create"]);
  });
});

describe("permission module labels (FE-G2-10)", () => {
  it("covers every seeded catalogue module in Arabic and English", () => {
    const modules = new Set<string>();
    for (const file of readdirSync("supabase/migrations")) {
      const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
      for (const block of sql.split("insert into public.permissions").slice(1)) {
        const rows = block.split("on conflict")[0] ?? "";
        for (const match of rows.matchAll(/\('[a-z_.]+','([a-z_]+)',/g)) {
          modules.add(match[1] as string);
        }
      }
    }
    expect(modules.size).toBe(20);
    expect(Object.keys(ar.users.module).sort()).toEqual([...modules].sort());
    expect(Object.keys(en.users.module).sort()).toEqual([...modules].sort());
    for (const label of Object.values(ar.users.module)) expect(label).not.toMatch(/^[a-z_]+$/);
  });

  it("users retry refetches branches and departments too (FE-G2-08)", () => {
    const page = readPageSource("src/routes/org/users.tsx");
    const retry = page.split("onRetry={() => {")[1]?.split("}}")[0] ?? "";
    expect(retry).toContain("members.refetch()");
    expect(retry).toContain("rolesData.refetch()");
    expect(retry).toContain("branches.refetch()");
    expect(retry).toContain("departments.refetch()");
  });

  it("invite/role/branding forms clear a field error when it changes (FE-G1-05)", () => {
    for (const file of ["src/routes/org/users.tsx", "src/routes/org/roles.tsx"]) {
      expect(readPageSource(file)).toContain("delete next[key]");
    }
    const branding = readFileSync("src/routes/org/branding.tsx", "utf8");
    expect(branding).toContain("delete next.primaryColor");
    expect(branding).toContain("delete next.accentColor");
    expect(branding).not.toContain("text-white");
  });

  it("subscription shows past_due once, not a duplicated badge (FE-G2-04)", () => {
    const page = readFileSync("src/routes/org/subscription.tsx", "utf8");
    expect(page).not.toContain('t("subscription.status.past_due")');
    expect(page.match(/<SubscriptionBadge status=\{current\.status\} \/>/g)).toHaveLength(1);
  });
});

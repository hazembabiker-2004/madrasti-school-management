import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorKey } from "@/lib/errors";
import {
  canAssignRole,
  canManageAccess,
  canManageOverride,
  canRemoveOverride,
  canRemoveRoleAssignment,
  isOwner,
  type RoleScope,
} from "@/lib/users";
import {
  addOverride,
  assignRole,
  removeOverride,
  removeRoleAssignment,
  setBranchAccess,
  setDepartmentAccess,
  type MemberRow,
  type Role,
} from "@/lib/users-api";

export function ManageDialog({
  open,
  member,
  orgId,
  selfMembershipId,
  userId,
  permRows,
  roles,
  rolePermissions,
  permissions,
  branches,
  departments,
  ownerRoleIds,
  ownerAssignmentCount,
  roleName,
  onClose,
  onChanged,
  onError,
}: {
  open: boolean;
  member: MemberRow | null;
  orgId: string;
  selfMembershipId: string;
  userId: string;
  permRows: Parameters<typeof canAssignRole>[0];
  roles: Role[];
  rolePermissions: ReadonlyMap<string, string[] | undefined>;
  permissions: { key: string; name_ar: string; name_en: string }[];
  branches: { id: string; name: string; status: string }[];
  departments: { id: string; name: string; branch_id: string | null; status: string }[];
  ownerRoleIds: ReadonlySet<string>;
  ownerAssignmentCount: number;
  roleName: (role: Role) => string;
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [roleId, setRoleId] = useState("");
  const [scope, setScope] = useState<RoleScope>("organization");
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [overrideKey, setOverrideKey] = useState("");
  const [overrideEffect, setOverrideEffect] = useState("grant");
  const [overrideBranch, setOverrideBranch] = useState("");
  const [pending, setPending] = useState(false);

  if (!member) return null;
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? "";
  const departmentName = (id: string | null) => departments.find((d) => d.id === id)?.name ?? "";
  const assignAllowed =
    roleId !== "" &&
    canAssignRole(
      permRows,
      rolePermissions.get(roleId),
      scope,
      scope === "branch" ? branchId || null : null,
    ) &&
    (scope !== "department" || departmentId !== "");
  const targetIsOwner = isOwner(member, ownerRoleIds);
  const accessAllowed = canManageAccess(permRows, {
    membershipId: member.id,
    selfMembershipId,
    targetIsOwner,
  });
  const overrideAllowed =
    overrideKey !== "" &&
    canManageOverride({
      rows: permRows,
      membershipId: member.id,
      selfMembershipId,
      targetIsOwner,
      effect: overrideEffect,
      permissionKey: overrideKey,
      branchId: overrideBranch || null,
    });

  async function run(action: () => Promise<void>, message: string) {
    setPending(true);
    try {
      await action();
      await onChanged(message);
    } catch (error) {
      onError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("users.manageTitle")} — {member.name}
          </DialogTitle>
          <DialogDescription dir="ltr">{member.invite_email}</DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <section className="space-y-3">
            <h3 className="font-semibold">{t("users.sectionRoles")}</h3>
            {member.roles.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("users.noRoles")}</p>
            ) : (
              <ul className="space-y-2">
                {member.roles.map((assignment) => {
                  const role = roleById.get(assignment.role_id);
                  const removable = canRemoveRoleAssignment({
                    rows: permRows,
                    assignment,
                    rolePermissionKeys: rolePermissions.get(assignment.role_id),
                    ownerRoleIds,
                    ownerAssignmentCount,
                  });
                  return (
                    <li
                      key={assignment.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
                    >
                      <span className="font-medium">
                        {role ? roleName(role) : assignment.role_id}
                      </span>
                      <Badge variant="secondary">
                        {assignment.scope_type === "organization"
                          ? t("users.scopeOrganization")
                          : assignment.scope_type === "branch"
                            ? `${t("users.scopeBranch")}: ${branchName(assignment.branch_id)}`
                            : `${t("users.scopeDepartment")}: ${departmentName(assignment.department_id)}`}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ms-auto"
                        disabled={pending || !removable}
                        title={
                          ownerRoleIds.has(assignment.role_id) && ownerAssignmentCount <= 1
                            ? t("users.lastOwnerHint")
                            : undefined
                        }
                        onClick={() =>
                          void run(
                            () => removeRoleAssignment(assignment.id),
                            t("users.roleRemoved"),
                          )
                        }
                      >
                        {t("users.removeRole")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="assign-role">{t("users.role")}</Label>
                <Select value={roleId} onValueChange={setRoleId}>
                  <SelectTrigger id="assign-role" className="w-full">
                    <SelectValue placeholder={t("users.role")} />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        {roleName(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="assign-scope">{t("users.scope")}</Label>
                <Select value={scope} onValueChange={(v) => setScope(v as RoleScope)}>
                  <SelectTrigger id="assign-scope" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="organization">{t("users.scopeOrganization")}</SelectItem>
                    <SelectItem value="branch">{t("users.scopeBranch")}</SelectItem>
                    <SelectItem value="department">{t("users.scopeDepartment")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {scope === "branch" ? (
                <div className="space-y-2">
                  <Label htmlFor="assign-branch">{t("users.branch")}</Label>
                  <Select value={branchId} onValueChange={setBranchId}>
                    <SelectTrigger id="assign-branch" className="w-full">
                      <SelectValue placeholder={t("users.chooseBranch")} />
                    </SelectTrigger>
                    <SelectContent>
                      {branches
                        .filter((b) => b.status === "active")
                        .map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              {scope === "department" ? (
                <div className="space-y-2">
                  <Label htmlFor="assign-department">{t("users.department")}</Label>
                  <Select value={departmentId} onValueChange={setDepartmentId}>
                    <SelectTrigger id="assign-department" className="w-full">
                      <SelectValue placeholder={t("users.chooseDepartment")} />
                    </SelectTrigger>
                    <SelectContent>
                      {departments
                        .filter((d) => d.status === "active")
                        .map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.name}
                            {d.branch_id ? ` · ${branchName(d.branch_id)}` : ""}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
            </div>
            {roleId && !assignAllowed ? (
              <p className="text-sm text-destructive">{t("users.roleExceeds")}</p>
            ) : null}
            <Button
              disabled={pending || !assignAllowed}
              onClick={() =>
                void run(
                  () =>
                    assignRole({
                      orgId,
                      membershipId: member.id,
                      roleId,
                      scopeType: scope,
                      branchId: branchId || null,
                      departmentId: departmentId || null,
                    }).then(() => undefined),
                  t("users.roleAssigned"),
                )
              }
            >
              {t("users.assignRole")}
            </Button>
          </section>

          <section className="space-y-3">
            <h3 className="font-semibold">{t("users.sectionAccess")}</h3>
            <p className="text-sm text-muted-foreground">{t("users.accessHint")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="space-y-2" disabled={!accessAllowed || pending}>
                <legend className="text-sm font-medium">{t("users.branch")}</legend>
                {branches
                  .filter((b) => b.status === "active")
                  .map((b) => (
                    <label key={b.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={member.branchAccess.includes(b.id)}
                        onCheckedChange={(checked) =>
                          void run(
                            () =>
                              setBranchAccess({
                                orgId,
                                membershipId: member.id,
                                branchId: b.id,
                                granted: checked === true,
                                userId,
                              }),
                            t("users.accessSaved"),
                          )
                        }
                      />
                      {b.name}
                    </label>
                  ))}
              </fieldset>
              <fieldset className="space-y-2" disabled={!accessAllowed || pending}>
                <legend className="text-sm font-medium">{t("users.department")}</legend>
                {departments
                  .filter((d) => d.status === "active")
                  .map((d) => (
                    <label key={d.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={member.departmentAccess.includes(d.id)}
                        onCheckedChange={(checked) =>
                          void run(
                            () =>
                              setDepartmentAccess({
                                orgId,
                                membershipId: member.id,
                                departmentId: d.id,
                                granted: checked === true,
                                userId,
                              }),
                            t("users.accessSaved"),
                          )
                        }
                      />
                      {d.name}
                    </label>
                  ))}
              </fieldset>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="font-semibold">{t("users.sectionOverrides")}</h3>
            <p className="text-sm text-muted-foreground">{t("users.overridesHint")}</p>
            {member.overrides.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("users.noOverrides")}</p>
            ) : (
              <ul className="space-y-2">
                {member.overrides.map((override) => {
                  const permission = permissions.find((p) => p.key === override.permission_key);
                  return (
                    <li
                      key={override.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
                    >
                      <Badge variant={override.effect === "grant" ? "default" : "destructive"}>
                        {t(override.effect === "grant" ? "users.effectGrant" : "users.effectDeny")}
                      </Badge>
                      <span className="text-sm">
                        {permission
                          ? i18n.language === "en"
                            ? permission.name_en
                            : permission.name_ar
                          : override.permission_key}
                        {override.branch_id ? ` · ${branchName(override.branch_id)}` : ""}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ms-auto"
                        disabled={
                          pending ||
                          !canRemoveOverride({
                            rows: permRows,
                            membershipId: member.id,
                            selfMembershipId,
                            targetIsOwner,
                            effect: override.effect,
                            permissionKey: override.permission_key,
                            branchId: override.branch_id,
                          })
                        }
                        onClick={() =>
                          void run(() => removeOverride(override.id), t("users.overrideRemoved"))
                        }
                      >
                        {t("users.removeRole")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="override-permission">{t("users.overridePermission")}</Label>
                <Select value={overrideKey} onValueChange={setOverrideKey}>
                  <SelectTrigger id="override-permission" className="w-full">
                    <SelectValue placeholder={t("users.overridePermission")} />
                  </SelectTrigger>
                  <SelectContent>
                    {permissions.map((p) => (
                      <SelectItem key={p.key} value={p.key}>
                        {i18n.language === "en" ? p.name_en : p.name_ar}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="override-effect">{t("users.overrideEffect")}</Label>
                <Select value={overrideEffect} onValueChange={setOverrideEffect}>
                  <SelectTrigger id="override-effect" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="grant">{t("users.effectGrant")}</SelectItem>
                    <SelectItem value="deny">{t("users.effectDeny")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="override-branch">{t("users.overrideBranch")}</Label>
                <Select
                  value={overrideBranch || "none"}
                  onValueChange={(v) => setOverrideBranch(v === "none" ? "" : v)}
                >
                  <SelectTrigger id="override-branch" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("users.scopeOrganization")}</SelectItem>
                    {branches
                      .filter((b) => b.status === "active")
                      .map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Button
              variant="outline"
              disabled={pending || !overrideAllowed}
              onClick={() =>
                void run(
                  () =>
                    addOverride({
                      orgId,
                      membershipId: member.id,
                      permissionKey: overrideKey,
                      effect: overrideEffect,
                      branchId: overrideBranch || null,
                      userId,
                    }).then(() => undefined),
                  t("users.overrideAdded"),
                )
              }
            >
              {t("users.addOverride")}
            </Button>
          </section>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t("users.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

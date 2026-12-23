import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Pencil, Plus, Power, Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { FieldError } from "@/components/platform/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorKey } from "@/lib/errors";
import { ORG_PERMS } from "@/lib/org";
import { branchesOptions, departmentsOptions } from "@/lib/org-api";
import { PAGE_SIZE, useCtx, useOrgPerms, type Membership } from "@/lib/session";
import {
  activeOwnerCount,
  canAssignRole,
  canInvite,
  canManageAccess,
  canManageOverride,
  canRemoveRoleAssignment,
  canSetMemberStatus,
  filterMembers,
  holdsAny,
  isOwner,
  memberStatusVariant,
  validateInvite,
  MEMBER_STATUSES,
  type InviteErrors,
  type InviteInput,
  type RoleScope,
} from "@/lib/users";
import {
  addOverride,
  assignRole,
  inviteMember,
  membersOptions,
  removeOverride,
  removeRoleAssignment,
  rolesOptions,
  setBranchAccess,
  setDepartmentAccess,
  setMembershipStatus,
  type MemberRow,
  type Role,
} from "@/lib/users-api";

export const Route = createFileRoute("/org/users")({
  head: () => ({ meta: [{ title: "المستخدمون | مدرستي" }] }),
  component: UsersPage,
});

function UsersPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg title={t("users.title")} subtitle={t("users.subtitle")} perm={ORG_PERMS.usersView}>
      {(orgId, membership) => <Users orgId={orgId} membership={membership} />}
    </RequireOrg>
  );
}

function MemberStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const known = (MEMBER_STATUSES as readonly string[]).includes(status);
  return (
    <Badge variant={memberStatusVariant(status)}>
      {known ? t(`users.memberStatus.${status}`) : status}
    </Badge>
  );
}

function Users({ orgId, membership }: { orgId: string; membership: Membership }) {
  const { t, i18n } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const members = useQuery(membersOptions(orgId));
  const rolesData = useQuery(rolesOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const departments = useQuery(departmentsOptions(orgId));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [inviting, setInviting] = useState(false);
  const [managing, setManaging] = useState<MemberRow | null>(null);
  const [confirm, setConfirm] = useState<{ member: MemberRow; next: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const roles = useMemo(() => rolesData.data?.roles ?? [], [rolesData.data]);
  const rolePermissions = rolesData.data?.rolePermissions ?? new Map<string, string[]>();
  const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const ownerRoleIds = useMemo(
    () => new Set(roles.filter((r) => r.key === "owner").map((r) => r.id)),
    [roles],
  );
  const allMembers = useMemo(() => members.data ?? [], [members.data]);
  const ownerCount = activeOwnerCount(allMembers, ownerRoleIds);
  const filtered = useMemo(
    () => filterMembers(allMembers, query, status),
    [allMembers, query, status],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const roleName = (role: Role) => (i18n.language === "en" ? role.name_en : role.name_ar);
  const canSeeRoles = holdsAny(perms.rows, ORG_PERMS.rolesView);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "members"] }),
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "roles"] }),
    ]);
  };

  const statusMutation = useMutation({
    mutationFn: (args: { member: MemberRow; next: string }) =>
      setMembershipStatus(args.member.id, args.next),
    onSuccess: async () => {
      setConfirm(null);
      setNotice(t("users.statusDone"));
      await invalidate();
    },
    onError: (error) => {
      setConfirm(null);
      setActionError(t(errorKey(error)));
    },
  });

  const canStatus = (member: MemberRow, next: string) =>
    canSetMemberStatus({
      rows: perms.rows,
      member,
      nextStatus: next,
      selfMembershipId: membership.membership_id,
      ownerRoleIds,
      ownerCount,
      rolePermissions,
    });

  const loading =
    members.isLoading || rolesData.isLoading || branches.isLoading || departments.isLoading;
  const loadError = members.isError || rolesData.isError || branches.isError || departments.isError;

  return (
    <div className="space-y-5">
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {actionError ? (
        <Alert variant="destructive">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}
      {!canSeeRoles && !perms.loading ? (
        <Alert>
          <AlertDescription>{t("users.rolesReadOnlyHint")}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 rounded-3xl border bg-card p-3 shadow-[var(--shadow-card)]">
        <div className="relative min-w-56 flex-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder={t("users.searchMembers")}
            aria-label={t("users.searchMembers")}
            className="h-11 rounded-2xl ps-9"
          />
        </div>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-11 w-44 rounded-2xl" aria-label={t("users.colStatus")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("users.allStatuses")}</SelectItem>
            {MEMBER_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`users.memberStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canInvite(perms.rows) ? (
          <Button className="ms-auto min-h-11" onClick={() => setInviting(true)}>
            <Plus className="size-4" aria-hidden />
            {t("users.invite")}
          </Button>
        ) : null}
      </div>

      {loading || perms.loading ? (
        <LoadingState />
      ) : loadError ? (
        <ErrorState
          title={t("users.listError")}
          onRetry={() => {
            void members.refetch();
            void rolesData.refetch();
          }}
        />
      ) : filtered.length === 0 ? (
        query || status !== "all" ? (
          <EmptyState title={t("users.emptySearch")} hint={t("users.emptySearchHint")} />
        ) : (
          <EmptyState
            title={t("users.emptyMembers")}
            hint={t("users.emptyMembersHint")}
            action={
              canInvite(perms.rows) ? (
                <Button className="min-h-11" onClick={() => setInviting(true)}>
                  {t("users.invite")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("users.resultsCount", { count: filtered.length })}
          </p>
          {/* Cap the Table wrapper (the actual scroll container) so the sticky header sticks. */}
          <div className="overflow-hidden rounded-3xl border bg-card shadow-[var(--shadow-card)] [&>div]:max-h-[70dvh]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
                <TableRow>
                  <TableHead>{t("users.colMember")}</TableHead>
                  <TableHead>{t("users.colStatus")}</TableHead>
                  <TableHead>{t("users.colRoles")}</TableHead>
                  <TableHead>{t("users.colAccess")}</TableHead>
                  <TableHead>{t("users.colActions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((member) => {
                  const self = member.id === membership.membership_id;
                  const lastOwner =
                    isOwner(member, ownerRoleIds) &&
                    (member.status === "active" || member.status === "invited") &&
                    ownerCount <= 1;
                  return (
                    <TableRow key={member.id}>
                      <TableCell>
                        <span className="flex items-center gap-2">
                          <span
                            aria-hidden
                            className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-bold text-primary"
                          >
                            {Array.from(member.name.trim())[0] ?? "؟"}
                          </span>
                          <span className="font-semibold">
                            {member.name.trim() || t("users.unnamedMember")}
                          </span>
                        </span>
                        <span className="block text-xs text-muted-foreground" dir="ltr">
                          {member.invite_email}
                        </span>
                      </TableCell>
                      <TableCell>
                        <MemberStatusBadge status={member.status} />
                      </TableCell>
                      <TableCell>
                        {member.roles.length === 0 ? (
                          <span className="text-sm text-muted-foreground">
                            {t("users.noRoles")}
                          </span>
                        ) : (
                          <span className="flex flex-wrap gap-1">
                            {member.roles.map((assignment) => {
                              const role = roleById.get(assignment.role_id);
                              return (
                                <Badge key={assignment.id} variant="secondary">
                                  {role ? roleName(role) : assignment.role_id}
                                  {assignment.scope_type !== "organization"
                                    ? ` · ${t(`users.scope${assignment.scope_type === "branch" ? "Branch" : "Department"}`)}`
                                    : ""}
                                </Badge>
                              );
                            })}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-muted-foreground">
                          {member.branchAccess.length === 0 && member.departmentAccess.length === 0
                            ? t("users.orgWideAccess")
                            : [
                                member.branchAccess.length
                                  ? t("users.branchesCount", { count: member.branchAccess.length })
                                  : null,
                                member.departmentAccess.length
                                  ? t("users.departmentsCount", {
                                      count: member.departmentAccess.length,
                                    })
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11 min-w-11"
                            onClick={() => setManaging(member)}
                          >
                            <Pencil className="size-4" aria-hidden />
                            {t("users.manage")}
                          </Button>
                          {member.status === "active" || member.status === "invited" ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="min-h-11 min-w-11"
                              disabled={!canStatus(member, "suspended")}
                              aria-label={
                                self
                                  ? `${t("users.suspend")} — ${t("users.selfHint")}`
                                  : lastOwner
                                    ? `${t("users.suspend")} — ${t("users.lastOwnerHint")}`
                                    : undefined
                              }
                              title={
                                self
                                  ? t("users.selfHint")
                                  : lastOwner
                                    ? t("users.lastOwnerHint")
                                    : undefined
                              }
                              onClick={() => setConfirm({ member, next: "suspended" })}
                            >
                              <Power className="size-4" aria-hidden />
                              {t("users.suspend")}
                            </Button>
                          ) : null}
                          {member.status === "suspended" || member.status === "archived" ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="min-h-11 min-w-11"
                              disabled={!canStatus(member, "active")}
                              aria-label={
                                self
                                  ? `${t("users.reactivate")} — ${t("users.selfHint")}`
                                  : undefined
                              }
                              title={self ? t("users.selfHint") : undefined}
                              onClick={() => setConfirm({ member, next: "active" })}
                            >
                              <Power className="size-4" aria-hidden />
                              {t("users.reactivate")}
                            </Button>
                          ) : null}
                          {member.status !== "archived" ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="min-h-11 min-w-11"
                              disabled={!canStatus(member, "archived")}
                              aria-label={
                                self
                                  ? `${t("users.archive")} — ${t("users.selfHint")}`
                                  : lastOwner
                                    ? `${t("users.archive")} — ${t("users.lastOwnerHint")}`
                                    : undefined
                              }
                              title={
                                self
                                  ? t("users.selfHint")
                                  : lastOwner
                                    ? t("users.lastOwnerHint")
                                    : undefined
                              }
                              onClick={() => setConfirm({ member, next: "archived" })}
                            >
                              <Archive className="size-4" aria-hidden />
                              {t("users.archive")}
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {pages > 1 ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card px-3 py-2">
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 min-w-11"
                disabled={safePage <= 1}
                onClick={() => setPage(safePage - 1)}
              >
                {t("users.prevPage")}
              </Button>
              <span className="text-sm text-muted-foreground">
                {t("users.pageOf", { page: safePage, pages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 min-w-11"
                disabled={safePage >= pages}
                onClick={() => setPage(safePage + 1)}
              >
                {t("users.nextPage")}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <InviteDialog
        open={inviting}
        roles={roles}
        rolePermissions={rolePermissions}
        branches={branches.data ?? []}
        permRows={perms.rows}
        roleName={roleName}
        onClose={() => setInviting(false)}
        onInvite={async (input) => {
          await inviteMember(orgId, input);
          setNotice(t("users.invited"));
          await invalidate();
        }}
      />

      <ManageDialog
        open={managing !== null}
        member={managing}
        orgId={orgId}
        selfMembershipId={membership.membership_id}
        userId={ctx.data?.user_id ?? ""}
        permRows={perms.rows}
        roles={roles}
        rolePermissions={rolePermissions}
        permissions={rolesData.data?.permissions ?? []}
        branches={branches.data ?? []}
        departments={departments.data ?? []}
        ownerRoleIds={ownerRoleIds}
        ownerAssignmentCount={allMembers.reduce(
          (n, m) => n + m.roles.filter((r) => ownerRoleIds.has(r.role_id)).length,
          0,
        )}
        roleName={roleName}
        onClose={() => setManaging(null)}
        onChanged={async (message) => {
          setNotice(message);
          await invalidate();
        }}
        onError={(message) => setActionError(message)}
      />

      <ConfirmAction
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={t("users.statusConfirmTitle")}
        body={
          confirm ? t(`users.statusConfirmBody.${confirm.next}`, { name: confirm.member.name }) : ""
        }
        confirmLabel={t("users.confirm")}
        pending={statusMutation.isPending}
        onConfirm={() => {
          if (confirm) statusMutation.mutate(confirm);
        }}
      />
    </div>
  );
}

const EMPTY_INVITE: InviteInput = {
  fullName: "",
  email: "",
  roleId: "",
  scopeType: "organization",
  branchId: "",
};

function InviteDialog({
  open,
  roles,
  rolePermissions,
  branches,
  permRows,
  roleName,
  onClose,
  onInvite,
}: {
  open: boolean;
  roles: Role[];
  rolePermissions: ReadonlyMap<string, string[]>;
  branches: { id: string; name: string; status: string }[];
  permRows: Parameters<typeof canAssignRole>[0];
  roleName: (role: Role) => string;
  onClose: () => void;
  onInvite: (input: InviteInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<InviteInput>(EMPTY_INVITE);
  const [errors, setErrors] = useState<InviteErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seeded, setSeeded] = useState(false);
  if (open && !seeded) {
    setSeeded(true);
    setInput(EMPTY_INVITE);
    setErrors({});
    setFormError(null);
  }
  if (!open && seeded) setSeeded(false);

  const set = <K extends keyof InviteInput>(key: K, value: InviteInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const fieldError = (key: keyof InviteInput) =>
    errors[key] ? t(`users.validation.${errors[key]}`) : undefined;
  const roleAllowed =
    !input.roleId ||
    canAssignRole(
      permRows,
      rolePermissions.get(input.roleId),
      input.scopeType as RoleScope,
      input.branchId || null,
    );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateInvite(input);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    if (!roleAllowed) {
      setFormError(t("users.roleExceeds"));
      return;
    }
    setPending(true);
    try {
      await onInvite(input);
      onClose();
    } catch (error) {
      setFormError(t(errorKey(error)));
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
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-3xl sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("users.inviteTitle")}</DialogTitle>
          <DialogDescription>{t("users.inviteHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="invite-name">{t("users.fullName")}</Label>
            <Input
              id="invite-name"
              className="h-11"
              value={input.fullName}
              onChange={(e) => set("fullName", e.target.value)}
              aria-invalid={Boolean(errors.fullName)}
            />
            <FieldError message={fieldError("fullName")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-email">{t("users.email")}</Label>
            <Input
              id="invite-email"
              className="h-11"
              type="email"
              dir="ltr"
              value={input.email}
              onChange={(e) => set("email", e.target.value)}
              aria-invalid={Boolean(errors.email)}
            />
            <FieldError message={fieldError("email")} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="invite-role">{t("users.role")}</Label>
              <Select
                value={input.roleId || "none"}
                onValueChange={(v) => set("roleId", v === "none" ? "" : v)}
              >
                <SelectTrigger id="invite-role" className="h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("users.noRole")}</SelectItem>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {roleName(role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-scope">{t("users.scope")}</Label>
              <Select
                value={input.scopeType}
                onValueChange={(v) =>
                  setInput((prev) => ({
                    ...prev,
                    scopeType: v,
                    branchId: v === "branch" ? prev.branchId : "",
                  }))
                }
              >
                <SelectTrigger id="invite-scope" className="h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="organization">{t("users.scopeOrganization")}</SelectItem>
                  <SelectItem value="branch">{t("users.scopeBranch")}</SelectItem>
                </SelectContent>
              </Select>
              <FieldError message={fieldError("scopeType")} />
            </div>
          </div>
          {input.scopeType === "branch" ? (
            <div className="space-y-2">
              <Label htmlFor="invite-branch">{t("users.branch")}</Label>
              <Select value={input.branchId} onValueChange={(v) => set("branchId", v)}>
                <SelectTrigger id="invite-branch" className="h-11 w-full">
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
              <FieldError message={fieldError("branchId")} />
            </div>
          ) : null}
          {input.roleId && !roleAllowed ? (
            <Alert variant="destructive">
              <AlertDescription>{t("users.roleExceeds")}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={onClose}
              disabled={pending}
            >
              {t("users.cancel")}
            </Button>
            <Button type="submit" className="min-h-11" disabled={pending || !roleAllowed}>
              {pending ? t("users.creating") : t("users.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ManageDialog({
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
  rolePermissions: ReadonlyMap<string, string[]>;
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
  const accessAllowed = canManageAccess(permRows);
  const overrideAllowed =
    overrideKey !== "" &&
    canManageOverride({
      rows: permRows,
      membershipId: member.id,
      selfMembershipId,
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
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-3xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("users.manageTitle")} — {member.name}
          </DialogTitle>
          <DialogDescription dir="ltr">{member.invite_email}</DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <section className="space-y-3 rounded-2xl border bg-card p-4">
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
                      className="flex flex-wrap items-center gap-2 rounded-2xl border bg-muted/30 px-3 py-2"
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
                        className="ms-auto min-h-11 min-w-11"
                        disabled={pending || !removable}
                        aria-label={
                          ownerRoleIds.has(assignment.role_id) && ownerAssignmentCount <= 1
                            ? `${t("users.removeRole")} — ${t("users.lastOwnerHint")}`
                            : undefined
                        }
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
                  <SelectTrigger id="assign-role" className="h-11 w-full">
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
                  <SelectTrigger id="assign-scope" className="h-11 w-full">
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
                    <SelectTrigger id="assign-branch" className="h-11 w-full">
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
                    <SelectTrigger id="assign-department" className="h-11 w-full">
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
              className="min-h-11"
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

          <section className="space-y-3 rounded-2xl border bg-card p-4">
            <h3 className="font-semibold">{t("users.sectionAccess")}</h3>
            <p className="text-sm text-muted-foreground">{t("users.accessHint")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="space-y-2" disabled={!accessAllowed || pending}>
                <legend className="text-sm font-medium">{t("users.branch")}</legend>
                {branches
                  .filter((b) => b.status === "active")
                  .map((b) => (
                    <label
                      key={b.id}
                      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm transition hover:has-[:enabled]:border-primary/50 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/40 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                    >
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
                    <label
                      key={d.id}
                      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm transition hover:has-[:enabled]:border-primary/50 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/40 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                    >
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

          <section className="space-y-3 rounded-2xl border bg-card p-4">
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
                      className="flex flex-wrap items-center gap-2 rounded-2xl border bg-muted/30 px-3 py-2"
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
                        className="ms-auto min-h-11 min-w-11"
                        disabled={
                          pending ||
                          !canManageOverride({
                            rows: permRows,
                            membershipId: member.id,
                            selfMembershipId,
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
                  <SelectTrigger id="override-permission" className="h-11 w-full">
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
                  <SelectTrigger id="override-effect" className="h-11 w-full">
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
                  <SelectTrigger id="override-branch" className="h-11 w-full">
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
              className="min-h-11"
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
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={onClose}
            disabled={pending}
          >
            {t("users.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

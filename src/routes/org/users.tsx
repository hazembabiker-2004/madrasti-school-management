import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Pencil, Plus, Power, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { InviteShareButtons } from "@/components/app/InviteShareButtons";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import {
  classifyExistingInvite,
  invitationExpiresAt,
  inviteSubmitMode,
  isInvitationExpired,
} from "@/lib/invitations";
import { fmtDate } from "@/lib/prefs";
import { ORG_PERMS } from "@/lib/org";
import { branchesOptions, departmentsOptions } from "@/lib/org-api";
import { PAGE_SIZE, useCtx, useOrgPerms, type Membership } from "@/lib/session";
import {
  activeOwnerCount,
  canInvite,
  canSetMemberStatus,
  filterMembers,
  holdsAny,
  isOwner,
  memberStatusVariant,
  MEMBER_STATUSES,
} from "@/lib/users";
import {
  inviteMember,
  membersOptions,
  rolesOptions,
  setMembershipStatus,
  type MemberRow,
  type Role,
} from "@/lib/users-api";
import { InviteDialog } from "@/components/org/users/invite-dialog";
import { ManageDialog } from "@/components/org/users/manage-dialog";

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
  const canSeeRoles = holdsAny(perms.rows, ORG_PERMS.rolesView);
  const rolesData = useQuery(rolesOptions(orgId, canSeeRoles));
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
  const rolePermissions =
    rolesData.data?.rolePermissions ?? new Map<string, string[] | undefined>();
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

  // Sharing a staff invitation is the admin's own act (their
  // WhatsApp / their mailbox to invite_email): the message carries
  // only the sign-in link and honest instructions -- no code, no
  // password, nothing Madrasti sends itself. Only a live (invited,
  // unexpired) invitation is shareable, and only for an admin who
  // may invite; an expired one goes through re-issue instead.
  const loginUrl =
    typeof window !== "undefined" &&
    (window.location.protocol === "https:" || window.location.hostname === "localhost")
      ? `${window.location.origin}/login`
      : null;
  const shareableInvite = (member: MemberRow) =>
    loginUrl !== null &&
    canInvite(perms.rows) &&
    member.status === "invited" &&
    !isInvitationExpired(member.invited_at);
  const inviteShareMessage = (member: MemberRow) =>
    t("users.shareMessage", {
      name: member.name,
      email: member.invite_email,
      link: loginUrl ?? "",
      date: fmtDate(
        invitationExpiresAt(member.invited_at)?.toISOString(),
        i18n.language === "en" ? "en" : "ar",
      ),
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

      <div className="flex flex-wrap items-center gap-3">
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
            className="ps-9"
          />
        </div>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-44" aria-label={t("users.colStatus")}>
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
          <Button className="ms-auto" onClick={() => setInviting(true)}>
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
            void branches.refetch();
            void departments.refetch();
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
                <Button onClick={() => setInviting(true)}>{t("users.invite")}</Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("users.resultsCount", { count: filtered.length })}
          </p>
          {rows.some(shareableInvite) ? (
            <p className="text-sm leading-6 text-muted-foreground">{t("users.shareHint")}</p>
          ) : null}
          <div className="overflow-x-auto notebook-surface">
            <Table>
              <TableHeader>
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
                        <span className="font-semibold">{member.name}</span>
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
                          {shareableInvite(member) ? (
                            <InviteShareButtons
                              size="sm"
                              message={inviteShareMessage(member)}
                              emailSubject={t("users.shareSubject")}
                              emailTo={member.invite_email}
                              whatsappLabel={t("users.shareWhatsApp")}
                              emailLabel={t("users.shareEmail")}
                              whatsappAriaLabel={t("users.shareWhatsAppAria", {
                                name: member.name,
                              })}
                              emailAriaLabel={t("users.shareEmailAria", {
                                name: member.name,
                                email: member.invite_email,
                              })}
                            />
                          ) : null}
                          <Button variant="ghost" size="sm" onClick={() => setManaging(member)}>
                            <Pencil className="size-4" aria-hidden />
                            {t("users.manage")}
                          </Button>
                          {member.status === "active" || member.status === "invited" ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!canStatus(member, "suspended")}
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
                              disabled={!canStatus(member, "active")}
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
                              disabled={!canStatus(member, "archived")}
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
            <div className="flex items-center justify-between gap-3">
              <Button
                variant="outline"
                size="sm"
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
        existingInviteFor={(email) => classifyExistingInvite(allMembers, email)}
        onClose={() => setInviting(false)}
        onInvite={async (input) => {
          const existing = classifyExistingInvite(allMembers, input.email);
          const mode = inviteSubmitMode(existing);
          if (mode === "blocked") throw new Error("MEMBER_EXISTS");
          if (mode === "reissue" && existing) {
            // An expired invitation blocks invite_member (MEMBER_EXISTS);
            // archiving it first is the explicit re-issue path. If the
            // fresh invite then fails, the error surfaces and the old
            // invitation stays archived rather than silently reviving.
            await setMembershipStatus(existing.membershipId, "archived");
            await inviteMember(orgId, input);
            setNotice(t("users.reissued"));
          } else {
            await inviteMember(orgId, input);
            setNotice(t("users.invited"));
          }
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

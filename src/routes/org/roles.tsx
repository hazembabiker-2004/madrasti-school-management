import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { errorKey } from "@/lib/errors";
import { ORG_PERMS } from "@/lib/org";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";
import {
  canCreateRole,
  canDeleteRole,
  canEditRole,
  canGrantPermission,
  canRevokePermission,
  groupPermissions,
  suggestRoleKey,
  validateRole,
  type RoleErrors,
  type RoleInput,
} from "@/lib/users";
import {
  createRole,
  deleteRole,
  rolesOptions,
  setRolePermission,
  updateRole,
  type Permission,
  type Role,
} from "@/lib/users-api";

export const Route = createFileRoute("/org/roles")({
  head: () => ({ meta: [{ title: "الأدوار والصلاحيات | مدرستي" }] }),
  component: RolesPage,
});

function RolesPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("users.rolesTitle")}
      subtitle={t("users.rolesSubtitle")}
      perm={ORG_PERMS.rolesView}
    >
      {(orgId) => <Roles orgId={orgId} />}
    </RequireOrg>
  );
}

function Roles({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const data = useQuery(rolesOptions(orgId));
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Role | null>(null);
  const [matrixRole, setMatrixRole] = useState<Role | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Role | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const roles = useMemo(() => data.data?.roles ?? [], [data.data]);
  const permissions = data.data?.permissions ?? [];
  const rolePermissions = data.data?.rolePermissions ?? new Map<string, string[]>();
  const assignmentCounts = data.data?.assignmentCounts ?? new Map<string, number>();
  const roleName = (role: Role) => (i18n.language === "en" ? role.name_en : role.name_ar);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter((r) => [r.name_ar, r.name_en, r.key].join(" ").toLowerCase().includes(q));
  }, [roles, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "roles"] });

  async function run(action: () => Promise<void>, message: string) {
    setPending(true);
    setActionError(null);
    try {
      await action();
      setNotice(message);
      await invalidate();
    } catch (error) {
      setActionError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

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
            placeholder={t("users.searchRoles")}
            aria-label={t("users.searchRoles")}
            className="h-11 rounded-2xl ps-9"
          />
        </div>
        {canCreateRole(perms.rows) ? (
          <Button className="ms-auto min-h-11" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("users.newRole")}
          </Button>
        ) : null}
      </div>

      {data.isLoading || perms.loading ? (
        <LoadingState />
      ) : data.isError ? (
        <ErrorState title={t("users.listError")} onRetry={() => void data.refetch()} />
      ) : filtered.length === 0 ? (
        query ? (
          <EmptyState title={t("users.emptySearch")} hint={t("users.emptySearchHint")} />
        ) : (
          <EmptyState
            title={t("users.emptyRoles")}
            hint={t("users.emptyRolesHint")}
            action={
              canCreateRole(perms.rows) ? (
                <Button className="min-h-11" onClick={() => setCreating(true)}>
                  {t("users.newRole")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            {rows.map((role) => {
              const grants = rolePermissions.get(role.id) ?? [];
              const assignments = assignmentCounts.get(role.id) ?? 0;
              return (
                <article
                  key={role.id}
                  className="space-y-3 rounded-3xl border border-t-4 border-t-primary/60 bg-card p-5 shadow-[var(--shadow-card)]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold">{roleName(role)}</h2>
                    <Badge variant={role.is_system ? "default" : "secondary"}>
                      {t(role.is_system ? "users.systemRole" : "users.customRole")}
                    </Badge>
                    <span dir="ltr" className="font-mono text-xs text-muted-foreground">
                      {role.key}
                    </span>
                  </div>
                  {role.description ? (
                    <p className="text-sm leading-6 text-muted-foreground">{role.description}</p>
                  ) : null}
                  <p className="text-sm text-muted-foreground">
                    {t("users.permissionsCount", { count: grants.length })} ·{" "}
                    {t("users.assignmentsCount", { count: assignments })}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-11 min-w-11"
                      onClick={() => setMatrixRole(role)}
                    >
                      {t("users.matrix")}
                    </Button>
                    {canEditRole(perms.rows, role) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11 min-w-11"
                        onClick={() => setEditing(role)}
                      >
                        <Pencil className="size-4" aria-hidden />
                        {t("users.editRole")}
                      </Button>
                    ) : null}
                    {canDeleteRole(perms.rows, role, assignments) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11 min-w-11"
                        disabled={pending}
                        onClick={() => setConfirmDelete(role)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                        {t("users.deleteRole")}
                      </Button>
                    ) : null}
                  </div>
                </article>
              );
            })}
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

      <RoleDialog
        open={creating || editing !== null}
        role={editing}
        existingKeys={roles.filter((r) => r.id !== editing?.id).map((r) => r.key)}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSave={async (input) => {
          if (editing) await updateRole(editing.id, input);
          else await createRole(orgId, ctx.data?.user_id ?? "", input);
          setNotice(t("users.roleSaved"));
          await invalidate();
        }}
      />

      <MatrixDialog
        open={matrixRole !== null}
        role={matrixRole}
        permissions={permissions}
        granted={matrixRole ? (rolePermissions.get(matrixRole.id) ?? []) : []}
        permRows={perms.rows}
        pending={pending}
        roleName={roleName}
        onClose={() => setMatrixRole(null)}
        onToggle={(permissionKey, granted) => {
          if (!matrixRole) return;
          void run(
            () => setRolePermission({ roleId: matrixRole.id, permissionKey, granted }),
            t("users.roleSaved"),
          );
        }}
      />

      <ConfirmAction
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        title={t("users.deleteRoleTitle")}
        body={confirmDelete ? t("users.deleteRoleBody", { name: roleName(confirmDelete) }) : ""}
        confirmLabel={t("users.confirm")}
        pending={pending}
        onConfirm={() => {
          if (!confirmDelete) return;
          const role = confirmDelete;
          setConfirmDelete(null);
          void run(() => deleteRole(role.id), t("users.roleDeleted"));
        }}
      />
    </div>
  );
}

const EMPTY_ROLE: RoleInput = { key: "", nameAr: "", nameEn: "", description: "" };

function RoleDialog({
  open,
  role,
  existingKeys,
  onClose,
  onSave,
}: {
  open: boolean;
  role: Role | null;
  existingKeys: string[];
  onClose: () => void;
  onSave: (input: RoleInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<RoleInput>(EMPTY_ROLE);
  const [errors, setErrors] = useState<RoleErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (role?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(
        role
          ? {
              key: role.key,
              nameAr: role.name_ar,
              nameEn: role.name_en,
              description: role.description ?? "",
            }
          : EMPTY_ROLE,
      );
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof RoleInput>(key: K, value: RoleInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const fieldError = (key: keyof RoleInput) =>
    errors[key] ? t(`users.validation.${errors[key]}`) : undefined;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateRole(input, existingKeys);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      await onSave(input);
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
          <DialogTitle>{role ? t("users.editRole") : t("users.newRole")}</DialogTitle>
          <DialogDescription>{t("users.rolesSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="role-name-ar">{t("users.roleNameAr")}</Label>
              <Input
                id="role-name-ar"
                className="h-11"
                value={input.nameAr}
                onChange={(e) => set("nameAr", e.target.value)}
                aria-invalid={Boolean(errors.nameAr)}
              />
              <FieldError message={fieldError("nameAr")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="role-name-en">{t("users.roleNameEn")}</Label>
              <Input
                id="role-name-en"
                className="h-11"
                dir="ltr"
                value={input.nameEn}
                onChange={(e) => {
                  set("nameEn", e.target.value);
                  if (!role) set("key", suggestRoleKey(e.target.value));
                }}
                aria-invalid={Boolean(errors.nameEn)}
              />
              <FieldError message={fieldError("nameEn")} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="role-key">{t("users.roleKey")}</Label>
            <Input
              id="role-key"
              className="h-11"
              dir="ltr"
              value={input.key}
              disabled={role !== null}
              onChange={(e) => set("key", e.target.value.toLowerCase())}
              aria-invalid={Boolean(errors.key)}
            />
            <p className="text-xs text-muted-foreground">{t("users.roleKeyHint")}</p>
            <FieldError message={fieldError("key")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="role-description">{t("users.roleDescription")}</Label>
            <Textarea
              id="role-description"
              value={input.description}
              rows={2}
              onChange={(e) => set("description", e.target.value)}
              aria-invalid={Boolean(errors.description)}
            />
            <FieldError message={fieldError("description")} />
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
            <Button type="submit" className="min-h-11" disabled={pending}>
              {pending ? t("users.saving") : t("users.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MatrixDialog({
  open,
  role,
  permissions,
  granted,
  permRows,
  pending,
  roleName,
  onClose,
  onToggle,
}: {
  open: boolean;
  role: Role | null;
  permissions: Permission[];
  granted: string[];
  permRows: Parameters<typeof canGrantPermission>[0];
  pending: boolean;
  roleName: (role: Role) => string;
  onClose: () => void;
  onToggle: (permissionKey: string, granted: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  if (!role) return null;
  const grantedSet = new Set(granted);
  const groups = groupPermissions(permissions);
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
            {t("users.matrix")} — {roleName(role)}
          </DialogTitle>
          <DialogDescription>{t("users.matrixHint")}</DialogDescription>
        </DialogHeader>
        <ul
          aria-label={t("users.matrixLegend")}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground"
        >
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-3.5 rounded border border-primary bg-primary/10" />
            {t("users.matrixGranted")}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-3.5 rounded border bg-card" />
            {t("users.matrixNotGranted")}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-3.5 rounded border bg-muted opacity-60" />
            {t("users.matrixLocked")}
          </li>
        </ul>
        <div className="space-y-5">
          {groups.map((group) => (
            <fieldset key={group.module} className="space-y-2 rounded-2xl border bg-muted/30 p-3">
              <legend className="pb-1 text-sm font-semibold">
                {t(`users.module.${group.module}`, { defaultValue: group.module })}
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {group.permissions.map((permission) => {
                  const isGranted = grantedSet.has(permission.key);
                  const allowed = isGranted
                    ? canRevokePermission(permRows, role)
                    : canGrantPermission(permRows, role, permission.key);
                  return (
                    <label
                      key={permission.key}
                      className="flex min-h-11 cursor-pointer items-start gap-2 rounded-xl border bg-card px-3 py-2 text-sm transition hover:has-[:enabled]:border-primary/50 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/40 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                      title={!isGranted && !allowed ? t("users.permissionHeldHint") : undefined}
                    >
                      <Checkbox
                        className="mt-0.5 size-4 accent-primary"
                        aria-describedby={
                          !isGranted && !allowed ? `permission-held-${permission.key}` : undefined
                        }
                        checked={isGranted}
                        disabled={pending || !allowed}
                        onCheckedChange={(checked) => onToggle(permission.key, checked === true)}
                      />
                      <span>
                        {i18n.language === "en" ? permission.name_en : permission.name_ar}
                        <span
                          dir="ltr"
                          className="block font-mono text-[11px] text-muted-foreground"
                        >
                          {permission.key}
                        </span>
                        {!isGranted && !allowed ? (
                          <span id={`permission-held-${permission.key}`} className="sr-only">
                            {t("users.permissionHeldHint")}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("users.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

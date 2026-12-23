import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Pencil, Plus, Power, Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction, UnitStatusBadge } from "@/components/org/shared";
import { FieldError } from "@/components/platform/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import {
  filterDepartments,
  hasPermAll,
  ORG_PERMS,
  UNIT_STATUSES,
  validateDepartment,
  type DepartmentErrors,
  type DepartmentInput,
} from "@/lib/org";
import {
  branchesOptions,
  createDepartment,
  departmentsOptions,
  updateDepartment,
  type Branch,
  type Department,
} from "@/lib/org-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/departments")({
  head: () => ({ meta: [{ title: "الأقسام | مدرستي" }] }),
  component: DepartmentsPage,
});

const EMPTY: DepartmentInput = { name: "", code: "", branchId: "", status: "active" };
const ORG_WIDE = "__org__";

function DepartmentsPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("org.departmentsTitle")}
      subtitle={t("org.departmentsSubtitle")}
      perm={ORG_PERMS.departmentsView}
    >
      {(orgId) => <Departments orgId={orgId} />}
    </RequireOrg>
  );
}

function Departments({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const departments = useQuery(departmentsOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [branchFilter, setBranchFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Department | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<{ department: Department; next: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canManage = hasPermAll(perms.rows, ORG_PERMS.departmentsManage);
  const branchById = useMemo(
    () => new Map((branches.data ?? []).map((b) => [b.id, b])),
    [branches.data],
  );
  const filtered = useMemo(
    () => filterDepartments(departments.data ?? [], query, status, branchFilter),
    [departments.data, query, status, branchFilter],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const searching = Boolean(query) || status !== "all" || branchFilter !== "all";

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["org", orgId, "departments"] });

  const statusMutation = useMutation({
    mutationFn: (args: { department: Department; next: string }) =>
      updateDepartment(orgId, args.department.id, {
        name: args.department.name,
        code: args.department.code,
        branchId: args.department.branch_id ?? "",
        status: args.next,
      }),
    onSuccess: async () => {
      setConfirm(null);
      setNotice(t("org.departmentSaved"));
      await invalidate();
    },
    onError: (error) => {
      setConfirm(null);
      setActionError(t(errorKey(error)));
    },
  });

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
            placeholder={t("org.searchDepartments")}
            aria-label={t("org.searchDepartments")}
            className="ps-9"
          />
        </div>
        <Select
          value={branchFilter}
          onValueChange={(v) => {
            setBranchFilter(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-48" aria-label={t("org.colBranch")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("org.allBranches")}</SelectItem>
            <SelectItem value="org">{t("org.orgWide")}</SelectItem>
            {(branches.data ?? []).map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-44" aria-label={t("org.colStatus")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("org.allStatuses")}</SelectItem>
            {UNIT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`org.unitStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canManage ? (
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("org.newDepartment")}
          </Button>
        ) : null}
      </div>

      {departments.isLoading || perms.loading ? (
        <LoadingState />
      ) : departments.isError ? (
        <ErrorState title={t("org.listError")} onRetry={() => void departments.refetch()} />
      ) : filtered.length === 0 ? (
        searching ? (
          <EmptyState title={t("org.emptySearch")} hint={t("org.emptySearchHint")} />
        ) : (
          <EmptyState
            title={t("org.emptyDepartments")}
            hint={t("org.emptyDepartmentsHint")}
            action={
              canManage ? (
                <Button onClick={() => setCreating(true)}>{t("org.newDepartment")}</Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("org.resultsCount", { count: filtered.length })}
          </p>
          <div className="overflow-x-auto rounded-3xl border bg-card shadow-[var(--shadow-card)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("org.colName")}</TableHead>
                  <TableHead>{t("org.colCode")}</TableHead>
                  <TableHead>{t("org.colBranch")}</TableHead>
                  <TableHead>{t("org.colStatus")}</TableHead>
                  <TableHead>{t("org.colActions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-semibold">{d.name}</TableCell>
                    <TableCell>
                      <span dir="ltr" className="font-mono text-xs">
                        {d.code}
                      </span>
                    </TableCell>
                    <TableCell>
                      {d.branch_id ? (branchById.get(d.branch_id)?.name ?? "—") : t("org.orgWide")}
                    </TableCell>
                    <TableCell>
                      <UnitStatusBadge status={d.status} />
                    </TableCell>
                    <TableCell>
                      {canManage ? (
                        <div className="flex flex-wrap gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setEditing(d)}>
                            <Pencil className="size-4" aria-hidden />
                            {t("org.edit")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setConfirm({
                                department: d,
                                next: d.status === "active" ? "inactive" : "active",
                              })
                            }
                          >
                            <Power className="size-4" aria-hidden />
                            {d.status === "active" ? t("org.deactivate") : t("org.reactivate")}
                          </Button>
                          {d.status !== "archived" ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirm({ department: d, next: "archived" })}
                            >
                              <Archive className="size-4" aria-hidden />
                              {t("org.archive")}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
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
                {t("org.prevPage")}
              </Button>
              <span className="text-sm text-muted-foreground">
                {t("org.pageOf", { page: safePage, pages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={safePage >= pages}
                onClick={() => setPage(safePage + 1)}
              >
                {t("org.nextPage")}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <DepartmentDialog
        open={creating || editing !== null}
        department={editing}
        branches={branches.data ?? []}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSave={async (input) => {
          if (editing) await updateDepartment(orgId, editing.id, input);
          else await createDepartment(orgId, ctx.data?.user_id ?? "", input);
          setNotice(t("org.departmentSaved"));
          await invalidate();
        }}
      />

      <ConfirmAction
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.next === "archived"
            ? t("org.archiveDepartmentTitle")
            : confirm?.next === "inactive"
              ? t("org.deactivateTitle", { name: confirm.department.name })
              : t("org.reactivateTitle", { name: confirm?.department.name ?? "" })
        }
        body={
          confirm?.next === "archived"
            ? t("org.archiveDepartmentBody", { name: confirm.department.name })
            : confirm?.next === "inactive"
              ? t("org.deactivateBody")
              : t("org.reactivateBody")
        }
        confirmLabel={t("org.confirm")}
        pending={statusMutation.isPending}
        onConfirm={() => {
          if (confirm) statusMutation.mutate(confirm);
        }}
      />
    </div>
  );
}

function DepartmentDialog({
  open,
  department,
  branches,
  onClose,
  onSave,
}: {
  open: boolean;
  department: Department | null;
  branches: Branch[];
  onClose: () => void;
  onSave: (input: DepartmentInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<DepartmentInput>(EMPTY);
  const [errors, setErrors] = useState<DepartmentErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (department?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(
        department
          ? {
              name: department.name,
              code: department.code,
              branchId: department.branch_id ?? "",
              status: department.status,
            }
          : EMPTY,
      );
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof DepartmentInput>(key: K, value: DepartmentInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const fieldError = (key: keyof DepartmentInput) =>
    errors[key] ? t(`org.validation.${errors[key]}`) : undefined;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateDepartment(input);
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
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{department ? t("org.editDepartment") : t("org.newDepartment")}</DialogTitle>
          <DialogDescription>{t("org.departmentsSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="department-name">{t("org.name")}</Label>
            <Input
              id="department-name"
              value={input.name}
              onChange={(e) => set("name", e.target.value)}
              aria-invalid={Boolean(errors.name)}
            />
            <FieldError message={fieldError("name")} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="department-code">{t("org.code")}</Label>
              <Input
                id="department-code"
                value={input.code}
                dir="ltr"
                maxLength={10}
                onChange={(e) => set("code", e.target.value.toUpperCase())}
                aria-invalid={Boolean(errors.code)}
              />
              <p className="text-xs text-muted-foreground">{t("org.codeHint")}</p>
              <FieldError message={fieldError("code")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="department-status">{t("org.statusField")}</Label>
              <Select value={input.status} onValueChange={(v) => set("status", v)}>
                <SelectTrigger id="department-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UNIT_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`org.unitStatus.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={fieldError("status")} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="department-branch">{t("org.branchField")}</Label>
            <Select
              value={input.branchId || ORG_WIDE}
              onValueChange={(v) => set("branchId", v === ORG_WIDE ? "" : v)}
            >
              <SelectTrigger id="department-branch" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ORG_WIDE}>{t("org.orgWide")}</SelectItem>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                    {b.status !== "active" ? ` · ${t(`org.unitStatus.${b.status}`)}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{t("org.branchOptionalHint")}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("org.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("org.saving") : department ? t("org.save") : t("org.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

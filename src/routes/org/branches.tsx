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
import { Textarea } from "@/components/ui/textarea";
import { errorKey } from "@/lib/errors";
import {
  canSaveBranch,
  filterBranches,
  hasPermAll,
  hasPermIn,
  ORG_PERMS,
  UNIT_STATUSES,
  validateBranch,
  type BranchErrors,
  type BranchInput,
} from "@/lib/org";
import { branchesOptions, createBranch, updateBranch, type Branch } from "@/lib/org-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/branches")({
  head: () => ({ meta: [{ title: "الفروع | مدرستي" }] }),
  component: BranchesPage,
});

const EMPTY: BranchInput = {
  name: "",
  code: "",
  address: "",
  phone: "",
  email: "",
  status: "active",
};

function BranchesPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("org.branchesTitle")}
      subtitle={t("org.branchesSubtitle")}
      perm={ORG_PERMS.branchesView}
    >
      {(orgId) => <Branches orgId={orgId} />}
    </RequireOrg>
  );
}

function Branches({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const branches = useQuery(branchesOptions(orgId));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Branch | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<{ branch: Branch; next: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canCreate = hasPermAll(perms.rows, ORG_PERMS.branchesCreate);
  const filtered = useMemo(
    () => filterBranches(branches.data ?? [], query, status),
    [branches.data, query, status],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "branches"] });

  const statusMutation = useMutation({
    mutationFn: (args: { branch: Branch; next: string }) =>
      updateBranch(orgId, args.branch.id, {
        name: args.branch.name,
        code: args.branch.code,
        address: args.branch.address ?? "",
        phone: args.branch.phone ?? "",
        email: args.branch.email ?? "",
        status: args.next,
      }),
    onSuccess: async () => {
      setConfirm(null);
      setNotice(t("org.branchSaved"));
      await invalidate();
    },
    onError: (error) => {
      setConfirm(null);
      setActionError(t(errorKey(error)));
    },
  });

  // An archived branch may only be touched with branches.archive, so the
  // edit action itself is hidden from branches.update-only callers.
  const canEditRow = (b: Branch) =>
    b.status === "archived"
      ? hasPermIn(perms.rows, ORG_PERMS.branchesArchive, b.id)
      : hasPermIn(perms.rows, ORG_PERMS.branchesUpdate, b.id) ||
        hasPermIn(perms.rows, ORG_PERMS.branchesArchive, b.id);
  const canArchiveRow = (b: Branch) =>
    b.status !== "archived" && hasPermIn(perms.rows, ORG_PERMS.branchesArchive, b.id);
  const canToggleRow = (b: Branch) =>
    b.status !== "archived" &&
    (hasPermIn(perms.rows, ORG_PERMS.branchesUpdate, b.id) ||
      hasPermIn(perms.rows, ORG_PERMS.branchesArchive, b.id));
  const canReactivateRow = (b: Branch) =>
    b.status === "archived" && hasPermIn(perms.rows, ORG_PERMS.branchesArchive, b.id);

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
            placeholder={t("org.searchBranches")}
            aria-label={t("org.searchBranches")}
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
        {canCreate ? (
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("org.newBranch")}
          </Button>
        ) : null}
      </div>

      {branches.isLoading || perms.loading ? (
        <LoadingState />
      ) : branches.isError ? (
        <ErrorState title={t("org.listError")} onRetry={() => void branches.refetch()} />
      ) : filtered.length === 0 ? (
        query || status !== "all" ? (
          <EmptyState title={t("org.emptySearch")} hint={t("org.emptySearchHint")} />
        ) : (
          <EmptyState
            title={t("org.emptyBranches")}
            hint={t("org.emptyBranchesHint")}
            action={
              canCreate ? (
                <Button onClick={() => setCreating(true)}>{t("org.newBranch")}</Button>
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
                  <TableHead>{t("org.colStatus")}</TableHead>
                  <TableHead>{t("org.colContact")}</TableHead>
                  <TableHead>{t("org.colActions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <span className="font-semibold">{b.name}</span>
                      {b.address ? (
                        <span className="block text-xs text-muted-foreground">{b.address}</span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <span dir="ltr" className="font-mono text-xs">
                        {b.code}
                      </span>
                    </TableCell>
                    <TableCell>
                      <UnitStatusBadge status={b.status} />
                    </TableCell>
                    <TableCell>
                      <span className="block text-sm" dir="ltr">
                        {b.email ?? "—"}
                      </span>
                      <span className="block text-xs text-muted-foreground" dir="ltr">
                        {b.phone ?? ""}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {canEditRow(b) ? (
                          <Button variant="ghost" size="sm" onClick={() => setEditing(b)}>
                            <Pencil className="size-4" aria-hidden />
                            {t("org.edit")}
                          </Button>
                        ) : null}
                        {canToggleRow(b) ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setConfirm({
                                branch: b,
                                next: b.status === "active" ? "inactive" : "active",
                              })
                            }
                          >
                            <Power className="size-4" aria-hidden />
                            {b.status === "active" ? t("org.deactivate") : t("org.reactivate")}
                          </Button>
                        ) : null}
                        {canReactivateRow(b) ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirm({ branch: b, next: "active" })}
                          >
                            <Power className="size-4" aria-hidden />
                            {t("org.reactivate")}
                          </Button>
                        ) : null}
                        {canArchiveRow(b) ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirm({ branch: b, next: "archived" })}
                          >
                            <Archive className="size-4" aria-hidden />
                            {t("org.archive")}
                          </Button>
                        ) : null}
                      </div>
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

      <BranchDialog
        open={creating || editing !== null}
        branch={editing}
        canArchive={editing ? hasPermIn(perms.rows, ORG_PERMS.branchesArchive, editing.id) : false}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSave={async (input) => {
          if (editing) await updateBranch(orgId, editing.id, input);
          else await createBranch(orgId, ctx.data?.user_id ?? "", input);
          setNotice(t("org.branchSaved"));
          await invalidate();
        }}
        canSave={(input) =>
          canSaveBranch(perms.rows, editing?.id ?? null, editing?.status ?? null, input.status)
        }
      />

      <ConfirmAction
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.next === "archived"
            ? t("org.archiveBranchTitle")
            : confirm?.next === "inactive"
              ? t("org.deactivateTitle", { name: confirm.branch.name })
              : t("org.reactivateTitle", { name: confirm?.branch.name ?? "" })
        }
        body={
          confirm?.next === "archived"
            ? t("org.archiveBranchBody", { name: confirm.branch.name })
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

function BranchDialog({
  open,
  branch,
  canArchive,
  onClose,
  onSave,
  canSave,
}: {
  open: boolean;
  branch: Branch | null;
  canArchive: boolean;
  onClose: () => void;
  onSave: (input: BranchInput) => Promise<void>;
  canSave: (input: BranchInput) => boolean;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<BranchInput>(EMPTY);
  const [errors, setErrors] = useState<BranchErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (branch?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(
        branch
          ? {
              name: branch.name,
              code: branch.code,
              address: branch.address ?? "",
              phone: branch.phone ?? "",
              email: branch.email ?? "",
              status: branch.status,
            }
          : EMPTY,
      );
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof BranchInput>(key: K, value: BranchInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const fieldError = (key: keyof BranchInput) =>
    errors[key] ? t(`org.validation.${errors[key]}`) : undefined;
  const statusOptions = UNIT_STATUSES.filter((s) => s !== "archived" || canArchive);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateBranch(input);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    if (!canSave(input)) {
      setFormError(t("errors.FORBIDDEN"));
      return;
    }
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{branch ? t("org.editBranch") : t("org.newBranch")}</DialogTitle>
          <DialogDescription>{t("org.branchesSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="branch-name">{t("org.name")}</Label>
            <Input
              id="branch-name"
              value={input.name}
              onChange={(e) => set("name", e.target.value)}
              aria-invalid={Boolean(errors.name)}
            />
            <FieldError message={fieldError("name")} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="branch-code">{t("org.code")}</Label>
              <Input
                id="branch-code"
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
              <Label htmlFor="branch-status">{t("org.statusField")}</Label>
              <Select value={input.status} onValueChange={(v) => set("status", v)}>
                <SelectTrigger id="branch-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`org.unitStatus.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={fieldError("status")} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="branch-email">{t("org.email")}</Label>
              <Input
                id="branch-email"
                type="email"
                value={input.email}
                dir="ltr"
                onChange={(e) => set("email", e.target.value)}
                aria-invalid={Boolean(errors.email)}
              />
              <FieldError message={fieldError("email")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="branch-phone">{t("org.phone")}</Label>
              <Input
                id="branch-phone"
                type="tel"
                value={input.phone}
                dir="ltr"
                onChange={(e) => set("phone", e.target.value)}
                aria-invalid={Boolean(errors.phone)}
              />
              <FieldError message={fieldError("phone")} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="branch-address">{t("org.address")}</Label>
            <Textarea
              id="branch-address"
              value={input.address}
              rows={2}
              onChange={(e) => set("address", e.target.value)}
              aria-invalid={Boolean(errors.address)}
            />
            <FieldError message={fieldError("address")} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("org.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("org.saving") : branch ? t("org.save") : t("org.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

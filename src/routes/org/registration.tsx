import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Hash, Pencil, Plus, Power, Search, Ticket } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { FieldError } from "@/components/platform/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorKey } from "@/lib/errors";
import { hasPerm, hasPermAll, ORG_PERMS } from "@/lib/org";
import { branchesOptions, departmentsOptions, type Branch, type Department } from "@/lib/org-api";
import {
  canCreateRegistrationCode,
  canIssueManualIdentifier,
  ENTITY_TYPES,
  filterSchemes,
  parseScopeKey,
  previewIdentifier,
  registrationCodeStatus,
  RESET_POLICIES,
  SEPARATORS,
  validateManualIdentifier,
  validateScheme,
  type SchemeErrors,
  type SchemeInput,
} from "@/lib/phase5";
import {
  assignManualIdentifier,
  createRegistrationCode,
  createScheme,
  generateIdentifier,
  issuedOptions,
  personsOptions,
  registrationCodesOptions,
  schemesOptions,
  sequencesOptions,
  updateScheme,
  type IdentifierScheme,
} from "@/lib/phase5-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/registration")({
  head: () => ({ meta: [{ title: "أرقام التسجيل | مدرستي" }] }),
  component: RegistrationPage,
});

const EMPTY: SchemeInput = {
  name: "",
  entityType: "student",
  prefix: "",
  suffix: "",
  separator: "-",
  includeYear: true,
  academicYear: "",
  includeBranchCode: false,
  includeDepartmentCode: false,
  sequenceLength: 5,
  startNumber: 1,
  resetPolicy: "never",
  allowManual: true,
  isActive: true,
};
const NONE = "__none__";

function RegistrationPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("registration.title")}
      subtitle={t("registration.subtitle")}
      perm={ORG_PERMS.registrationView}
    >
      {(orgId) => <Registration orgId={orgId} />}
    </RequireOrg>
  );
}

function Registration({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const schemes = useQuery(schemesOptions(orgId));
  const sequences = useQuery(sequencesOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const departments = useQuery(departmentsOptions(orgId));
  const persons = useQuery(personsOptions(orgId));
  const [query, setQuery] = useState("");
  const [entity, setEntity] = useState("all");
  const [state, setState] = useState("all");
  const [editing, setEditing] = useState<IdentifierScheme | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<IdentifierScheme | null>(null);
  const [generating, setGenerating] = useState<IdentifierScheme | null>(null);
  const [manualFor, setManualFor] = useState<IdentifierScheme | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canConfigure = hasPermAll(perms.rows, ORG_PERMS.registrationConfigure);
  const canGenerate = hasPerm(perms.rows, ORG_PERMS.registrationGenerate);
  // Registration codes are organization-level: org-wide generate only.
  const canCreateCode = canCreateRegistrationCode(perms.rows);
  const branchById = useMemo(
    () => new Map((branches.data ?? []).map((b) => [b.id, b])),
    [branches.data],
  );
  const sequencesByScheme = useMemo(() => {
    const map = new Map<string, { scope_key: string; current_value: number }[]>();
    for (const seq of sequences.data ?? []) {
      const list = map.get(seq.scheme_id) ?? [];
      list.push(seq);
      map.set(seq.scheme_id, list);
    }
    return map;
  }, [sequences.data]);
  const filtered = useMemo(
    () => filterSchemes(schemes.data ?? [], query, entity, state),
    [schemes.data, query, entity, state],
  );
  const searching = Boolean(query) || entity !== "all" || state !== "all";
  const fmtDate = (value: string) =>
    new Intl.DateTimeFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "schemes"] }),
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "sequences"] }),
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "issued"] }),
    ]);

  const toggleMutation = useMutation({
    mutationFn: (scheme: IdentifierScheme) =>
      updateScheme(scheme.id, { ...schemeToInput(scheme), isActive: !scheme.is_active }),
    onSuccess: async () => {
      setConfirm(null);
      setNotice(t("registration.schemeSaved"));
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
      {!canConfigure && !canGenerate ? (
        <Alert>
          <AlertDescription>{t("registration.readOnlyHint")}</AlertDescription>
        </Alert>
      ) : null}

      {/* Register index: the counts a registrar checks before opening a tab,
          as one divided strip on the sheet — not three floating KPI cards. */}
      <dl className="notebook-surface ledger-margin grid grid-cols-3 divide-x">
        {[
          {
            id: "schemes",
            label: t("registration.schemes"),
            value: schemes.data ? schemes.data.length : "—",
          },
          {
            id: "active",
            label: t("registration.active"),
            value: schemes.data ? schemes.data.filter((scheme) => scheme.is_active).length : "—",
          },
          {
            id: "manual",
            label: t("registration.manualAllowed"),
            value: schemes.data ? schemes.data.filter((scheme) => scheme.allow_manual).length : "—",
          },
        ].map(({ id, label, value }) => (
          <div key={id} className="flex flex-col px-4 py-3 sm:px-5">
            <dt className="order-2 mt-1.5 text-sm text-muted-foreground">{label}</dt>
            <dd className="order-1 text-2xl font-bold leading-none tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <Tabs defaultValue="schemes">
        <TabsList className="h-auto max-w-full flex-wrap justify-start gap-1 rounded-none border-b bg-transparent p-0">
          {(
            [
              ["schemes", t("registration.schemes")],
              ["issued", t("registration.issued")],
              ["codes", t("registration.codes")],
            ] as const
          ).map(([value, label]) => (
            <TabsTrigger
              key={value}
              value={value}
              className="min-h-11 rounded-t-lg border border-b-0 border-transparent px-4 py-2 data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:shadow-none"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="schemes" className="space-y-5 pt-4">
          <div className="notebook-surface ledger-margin flex flex-wrap items-center gap-3 p-3">
            <div className="relative min-w-56 flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("registration.searchSchemes")}
                aria-label={t("registration.searchSchemes")}
                className="h-11 rounded-lg ps-9"
              />
            </div>
            <Select value={entity} onValueChange={setEntity}>
              <SelectTrigger
                className="h-11 w-44 rounded-lg"
                aria-label={t("registration.colEntity")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("registration.allEntities")}</SelectItem>
                {ENTITY_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`registration.entityType.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={state} onValueChange={setState}>
              <SelectTrigger
                className="h-11 w-44 rounded-lg"
                aria-label={t("registration.colState")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("registration.allStates")}</SelectItem>
                <SelectItem value="active">{t("registration.activeOnly")}</SelectItem>
                <SelectItem value="inactive">{t("registration.inactiveOnly")}</SelectItem>
              </SelectContent>
            </Select>
            {canConfigure ? (
              <Button className="ms-auto" onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                {t("registration.newScheme")}
              </Button>
            ) : null}
          </div>

          {schemes.isLoading || perms.loading ? (
            <LoadingState />
          ) : schemes.isError ? (
            <ErrorState
              title={t("registration.listError")}
              onRetry={() => void schemes.refetch()}
            />
          ) : filtered.length === 0 ? (
            searching ? (
              <EmptyState
                title={t("registration.emptySearch")}
                hint={t("registration.emptySearchHint")}
              />
            ) : (
              <EmptyState
                title={t("registration.emptySchemes")}
                hint={t("registration.emptySchemesHint")}
                action={
                  canConfigure ? (
                    <Button onClick={() => setCreating(true)}>{t("registration.newScheme")}</Button>
                  ) : undefined
                }
              />
            )
          ) : (
            <div className="notebook-surface overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("registration.colName")}</TableHead>
                    <TableHead>{t("registration.colEntity")}</TableHead>
                    <TableHead>{t("registration.colFormat")}</TableHead>
                    <TableHead>{t("registration.colSequence")}</TableHead>
                    <TableHead>{t("registration.colState")}</TableHead>
                    <TableHead>{t("registration.colActions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((scheme) => {
                    const seqs = sequencesByScheme.get(scheme.id) ?? [];
                    return (
                      <TableRow key={scheme.id}>
                        <TableCell className="font-semibold">
                          <span className="flex flex-wrap items-center gap-2">
                            {scheme.name}
                            {scheme.allow_manual ? (
                              <Badge variant="outline" className="rounded-md">
                                {t("registration.manualAllowed")}
                              </Badge>
                            ) : null}
                          </span>
                        </TableCell>
                        <TableCell>
                          {(ENTITY_TYPES as readonly string[]).includes(scheme.entity_type)
                            ? t(`registration.entityType.${scheme.entity_type}`)
                            : scheme.entity_type}
                        </TableCell>
                        <TableCell>
                          <span
                            dir="ltr"
                            className="inline-block rounded-md border bg-background px-2 py-1 font-mono text-xs font-semibold"
                          >
                            {previewIdentifier(scheme, scheme.start_number)}
                          </span>
                        </TableCell>
                        <TableCell>
                          {seqs.length === 0 ? (
                            <span className="text-muted-foreground">
                              {t("registration.noSequenceYet")}
                            </span>
                          ) : (
                            <ul className="space-y-1 text-sm">
                              {seqs.map((seq) => {
                                const scope = parseScopeKey(seq.scope_key);
                                const label = [
                                  scope.year
                                    ? t("registration.scopeYear", { year: scope.year })
                                    : null,
                                  scope.branchId
                                    ? t("registration.scopeBranch", {
                                        name: branchById.get(scope.branchId)?.name ?? "—",
                                      })
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ");
                                return (
                                  <li key={seq.scope_key}>
                                    {label || t("registration.scopeGlobal")}:{" "}
                                    <span
                                      dir="ltr"
                                      className="inline-block rounded-md border bg-background px-2 py-1 font-mono text-xs font-semibold"
                                    >
                                      {seq.current_value}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={scheme.is_active ? "default" : "secondary"}
                            className="gap-1.5 rounded-md"
                          >
                            <span
                              aria-hidden
                              className={
                                scheme.is_active
                                  ? "size-1.5 rounded-full bg-primary-foreground/80"
                                  : "size-1.5 rounded-full bg-muted-foreground/60"
                              }
                            />
                            {scheme.is_active
                              ? t("registration.active")
                              : t("registration.inactive")}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {canGenerate && scheme.is_active ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setGenerating(scheme)}
                              >
                                <Hash className="size-4" aria-hidden />
                                {t("registration.generate")}
                              </Button>
                            ) : null}
                            {canIssueManualIdentifier({
                              canGenerate,
                              allowManual: scheme.allow_manual,
                              isActive: scheme.is_active,
                            }) ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setManualFor(scheme)}
                              >
                                {t("registration.manual")}
                              </Button>
                            ) : null}
                            {canConfigure ? (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setEditing(scheme)}
                                >
                                  <Pencil className="size-4" aria-hidden />
                                  {t("registration.edit")}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setConfirm(scheme)}
                                >
                                  <Power className="size-4" aria-hidden />
                                  {scheme.is_active
                                    ? t("registration.deactivate")
                                    : t("registration.activate")}
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="issued" className="pt-4">
          <IssuedTab
            orgId={orgId}
            schemes={schemes.data ?? []}
            branches={branches.data ?? []}
            persons={persons.data ?? []}
            fmtDate={fmtDate}
          />
        </TabsContent>

        <TabsContent value="codes" className="pt-4">
          <CodesTab
            orgId={orgId}
            canCreateCode={canCreateCode}
            persons={persons.data ?? []}
            fmtDate={fmtDate}
          />
        </TabsContent>
      </Tabs>

      <SchemeDialog
        open={creating || editing !== null}
        scheme={editing}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSave={async (input) => {
          if (editing) await updateScheme(editing.id, input);
          else await createScheme(orgId, ctx.data?.user_id ?? "", input);
          setNotice(t("registration.schemeSaved"));
          await invalidate();
        }}
      />

      <GenerateDialog
        scheme={generating}
        branches={branches.data ?? []}
        departments={departments.data ?? []}
        persons={persons.data ?? []}
        onClose={() => setGenerating(null)}
        onDone={async (identifier) => {
          setGenerating(null);
          setNotice(t("registration.issuedDone", { identifier }));
          await invalidate();
        }}
      />

      <ManualDialog
        scheme={manualFor}
        branches={branches.data ?? []}
        persons={persons.data ?? []}
        onClose={() => setManualFor(null)}
        onDone={async () => {
          setManualFor(null);
          setNotice(t("registration.manualDone"));
          await invalidate();
        }}
      />

      <ConfirmAction
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.is_active
            ? t("registration.deactivateTitle", { name: confirm.name })
            : t("registration.activateTitle", { name: confirm?.name ?? "" })
        }
        body={
          confirm?.is_active ? t("registration.deactivateBody") : t("registration.activateBody")
        }
        confirmLabel={t("registration.confirm")}
        pending={toggleMutation.isPending}
        onConfirm={() => {
          if (confirm) toggleMutation.mutate(confirm);
        }}
      />
    </div>
  );
}

function schemeToInput(scheme: IdentifierScheme): SchemeInput {
  return {
    name: scheme.name,
    entityType: scheme.entity_type,
    prefix: scheme.prefix,
    suffix: scheme.suffix,
    separator: scheme.separator,
    includeYear: scheme.include_year,
    academicYear: scheme.academic_year ?? "",
    includeBranchCode: scheme.include_branch_code,
    includeDepartmentCode: scheme.include_department_code,
    sequenceLength: scheme.sequence_length,
    startNumber: scheme.start_number,
    resetPolicy: scheme.reset_policy,
    allowManual: scheme.allow_manual,
    isActive: scheme.is_active,
  };
}

function SchemeDialog({
  open,
  scheme,
  onClose,
  onSave,
}: {
  open: boolean;
  scheme: IdentifierScheme | null;
  onClose: () => void;
  onSave: (input: SchemeInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<SchemeInput>(EMPTY);
  const [errors, setErrors] = useState<SchemeErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (scheme?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(scheme ? schemeToInput(scheme) : EMPTY);
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof SchemeInput>(key: K, value: SchemeInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const fieldError = (key: keyof SchemeInput) =>
    errors[key] ? t(`registration.validation.${errors[key]}`) : undefined;
  const preview = previewIdentifier(
    {
      prefix: input.prefix.trim().toUpperCase(),
      suffix: input.suffix.trim().toUpperCase(),
      separator: input.separator,
      include_year: input.includeYear,
      academic_year: input.academicYear.trim() || null,
      include_branch_code: input.includeBranchCode,
      include_department_code: input.includeDepartmentCode,
      sequence_length: Math.min(12, Math.max(1, input.sequenceLength || 1)),
      start_number: input.startNumber || 0,
    },
    input.startNumber || 0,
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateScheme(input);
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

  const toggle = (
    key: "includeYear" | "includeBranchCode" | "includeDepartmentCode" | "allowManual" | "isActive",
    label: string,
  ) => (
    <div className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2">
      <Label htmlFor={`scheme-${key}`}>{label}</Label>
      <Switch
        id={`scheme-${key}`}
        checked={input[key]}
        onCheckedChange={(checked) => set(key, checked)}
      />
    </div>
  );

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
            {scheme ? t("registration.editScheme") : t("registration.newScheme")}
          </DialogTitle>
          <DialogDescription>{t("registration.subtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="scheme-name">{t("registration.name")}</Label>
              <Input
                id="scheme-name"
                value={input.name}
                onChange={(e) => set("name", e.target.value)}
                aria-invalid={Boolean(errors.name)}
              />
              <FieldError message={fieldError("name")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-entity">{t("registration.entityField")}</Label>
              <Select
                value={input.entityType}
                onValueChange={(v) => set("entityType", v)}
                disabled={scheme !== null}
              >
                <SelectTrigger id="scheme-entity" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ENTITY_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`registration.entityType.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {scheme ? (
                <p className="text-xs text-muted-foreground">{t("registration.entityLocked")}</p>
              ) : null}
              <FieldError message={fieldError("entityType")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-prefix">{t("registration.prefix")}</Label>
              <Input
                id="scheme-prefix"
                value={input.prefix}
                dir="ltr"
                maxLength={10}
                onChange={(e) => set("prefix", e.target.value.toUpperCase())}
                aria-invalid={Boolean(errors.prefix)}
              />
              <p className="text-xs text-muted-foreground">{t("registration.affixHint")}</p>
              <FieldError message={fieldError("prefix")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-suffix">{t("registration.suffix")}</Label>
              <Input
                id="scheme-suffix"
                value={input.suffix}
                dir="ltr"
                maxLength={10}
                onChange={(e) => set("suffix", e.target.value.toUpperCase())}
                aria-invalid={Boolean(errors.suffix)}
              />
              <FieldError message={fieldError("suffix")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-separator">{t("registration.separator")}</Label>
              <Select
                value={input.separator === "" ? NONE : input.separator}
                onValueChange={(v) => set("separator", v === NONE ? "" : v)}
              >
                <SelectTrigger id="scheme-separator" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SEPARATORS.map((sep) => (
                    <SelectItem key={sep || NONE} value={sep === "" ? NONE : sep}>
                      {sep === "" ? t("registration.separatorNone") : sep}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={fieldError("separator")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-reset">{t("registration.resetPolicy")}</Label>
              <Select value={input.resetPolicy} onValueChange={(v) => set("resetPolicy", v)}>
                <SelectTrigger id="scheme-reset" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESET_POLICIES.map((policy) => (
                    <SelectItem key={policy} value={policy}>
                      {t(`registration.reset.${policy}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={fieldError("resetPolicy")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-length">{t("registration.sequenceLength")}</Label>
              <Input
                id="scheme-length"
                type="number"
                dir="ltr"
                min={1}
                max={12}
                value={input.sequenceLength}
                onChange={(e) => set("sequenceLength", Number(e.target.value))}
                aria-invalid={Boolean(errors.sequenceLength)}
              />
              <FieldError message={fieldError("sequenceLength")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-start">{t("registration.startNumber")}</Label>
              <Input
                id="scheme-start"
                type="number"
                dir="ltr"
                min={0}
                value={input.startNumber}
                onChange={(e) => set("startNumber", Number(e.target.value))}
                aria-invalid={Boolean(errors.startNumber)}
              />
              <FieldError message={fieldError("startNumber")} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="scheme-year">{t("registration.academicYear")}</Label>
              <Input
                id="scheme-year"
                value={input.academicYear}
                dir="ltr"
                maxLength={4}
                inputMode="numeric"
                onChange={(e) => set("academicYear", e.target.value.replace(/[^0-9]/g, ""))}
                aria-invalid={Boolean(errors.academicYear)}
              />
              <p className="text-xs text-muted-foreground">{t("registration.academicYearHint")}</p>
              <FieldError message={fieldError("academicYear")} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {toggle("includeYear", t("registration.includeYear"))}
            {toggle("includeBranchCode", t("registration.includeBranchCode"))}
            {toggle("includeDepartmentCode", t("registration.includeDepartmentCode"))}
            {toggle("allowManual", t("registration.allowManual"))}
            {toggle("isActive", t("registration.isActive"))}
          </div>
          <div className="rounded-2xl border bg-muted/40 px-4 py-3">
            <p className="text-xs font-semibold text-muted-foreground">
              {t("registration.preview")}
            </p>
            <p dir="ltr" className="mt-1 text-start font-mono text-lg font-bold">
              {preview}
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("registration.previewHint")}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("registration.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending
                ? t("registration.saving")
                : scheme
                  ? t("registration.save")
                  : t("registration.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PersonSelect({
  persons,
  value,
  onChange,
}: {
  persons: { id: string; full_name: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <Label htmlFor="issue-person">{t("registration.person")}</Label>
      <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)}>
        <SelectTrigger id="issue-person" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t("registration.noPerson")}</SelectItem>
          {persons.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.full_name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function GenerateDialog({
  scheme,
  branches,
  departments,
  persons,
  onClose,
  onDone,
}: {
  scheme: IdentifierScheme | null;
  branches: Branch[];
  departments: Department[];
  persons: { id: string; full_name: string }[];
  onClose: () => void;
  onDone: (identifier: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [personId, setPersonId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = scheme?.id ?? null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (scheme) {
      setBranchId("");
      setDepartmentId("");
      setPersonId("");
      setFormError(null);
    }
  }

  const branchRequired = Boolean(
    scheme &&
    (scheme.include_branch_code ||
      scheme.reset_policy === "per_branch" ||
      scheme.reset_policy === "yearly_per_branch"),
  );
  const departmentRequired = Boolean(scheme?.include_department_code);
  const activeBranches = branches.filter((b) => b.status === "active");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!scheme) return;
    if (branchRequired && !branchId) {
      setFormError(t("registration.branchRequired"));
      return;
    }
    if (departmentRequired && !departmentId) {
      setFormError(t("registration.departmentRequired"));
      return;
    }
    setPending(true);
    setFormError(null);
    try {
      const identifier = await generateIdentifier({
        schemeId: scheme.id,
        ...(branchId ? { branchId } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(personId ? { personId } : {}),
      });
      await onDone(identifier);
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={scheme !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("registration.generateTitle", { name: scheme?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("registration.generateHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="generate-branch">{t("registration.branch")}</Label>
            <Select
              value={branchId || NONE}
              onValueChange={(v) => setBranchId(v === NONE ? "" : v)}
            >
              <SelectTrigger id="generate-branch" className="w-full">
                <SelectValue placeholder={t("registration.chooseBranch")} />
              </SelectTrigger>
              <SelectContent>
                {!branchRequired ? (
                  <SelectItem value={NONE}>{t("registration.noBranch")}</SelectItem>
                ) : null}
                {activeBranches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} · {b.code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="generate-department">{t("registration.department")}</Label>
            <Select
              value={departmentId || NONE}
              onValueChange={(v) => setDepartmentId(v === NONE ? "" : v)}
            >
              <SelectTrigger id="generate-department" className="w-full">
                <SelectValue placeholder={t("registration.chooseDepartment")} />
              </SelectTrigger>
              <SelectContent>
                {!departmentRequired ? (
                  <SelectItem value={NONE}>{t("registration.noDepartment")}</SelectItem>
                ) : null}
                {departments
                  .filter((d) => d.status !== "archived")
                  .map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name} · {d.code}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <PersonSelect persons={persons} value={personId} onChange={setPersonId} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("registration.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("registration.issuing") : t("registration.issue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ManualDialog({
  scheme,
  branches,
  persons,
  onClose,
  onDone,
}: {
  scheme: IdentifierScheme | null;
  branches: Branch[];
  persons: { id: string; full_name: string }[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [branchId, setBranchId] = useState("");
  const [personId, setPersonId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = scheme?.id ?? null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (scheme) {
      setValue("");
      setBranchId("");
      setPersonId("");
      setFormError(null);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!scheme) return;
    if (!validateManualIdentifier(value)) {
      setFormError(t("registration.manualInvalid"));
      return;
    }
    setPending(true);
    setFormError(null);
    try {
      await assignManualIdentifier({
        schemeId: scheme.id,
        identifier: value,
        ...(branchId ? { branchId } : {}),
        ...(personId ? { personId } : {}),
      });
      await onDone();
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={scheme !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("registration.manualTitle", { name: scheme?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("registration.manualHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="manual-value">{t("registration.manualValue")}</Label>
            <Input
              id="manual-value"
              value={value}
              dir="ltr"
              maxLength={60}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="manual-branch">{t("registration.branch")}</Label>
            <Select
              value={branchId || NONE}
              onValueChange={(v) => setBranchId(v === NONE ? "" : v)}
            >
              <SelectTrigger id="manual-branch" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("registration.noBranch")}</SelectItem>
                {branches
                  .filter((b) => b.status !== "archived")
                  .map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name} · {b.code}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <PersonSelect persons={persons} value={personId} onChange={setPersonId} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("registration.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("registration.issuing") : t("registration.manual")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function IssuedTab({
  orgId,
  schemes,
  branches,
  persons,
  fmtDate,
}: {
  orgId: string;
  schemes: IdentifierScheme[];
  branches: Branch[];
  persons: { id: string; full_name: string }[];
  fmtDate: (value: string) => string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [schemeId, setSchemeId] = useState("all");
  const [kind, setKind] = useState("all");
  const [page, setPage] = useState(1);
  const issued = useQuery(issuedOptions(orgId, { page, query, schemeId, manual: kind }));
  const schemeById = useMemo(() => new Map(schemes.map((s) => [s.id, s])), [schemes]);
  const branchById = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const personById = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);
  const total = issued.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const searching = Boolean(query) || schemeId !== "all" || kind !== "all";

  return (
    <div className="space-y-5">
      <div className="notebook-surface ledger-margin flex flex-wrap items-center gap-3 p-3">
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
            placeholder={t("registration.searchIssued")}
            aria-label={t("registration.searchIssued")}
            className="h-11 rounded-lg ps-9"
          />
        </div>
        <Select
          value={schemeId}
          onValueChange={(v) => {
            setSchemeId(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-11 w-52 rounded-lg" aria-label={t("registration.colScheme")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("registration.allSchemes")}</SelectItem>
            {schemes.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={kind}
          onValueChange={(v) => {
            setKind(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-11 w-44 rounded-lg" aria-label={t("registration.colKind")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("registration.allKinds")}</SelectItem>
            <SelectItem value="generated">{t("registration.kindGenerated")}</SelectItem>
            <SelectItem value="manual">{t("registration.kindManual")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {issued.isLoading ? (
        <LoadingState />
      ) : issued.isError ? (
        <ErrorState title={t("registration.listError")} onRetry={() => void issued.refetch()} />
      ) : (issued.data?.rows.length ?? 0) === 0 ? (
        searching ? (
          <EmptyState
            title={t("registration.emptySearch")}
            hint={t("registration.emptySearchHint")}
          />
        ) : (
          <EmptyState
            title={t("registration.emptyIssued")}
            hint={t("registration.emptyIssuedHint")}
          />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("registration.resultsCount", { count: total })}
          </p>
          <div className="notebook-surface overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("registration.colIdentifier")}</TableHead>
                  <TableHead>{t("registration.colScheme")}</TableHead>
                  <TableHead>{t("registration.colKind")}</TableHead>
                  <TableHead>{t("registration.colBranch")}</TableHead>
                  <TableHead>{t("registration.colPerson")}</TableHead>
                  <TableHead>{t("registration.colIssuedAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(issued.data?.rows ?? []).map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <span
                        dir="ltr"
                        className="inline-block rounded-md border bg-background px-2 py-1 font-mono text-sm font-semibold"
                      >
                        {row.identifier}
                      </span>
                    </TableCell>
                    <TableCell>{schemeById.get(row.scheme_id)?.name ?? "—"}</TableCell>
                    <TableCell>
                      <Badge
                        variant={row.is_manual ? "outline" : "secondary"}
                        className="rounded-md"
                      >
                        {row.is_manual
                          ? t("registration.kindManual")
                          : t("registration.kindGenerated")}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {row.branch_id ? (branchById.get(row.branch_id)?.name ?? "—") : "—"}
                    </TableCell>
                    <TableCell>
                      {row.person_id ? (personById.get(row.person_id)?.full_name ?? "—") : "—"}
                    </TableCell>
                    <TableCell>{fmtDate(row.issued_at)}</TableCell>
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
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t("registration.prevPage")}
              </Button>
              <span aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
                {t("registration.pageOf", { page, pages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                {t("registration.nextPage")}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function CodesTab({
  orgId,
  canCreateCode,
  persons,
  fmtDate,
}: {
  orgId: string;
  canCreateCode: boolean;
  persons: { id: string; full_name: string }[];
  fmtDate: (value: string) => string;
}) {
  const { t } = useTranslation();
  const ctx = useCtx();
  const queryClient = useQueryClient();
  const codes = useQuery(registrationCodesOptions(orgId));
  const [creating, setCreating] = useState(false);
  const [purpose, setPurpose] = useState("enrollment");
  const [days, setDays] = useState(7);
  const [personId, setPersonId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const personById = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);

  const createMutation = useMutation({
    mutationFn: () =>
      createRegistrationCode(orgId, ctx.data?.user_id ?? "", {
        purpose,
        expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
        ...(personId ? { personId } : {}),
      }),
    onSuccess: async () => {
      setCreating(false);
      setNotice(t("registration.codeCreated"));
      await queryClient.invalidateQueries({ queryKey: ["org", orgId, "registration-codes"] });
    },
    onError: (error) => setFormError(t(errorKey(error))),
  });

  return (
    <div className="space-y-5">
      <p className="notebook-surface ledger-margin p-4 text-sm leading-6 text-muted-foreground">
        {t("registration.codesHint")}
      </p>
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {canCreateCode ? (
        <div className="flex">
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Ticket className="size-4" aria-hidden />
            {t("registration.newCode")}
          </Button>
        </div>
      ) : null}
      {codes.isLoading ? (
        <LoadingState />
      ) : codes.isError ? (
        <ErrorState title={t("registration.listError")} onRetry={() => void codes.refetch()} />
      ) : (codes.data?.length ?? 0) === 0 ? (
        <EmptyState
          title={t("registration.emptyCodes")}
          hint={t("registration.emptyCodesHint")}
          action={
            canCreateCode ? (
              <Button onClick={() => setCreating(true)}>{t("registration.newCode")}</Button>
            ) : undefined
          }
        />
      ) : (
        <div className="notebook-surface overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("registration.colCode")}</TableHead>
                <TableHead>{t("registration.colPurpose")}</TableHead>
                <TableHead>{t("registration.colPerson")}</TableHead>
                <TableHead>{t("registration.colCodeState")}</TableHead>
                <TableHead>{t("registration.colExpires")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(codes.data ?? []).map((code) => {
                const status = registrationCodeStatus(code);
                return (
                  <TableRow key={code.id}>
                    <TableCell>
                      <span
                        dir="ltr"
                        className="inline-block rounded-md border bg-background px-2 py-1 font-mono text-sm font-semibold"
                      >
                        {code.code}
                      </span>
                    </TableCell>
                    <TableCell>{code.purpose}</TableCell>
                    <TableCell>
                      {code.person_id ? (personById.get(code.person_id)?.full_name ?? "—") : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        className="gap-1.5 rounded-md"
                        variant={
                          status === "open"
                            ? "default"
                            : status === "used"
                              ? "secondary"
                              : "outline"
                        }
                      >
                        <span
                          aria-hidden
                          className={
                            status === "open"
                              ? "size-1.5 rounded-full bg-primary-foreground/80"
                              : status === "used"
                                ? "size-1.5 rounded-full bg-brass"
                                : "size-1.5 rounded-full bg-muted-foreground/60"
                          }
                        />
                        {t(`registration.codeState.${status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>{fmtDate(code.expires_at)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog
        open={creating}
        onOpenChange={(next) => {
          if (!next) setCreating(false);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("registration.newCode")}</DialogTitle>
            <DialogDescription>{t("registration.codesHint")}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!Number.isInteger(days) || days < 1 || days > 365) {
                setFormError(t("errors.invalid"));
                return;
              }
              setFormError(null);
              createMutation.mutate();
            }}
          >
            {formError ? (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="code-purpose">{t("registration.codePurpose")}</Label>
              <Input
                id="code-purpose"
                value={purpose}
                dir="ltr"
                maxLength={60}
                placeholder={t("registration.codePurposePlaceholder")}
                onChange={(e) => setPurpose(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="code-days">{t("registration.codeExpiryDays")}</Label>
              <Input
                id="code-days"
                type="number"
                dir="ltr"
                min={1}
                max={365}
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              />
            </div>
            <PersonSelect persons={persons} value={personId} onChange={setPersonId} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreating(false)}
                disabled={createMutation.isPending}
              >
                {t("registration.cancel")}
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? t("registration.creating") : t("registration.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

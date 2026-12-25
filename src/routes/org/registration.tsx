import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Hash, Pencil, Plus, Power, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorKey } from "@/lib/errors";
import { hasPerm, hasPermAll, ORG_PERMS } from "@/lib/org";
import { branchesOptions, departmentsOptions } from "@/lib/org-api";
import {
  canCreateRegistrationCode,
  canIssueManualIdentifier,
  ENTITY_TYPES,
  filterSchemes,
  parseScopeKey,
  previewIdentifier,
} from "@/lib/phase5";
import {
  createScheme,
  personsOptions,
  schemesOptions,
  sequencesOptions,
  updateScheme,
  type IdentifierScheme,
} from "@/lib/phase5-api";
import { useCtx, useOrgPerms } from "@/lib/session";
import { GenerateDialog, ManualDialog } from "@/components/org/registration/dialogs";
import { schemeToInput } from "@/components/org/registration/helpers";
import { SchemeDialog } from "@/components/org/registration/scheme-dialog";
import { IssuedTab, CodesTab } from "@/components/org/registration/tabs";

export const Route = createFileRoute("/org/registration")({
  head: () => ({ meta: [{ title: "أرقام التسجيل | مدرستي" }] }),
  component: RegistrationPage,
});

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

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Pencil, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import {
  FilterSelect,
  Pagination,
  SchoolStatusBadge,
  SearchBox,
  SelectField,
  TableCard,
  TextField,
} from "@/components/school/shared";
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
import { Label } from "@/components/ui/label";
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
import { branchesOptions } from "@/lib/org-api";
import {
  filterRows,
  paginate,
  STRUCTURE_STATUSES,
  validateSection,
  validateStructure,
  validateTerm,
  validateYear,
  YEAR_STATUSES,
  type SchoolErrors,
} from "@/lib/school";
import {
  gradesOptions,
  saveSection,
  saveStructure,
  saveTerm,
  saveYear,
  schoolPersonsOptions,
  sectionsOptions,
  setStructureStatus,
  staffOptions,
  stagesOptions,
  subjectsOptions,
  termsOptions,
  yearsOptions,
  type StructureTable,
} from "@/lib/school-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/academics")({
  head: () => ({ meta: [{ title: "الهيكل الأكاديمي | مدرستي" }] }),
  component: AcademicsPage,
});

type TabKey = "years" | "terms" | "stages" | "grades" | "subjects" | "sections";
type Row = Record<string, unknown> & { id: string; name: string; code: string; status: string };

const TABS: TabKey[] = ["years", "terms", "stages", "grades", "subjects", "sections"];

function AcademicsPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("school.academicsTitle")}
      subtitle={t("school.academicsSubtitle")}
      perm={ORG_PERMS.academicsView}
    >
      {(orgId) => <Academics orgId={orgId} />}
    </RequireOrg>
  );
}

function Academics({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabKey>("years");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<Row | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const years = useQuery(yearsOptions(orgId));
  const terms = useQuery(termsOptions(orgId));
  const stages = useQuery(stagesOptions(orgId));
  const grades = useQuery(gradesOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));

  const canManage = hasPerm(perms.rows, ORG_PERMS.academicsManage);
  const canManageOrgWide = hasPermAll(perms.rows, ORG_PERMS.academicsManage);

  const byTab: Record<
    TabKey,
    { rows: Row[]; loading: boolean; error: boolean; refetch: () => void }
  > = {
    years: {
      rows: (years.data ?? []) as unknown as Row[],
      loading: years.isLoading,
      error: years.isError,
      refetch: () => void years.refetch(),
    },
    terms: {
      rows: (terms.data ?? []) as unknown as Row[],
      loading: terms.isLoading,
      error: terms.isError,
      refetch: () => void terms.refetch(),
    },
    stages: {
      rows: (stages.data ?? []) as unknown as Row[],
      loading: stages.isLoading,
      error: stages.isError,
      refetch: () => void stages.refetch(),
    },
    grades: {
      rows: (grades.data ?? []) as unknown as Row[],
      loading: grades.isLoading,
      error: grades.isError,
      refetch: () => void grades.refetch(),
    },
    subjects: {
      rows: (subjects.data ?? []) as unknown as Row[],
      loading: subjects.isLoading,
      error: subjects.isError,
      refetch: () => void subjects.refetch(),
    },
    sections: {
      rows: (sections.data ?? []) as unknown as Row[],
      loading: sections.isLoading,
      error: sections.isError,
      refetch: () => void sections.refetch(),
    },
  };
  const current = byTab[tab];
  const filtered = useMemo(
    () => filterRows(current.rows, query, status, (r) => [r.name, r.code]),
    [current.rows, query, status],
  );
  const { pages, safePage, pageRows } = paginate(filtered, page, PAGE_SIZE);
  const searching = Boolean(query) || status !== "all";

  const nameOf = (rows: { id: string; name: string }[] | undefined, id: unknown) =>
    rows?.find((r) => r.id === id)?.name ?? t("school.none");
  const personName = (staffId: unknown) => {
    const member = (staff.data ?? []).find((m) => m.id === staffId);
    return member
      ? ((persons.data ?? []).find((p) => p.id === member.person_id)?.full_name ?? t("school.none"))
      : t("school.none");
  };

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "school"] });

  const tableFor = (key: TabKey): string =>
    ({
      years: "academic_years",
      terms: "academic_terms",
      stages: "education_stages",
      grades: "grade_levels",
      subjects: "subjects",
      sections: "class_sections",
    })[key];

  const archiveMutation = useMutation({
    mutationFn: (row: Row) => setStructureStatus(tableFor(tab), row.id, "archived"),
    onSuccess: async () => {
      setConfirm(null);
      setNotice(t("school.saved"));
      await invalidate();
    },
    onError: (error) => {
      setConfirm(null);
      setActionError(t(errorKey(error)));
    },
  });

  const statusOptions = [
    { value: "all", label: t("school.allStatuses") },
    ...(tab === "years" || tab === "terms" ? YEAR_STATUSES : STRUCTURE_STATUSES).map((s) => ({
      value: s,
      label: t(
        `school.${tab === "years" || tab === "terms" ? "yearStatus" : "structureStatus"}.${s}`,
      ),
    })),
  ];

  function extraCells(row: Row) {
    switch (tab) {
      case "years":
        return (
          <>
            <TableCell dir="ltr" className="text-start">
              {String(row["starts_on"])} → {String(row["ends_on"])}
            </TableCell>
            <TableCell>{row["is_current"] ? <Badge>{t("school.current")}</Badge> : null}</TableCell>
          </>
        );
      case "terms":
        return (
          <>
            <TableCell>{nameOf(years.data, row["academic_year_id"])}</TableCell>
            <TableCell dir="ltr" className="text-start">
              {String(row["starts_on"])} → {String(row["ends_on"])}
            </TableCell>
          </>
        );
      case "grades":
        return <TableCell>{nameOf(stages.data, row["stage_id"])}</TableCell>;
      case "subjects":
        return (
          <>
            <TableCell>{nameOf(grades.data, row["grade_level_id"])}</TableCell>
            <TableCell>
              {row["weekly_periods"] ? String(row["weekly_periods"]) : t("school.none")}
            </TableCell>
          </>
        );
      case "sections":
        return (
          <>
            <TableCell>{nameOf(branches.data, row["branch_id"])}</TableCell>
            <TableCell>{nameOf(grades.data, row["grade_level_id"])}</TableCell>
            <TableCell>{nameOf(years.data, row["academic_year_id"])}</TableCell>
            <TableCell>{String(row["capacity"])}</TableCell>
            <TableCell>{personName(row["homeroom_staff_id"])}</TableCell>
          </>
        );
      default:
        return null;
    }
  }

  const extraHeads: Record<TabKey, string[]> = {
    years: [t("school.colPeriod"), ""],
    terms: [t("school.colYear"), t("school.colPeriod")],
    stages: [],
    grades: [t("school.colStage")],
    subjects: [t("school.colGrade"), t("school.colWeeklyPeriods")],
    sections: [
      t("school.colBranch"),
      t("school.colGrade"),
      t("school.colYear"),
      t("school.colCapacity"),
      t("school.colHomeroom"),
    ],
  };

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

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as TabKey);
          setPage(1);
          setStatus("all");
        }}
      >
        <TabsList className="flex h-auto flex-wrap justify-start">
          {TABS.map((key) => (
            <TabsTrigger key={key} value={key}>
              {t(`school.tabs.${key}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="space-y-5 pt-4">
          <div className="flex flex-wrap items-center gap-3 rounded-[1.75rem] border bg-card p-3 shadow-[var(--shadow-card)]">
            <SearchBox
              value={query}
              label={t("school.search")}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
            />
            <FilterSelect
              value={status}
              label={t("school.colStatus")}
              options={statusOptions}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
            />
            {(tab === "sections" ? canManage : canManageOrgWide) ? (
              <Button
                className="ms-auto min-h-11 rounded-xl px-5"
                onClick={() => setCreating(true)}
              >
                <Plus className="size-4" aria-hidden />
                {t(
                  `school.new${tab === "years" ? "Year" : tab === "terms" ? "Term" : tab === "stages" ? "Stage" : tab === "grades" ? "Grade" : tab === "subjects" ? "Subject" : "Section"}`,
                )}
              </Button>
            ) : null}
          </div>

          {current.loading || perms.loading ? (
            <LoadingState />
          ) : current.error ? (
            <ErrorState title={t("school.listError")} onRetry={current.refetch} />
          ) : filtered.length === 0 ? (
            searching ? (
              <EmptyState title={t("school.emptySearch")} hint={t("school.emptySearchHint")} />
            ) : (
              <EmptyState title={t("school.emptyTitle")} hint={t("school.emptyHint")} />
            )
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {t("school.resultsCount", { count: filtered.length })}
              </p>
              <TableCard>
                <Table scrollable>
                  <TableHeader sticky>
                    <TableRow>
                      <TableHead>{t("school.colName")}</TableHead>
                      <TableHead>{t("school.colCode")}</TableHead>
                      {extraHeads[tab].map((head, i) => (
                        <TableHead key={i}>{head}</TableHead>
                      ))}
                      <TableHead>{t("school.colStatus")}</TableHead>
                      <TableHead>{t("school.colActions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageRows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="font-semibold">{row.name}</TableCell>
                        <TableCell>
                          <span dir="ltr" className="font-mono text-xs">
                            {row.code}
                          </span>
                        </TableCell>
                        {extraCells(row)}
                        <TableCell>
                          <SchoolStatusBadge
                            status={row.status}
                            group={
                              tab === "years" || tab === "terms" ? "yearStatus" : "structureStatus"
                            }
                          />
                        </TableCell>
                        <TableCell>
                          {(tab === "sections" ? canManage : canManageOrgWide) ? (
                            <div className="flex flex-wrap gap-1">
                              <Button variant="ghost" size="sm" onClick={() => setEditing(row)}>
                                <Pencil className="size-4" aria-hidden />
                                {t("school.edit")}
                              </Button>
                              {row.status !== "archived" ? (
                                <Button variant="ghost" size="sm" onClick={() => setConfirm(row)}>
                                  <Archive className="size-4" aria-hidden />
                                  {t("school.archive")}
                                </Button>
                              ) : null}
                            </div>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
              <Pagination page={safePage} pages={pages} onPage={setPage} />
            </>
          )}
        </TabsContent>
      </Tabs>

      <StructureDialog
        open={creating || editing !== null}
        tab={tab}
        row={editing}
        orgId={orgId}
        userId={ctx.data?.user_id ?? ""}
        lookups={{
          years: years.data ?? [],
          stages: stages.data ?? [],
          grades: grades.data ?? [],
          branches: (branches.data ?? []).filter((b) => b.status === "active"),
          staff: (staff.data ?? [])
            .filter((m) => m.status === "active")
            .map((m) => ({
              id: m.id,
              name: (persons.data ?? []).find((p) => p.id === m.person_id)?.full_name ?? m.id,
            })),
        }}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSaved={async () => {
          setNotice(t("school.saved"));
          await invalidate();
        }}
      />

      <ConfirmAction
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={t("school.archiveTitle", { name: confirm?.name ?? "" })}
        body={t("school.archiveBody")}
        confirmLabel={t("school.archive")}
        pending={archiveMutation.isPending}
        onConfirm={() => {
          if (confirm) archiveMutation.mutate(confirm);
        }}
      />
    </div>
  );
}

type Lookups = {
  years: { id: string; name: string; starts_on: string; ends_on: string }[];
  stages: { id: string; name: string }[];
  grades: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  staff: { id: string; name: string }[];
};

const EMPTY_FORM: Record<string, string> = {
  name: "",
  nameEn: "",
  code: "",
  status: "active",
  startsOn: "",
  endsOn: "",
  sortOrder: "0",
  academicYearId: "",
  stageId: "",
  gradeLevelId: "",
  weeklyPeriods: "",
  branchId: "",
  homeroomStaffId: "",
  capacity: "40",
};

function StructureDialog({
  open,
  tab,
  row,
  orgId,
  userId,
  lookups,
  onClose,
  onSaved,
}: {
  open: boolean;
  tab: TabKey;
  row: Row | null;
  orgId: string;
  userId: string;
  lookups: Lookups;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState<Record<string, string>>(EMPTY_FORM);
  const [isCurrent, setIsCurrent] = useState(false);
  const [errors, setErrors] = useState<SchoolErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? `${tab}:${row?.id ?? "new"}` : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      const str = (key: string) => (row?.[key] == null ? "" : String(row[key]));
      setForm({
        ...EMPTY_FORM,
        name: str("name"),
        nameEn: str("name_en"),
        code: str("code"),
        status: str("status") || (tab === "years" || tab === "terms" ? "planned" : "active"),
        startsOn: str("starts_on"),
        endsOn: str("ends_on"),
        sortOrder: str("sort_order") || "0",
        academicYearId: str("academic_year_id"),
        stageId: str("stage_id"),
        gradeLevelId: str("grade_level_id"),
        weeklyPeriods: str("weekly_periods"),
        branchId: str("branch_id"),
        homeroomStaffId: str("homeroom_staff_id"),
        capacity: str("capacity") || "40",
      });
      setIsCurrent(Boolean(row?.["is_current"]));
      setErrors({});
      setFormError(null);
    }
  }

  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const err = (key: string) => (errors[key] ? t(`school.validation.${errors[key]}`) : undefined);
  const statuses = tab === "years" || tab === "terms" ? YEAR_STATUSES : STRUCTURE_STATUSES;
  const statusGroup = tab === "years" || tab === "terms" ? "yearStatus" : "structureStatus";
  const titleKey = `school.${row ? "edit" : "new"}${tab === "years" ? "Year" : tab === "terms" ? "Term" : tab === "stages" ? "Stage" : tab === "grades" ? "Grade" : tab === "subjects" ? "Subject" : "Section"}`;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    let fieldErrors: SchoolErrors;
    if (tab === "years") {
      fieldErrors = validateYear({
        name: form["name"] ?? "",
        code: form["code"] ?? "",
        startsOn: form["startsOn"] ?? "",
        endsOn: form["endsOn"] ?? "",
        status: form["status"] ?? "",
        isCurrent,
      });
    } else if (tab === "terms") {
      fieldErrors = validateTerm(
        {
          academicYearId: form["academicYearId"] ?? "",
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          startsOn: form["startsOn"] ?? "",
          endsOn: form["endsOn"] ?? "",
          status: form["status"] ?? "",
          sortOrder: form["sortOrder"] ?? "0",
        },
        lookups.years as never,
      );
    } else if (tab === "sections") {
      fieldErrors = validateSection({
        branchId: form["branchId"] ?? "",
        gradeLevelId: form["gradeLevelId"] ?? "",
        academicYearId: form["academicYearId"] ?? "",
        homeroomStaffId: form["homeroomStaffId"] ?? "",
        name: form["name"] ?? "",
        code: form["code"] ?? "",
        capacity: form["capacity"] ?? "",
        status: form["status"] ?? "",
      });
    } else {
      fieldErrors = validateStructure({
        name: form["name"] ?? "",
        nameEn: form["nameEn"] ?? "",
        code: form["code"] ?? "",
        sortOrder: form["sortOrder"] ?? "0",
        status: form["status"] ?? "",
        stageId: form["stageId"] ?? "",
        gradeLevelId: form["gradeLevelId"] ?? "",
        weeklyPeriods: form["weeklyPeriods"] ?? "",
      });
    }
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      if (tab === "years") {
        await saveYear(orgId, userId, row?.id ?? null, {
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          startsOn: form["startsOn"] ?? "",
          endsOn: form["endsOn"] ?? "",
          status: form["status"] ?? "planned",
          isCurrent,
        });
      } else if (tab === "terms") {
        await saveTerm(orgId, userId, row?.id ?? null, {
          academicYearId: form["academicYearId"] ?? "",
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          startsOn: form["startsOn"] ?? "",
          endsOn: form["endsOn"] ?? "",
          status: form["status"] ?? "planned",
          sortOrder: form["sortOrder"] ?? "0",
        });
      } else if (tab === "sections") {
        await saveSection(orgId, userId, row?.id ?? null, {
          branchId: form["branchId"] ?? "",
          gradeLevelId: form["gradeLevelId"] ?? "",
          academicYearId: form["academicYearId"] ?? "",
          homeroomStaffId: form["homeroomStaffId"] ?? "",
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          capacity: form["capacity"] ?? "40",
          status: form["status"] ?? "active",
        });
      } else {
        const table: StructureTable =
          tab === "stages" ? "education_stages" : tab === "grades" ? "grade_levels" : "subjects";
        await saveStructure(table, orgId, userId, row?.id ?? null, {
          name: form["name"] ?? "",
          nameEn: form["nameEn"] ?? "",
          code: form["code"] ?? "",
          sortOrder: form["sortOrder"] ?? "0",
          status: form["status"] ?? "active",
          stageId: form["stageId"] ?? "",
          gradeLevelId: form["gradeLevelId"] ?? "",
          weeklyPeriods: form["weeklyPeriods"] ?? "",
        });
      }
      await onSaved();
      onClose();
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  const noneOption = { value: "", label: t("school.none") };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-[1.75rem] p-5 sm:max-w-lg sm:p-6">
        <DialogHeader>
          <DialogTitle>{t(titleKey)}</DialogTitle>
          <DialogDescription>{t("school.academicsSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <TextField
            id="structure-name"
            label={t("school.name")}
            value={form["name"] ?? ""}
            error={err("name")}
            onChange={(v) => set("name", v)}
          />
          {tab === "stages" || tab === "grades" || tab === "subjects" ? (
            <TextField
              id="structure-name-en"
              label={t("school.nameEn")}
              value={form["nameEn"] ?? ""}
              onChange={(v) => set("nameEn", v)}
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="structure-code"
              label={t("school.code")}
              value={form["code"] ?? ""}
              dir="ltr"
              hint={t("school.codeHint")}
              error={err("code")}
              onChange={(v) => set("code", v.toUpperCase())}
            />
            <SelectField
              id="structure-status"
              label={t("school.statusField")}
              value={form["status"] ?? ""}
              error={err("status")}
              options={statuses.map((s) => ({ value: s, label: t(`school.${statusGroup}.${s}`) }))}
              onChange={(v) => set("status", v)}
            />
          </div>

          {tab === "years" || tab === "terms" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="structure-starts"
                type="date"
                label={t("school.startsOn")}
                value={form["startsOn"] ?? ""}
                error={err("startsOn")}
                onChange={(v) => set("startsOn", v)}
              />
              <TextField
                id="structure-ends"
                type="date"
                label={t("school.endsOn")}
                value={form["endsOn"] ?? ""}
                error={err("endsOn")}
                onChange={(v) => set("endsOn", v)}
              />
            </div>
          ) : null}
          {tab === "years" ? (
            <div className="flex items-start gap-3">
              <Checkbox
                id="year-current"
                checked={isCurrent}
                onCheckedChange={(v) => setIsCurrent(v === true)}
              />
              <div>
                <Label htmlFor="year-current">{t("school.isCurrent")}</Label>
                <p className="text-xs text-muted-foreground">{t("school.isCurrentHint")}</p>
                {errors["isCurrent"] ? (
                  <p role="alert" className="text-sm text-destructive">
                    {err("isCurrent")}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
          {tab === "terms" || tab === "sections" ? (
            <SelectField
              id="structure-year"
              label={t("school.yearField")}
              value={form["academicYearId"] ?? ""}
              error={err("academicYearId")}
              options={lookups.years.map((y) => ({ value: y.id, label: y.name }))}
              onChange={(v) => set("academicYearId", v)}
            />
          ) : null}
          {tab === "grades" || tab === "subjects" ? (
            <SelectField
              id="structure-stage"
              label={t("school.stageField")}
              value={form["stageId"] ?? ""}
              options={[noneOption, ...lookups.stages.map((s) => ({ value: s.id, label: s.name }))]}
              onChange={(v) => set("stageId", v)}
            />
          ) : null}
          {tab === "subjects" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                id="structure-grade"
                label={t("school.gradeField")}
                value={form["gradeLevelId"] ?? ""}
                options={[
                  noneOption,
                  ...lookups.grades.map((g) => ({ value: g.id, label: g.name })),
                ]}
                onChange={(v) => set("gradeLevelId", v)}
              />
              <TextField
                id="structure-periods"
                type="number"
                label={t("school.weeklyPeriods")}
                value={form["weeklyPeriods"] ?? ""}
                error={err("weeklyPeriods")}
                onChange={(v) => set("weeklyPeriods", v)}
              />
            </div>
          ) : null}
          {tab === "sections" ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  id="section-branch"
                  label={t("school.branchField")}
                  value={form["branchId"] ?? ""}
                  error={err("branchId")}
                  options={lookups.branches.map((b) => ({ value: b.id, label: b.name }))}
                  onChange={(v) => set("branchId", v)}
                />
                <SelectField
                  id="section-grade"
                  label={t("school.gradeField")}
                  value={form["gradeLevelId"] ?? ""}
                  error={err("gradeLevelId")}
                  options={lookups.grades.map((g) => ({ value: g.id, label: g.name }))}
                  onChange={(v) => set("gradeLevelId", v)}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  id="section-capacity"
                  type="number"
                  label={t("school.capacity")}
                  value={form["capacity"] ?? ""}
                  error={err("capacity")}
                  onChange={(v) => set("capacity", v)}
                />
                <SelectField
                  id="section-homeroom"
                  label={t("school.homeroomField")}
                  value={form["homeroomStaffId"] ?? ""}
                  options={[
                    noneOption,
                    ...lookups.staff.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                  onChange={(v) => set("homeroomStaffId", v)}
                />
              </div>
            </>
          ) : null}
          {tab === "terms" || tab === "stages" || tab === "grades" ? (
            <TextField
              id="structure-sort"
              type="number"
              label={t("school.sortOrder")}
              value={form["sortOrder"] ?? "0"}
              error={err("sortOrder")}
              onChange={(v) => set("sortOrder", v)}
            />
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("school.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("school.saving") : row ? t("school.save") : t("school.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

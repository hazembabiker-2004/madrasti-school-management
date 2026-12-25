import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Pencil, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import {
  FilterSelect,
  Pagination,
  SchoolStatusBadge,
  SearchBox,
  TableCard,
} from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { filterRows, paginate, STRUCTURE_STATUSES, YEAR_STATUSES } from "@/lib/school";
import {
  gradesOptions,
  schoolPersonsOptions,
  sectionsOptions,
  setStructureStatus,
  staffOptions,
  stagesOptions,
  subjectsOptions,
  termsOptions,
  yearsOptions,
  type DirectInsertTable,
} from "@/lib/school-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";
import { type TabKey, type Row } from "@/components/org/academics/helpers";
import { StructureDialog } from "@/components/org/academics/structure-dialog";

export const Route = createFileRoute("/org/academics")({
  head: () => ({ meta: [{ title: "الهيكل الأكاديمي | مدرستي" }] }),
  component: AcademicsPage,
});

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
      rows: years.data ?? [],
      loading: years.isLoading,
      error: years.isError,
      refetch: () => void years.refetch(),
    },
    terms: {
      rows: terms.data ?? [],
      loading: terms.isLoading,
      error: terms.isError,
      refetch: () => void terms.refetch(),
    },
    stages: {
      rows: stages.data ?? [],
      loading: stages.isLoading,
      error: stages.isError,
      refetch: () => void stages.refetch(),
    },
    grades: {
      rows: grades.data ?? [],
      loading: grades.isLoading,
      error: grades.isError,
      refetch: () => void grades.refetch(),
    },
    subjects: {
      rows: subjects.data ?? [],
      loading: subjects.isLoading,
      error: subjects.isError,
      refetch: () => void subjects.refetch(),
    },
    sections: {
      rows: sections.data ?? [],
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

  const tableFor = (key: TabKey): DirectInsertTable =>
    (
      ({
        years: "academic_years",
        terms: "academic_terms",
        stages: "education_stages",
        grades: "grade_levels",
        subjects: "subjects",
        sections: "class_sections",
      }) satisfies Record<TabKey, DirectInsertTable>
    )[key];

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
              {String(row.starts_on)} → {String(row.ends_on)}
            </TableCell>
            <TableCell>{row.is_current ? <Badge>{t("school.current")}</Badge> : null}</TableCell>
          </>
        );
      case "terms":
        return (
          <>
            <TableCell>{nameOf(years.data, row.academic_year_id)}</TableCell>
            <TableCell dir="ltr" className="text-start">
              {String(row.starts_on)} → {String(row.ends_on)}
            </TableCell>
          </>
        );
      case "grades":
        return <TableCell>{nameOf(stages.data, row.stage_id)}</TableCell>;
      case "subjects":
        return (
          <>
            <TableCell>{nameOf(grades.data, row.grade_level_id)}</TableCell>
            <TableCell>
              {row.weekly_periods ? String(row.weekly_periods) : t("school.none")}
            </TableCell>
          </>
        );
      case "sections":
        return (
          <>
            <TableCell>{nameOf(branches.data, row.branch_id)}</TableCell>
            <TableCell>{nameOf(grades.data, row.grade_level_id)}</TableCell>
            <TableCell>{nameOf(years.data, row.academic_year_id)}</TableCell>
            <TableCell>{String(row.capacity)}</TableCell>
            <TableCell>{personName(row.homeroom_staff_id)}</TableCell>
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
          <div className="flex flex-wrap items-center gap-3">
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
              <Button className="ms-auto" onClick={() => setCreating(true)}>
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
                <Table>
                  <TableHeader>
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

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PrintButton, PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import {
  FilterSelect,
  Pagination,
  SearchBox,
  SelectField,
  TableCard,
  TextField,
} from "@/components/school/shared";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ATTENDANCE_STATUSES,
  attendanceStatusVariant,
  localTodayIso,
  sortSummary,
  validateReportRange,
} from "@/lib/attendance";
import { reportRecordsOptions, reportSessionsOptions, summaryOptions } from "@/lib/attendance-api";
import { fmtDate, fmtPercent, usePrefs } from "@/lib/prefs";
import { paginate } from "@/lib/school";
import { PAGE_SIZE, useCtx } from "@/lib/session";
import { searchArabic } from "@/lib/ux/arabic-search";
import { todayIso, useSchoolNames } from "@/components/org/attendance/helpers";

export function Reports({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const names = useSchoolNames(orgId);
  const account = useCtx();
  const issuedBy = account.data?.account?.display_name ?? account.data?.account?.email ?? undefined;
  const { studentName, studentNumber } = names;
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return localTodayIso(d);
  });
  const [to, setTo] = useState(todayIso());
  const [branchId, setBranchId] = useState("all");
  const [sectionId, setSectionId] = useState("all");
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const rangeError = validateReportRange(from, to);
  const filters = { from, to, branchId, sectionId };
  const summary = useQuery({ ...summaryOptions(orgId, filters), enabled: !rangeError });
  const sessions = useQuery({ ...reportSessionsOptions(orgId, filters), enabled: !rangeError });
  const sessionIds = useMemo(() => (sessions.data ?? []).map((s) => s.id), [sessions.data]);
  const records = useQuery(reportRecordsOptions(orgId, sessionIds));
  const sessionById = useMemo(
    () => new Map((sessions.data ?? []).map((s) => [s.id, s])),
    [sessions.data],
  );

  const absenceRows = useMemo(() => {
    const rows = (records.data ?? []).filter(
      (r) => r.status !== "present" && (status === "all" || r.status === status),
    );
    return searchArabic(
      rows,
      query,
      (r) => [studentName(r.student_id), studentNumber(r.student_id)],
      { emptyQuery: "all" },
    )
      .map((result) => result.item)
      .sort((a, b) =>
        (sessionById.get(b.session_id)?.session_date ?? "").localeCompare(
          sessionById.get(a.session_id)?.session_date ?? "",
        ),
      );
  }, [records.data, status, query, sessionById, studentName, studentNumber]);
  const { pages, safePage, pageRows } = paginate(absenceRows, page, PAGE_SIZE);
  const summaryRows = sortSummary(summary.data ?? []);

  if (names.loading) return <LoadingState />;
  if (names.error) return <ErrorState title={t("attendance.loadError")} />;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 notebook-surface p-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
        <TextField
          id="rep-from"
          label={t("attendance.from")}
          type="date"
          value={from}
          onChange={setFrom}
        />
        <TextField
          id="rep-to"
          label={t("attendance.to")}
          type="date"
          value={to}
          onChange={setTo}
          error={rangeError ? t(`attendance.validation.${rangeError}`) : undefined}
        />
        <SelectField
          id="rep-branch"
          label={t("attendance.branch")}
          value={branchId}
          onChange={(v) => {
            setBranchId(v);
            setSectionId("all");
            setPage(1);
          }}
          options={[
            { value: "all", label: t("attendance.allBranches") },
            ...(names.branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        <SelectField
          id="rep-section"
          label={t("attendance.section")}
          value={sectionId}
          onChange={setSectionId}
          options={[
            { value: "all", label: t("attendance.allSections") },
            ...(names.sections.data ?? [])
              .filter((s) => branchId === "all" || s.branch_id === branchId)
              .map((s) => ({ value: s.id, label: names.sectionLabel(s.id) })),
          ]}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">{t("attendance.draftsExcluded")}</p>
        <span className="ms-auto">
          <PrintButton
            label={t("states.print")}
            disabled={
              Boolean(rangeError) ||
              summary.isLoading ||
              sessions.isLoading ||
              summary.isError ||
              sessions.isError ||
              records.isError ||
              (summaryRows.length === 0 && absenceRows.length === 0)
            }
          />
        </span>
      </div>
      {rangeError ? null : summary.isLoading || sessions.isLoading ? (
        <LoadingState />
      ) : summary.isError || sessions.isError || records.isError ? (
        <ErrorState
          title={t("attendance.loadError")}
          onRetry={() => {
            void summary.refetch();
            void sessions.refetch();
            void records.refetch();
          }}
        />
      ) : summaryRows.length === 0 && absenceRows.length === 0 ? (
        <EmptyState title={t("attendance.emptyReport")} hint={t("attendance.emptyReportHint")} />
      ) : (
        <>
          <PrintHeader
            title={t("attendance.tabs.reports")}
            organization={orgName}
            branch={
              branchId === "all"
                ? t("attendance.allBranches")
                : (names.branchById.get(branchId)?.name ?? "")
            }
            scope={[
              sectionId === "all" ? t("attendance.allSections") : names.sectionLabel(sectionId),
              `${fmtDate(from, lang)} – ${fmtDate(to, lang)}`,
              status === "all" ? t("attendance.allStatuses") : t(`attendance.status.${status}`),
            ].join(" · ")}
            issuedBy={issuedBy}
          />
          <h2 className="text-lg font-semibold">{t("attendance.summaryTitle")}</h2>
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("attendance.student")}</TableHead>
                  <TableHead>{t("attendance.status.present")}</TableHead>
                  <TableHead>{t("attendance.status.absent")}</TableHead>
                  <TableHead>{t("attendance.status.late")}</TableHead>
                  <TableHead>{t("attendance.status.excused")}</TableHead>
                  <TableHead>{t("attendance.rate")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summaryRows.map((row) => (
                  <TableRow key={row.student_id}>
                    <TableCell className="font-medium">{studentName(row.student_id)}</TableCell>
                    <TableCell className="tabular-nums">{row.present_count}</TableCell>
                    <TableCell className="tabular-nums">{row.absent_count}</TableCell>
                    <TableCell className="tabular-nums">{row.late_count}</TableCell>
                    <TableCell className="tabular-nums">{row.excused_count}</TableCell>
                    <TableCell className="tabular-nums">
                      {row.attendance_rate === null
                        ? "—"
                        : fmtPercent(row.attendance_rate, lang, 1)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>

          <h2 className="text-lg font-semibold">{t("attendance.absenceTitle")}</h2>
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <SearchBox
              value={query}
              label={t("attendance.searchStudent")}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
            />
            <FilterSelect
              value={status}
              label={t("attendance.mark")}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
              options={[
                { value: "all", label: t("attendance.allStatuses") },
                ...ATTENDANCE_STATUSES.filter((s) => s !== "present").map((s) => ({
                  value: s,
                  label: t(`attendance.status.${s}`),
                })),
              ]}
            />
          </div>
          {records.isLoading ? (
            <LoadingState />
          ) : absenceRows.length === 0 ? (
            <EmptyState
              title={t("attendance.emptyAbsence")}
              hint={t("attendance.emptyAbsenceHint")}
            />
          ) : (
            <>
              <div className="print:hidden">
                <TableCard>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("attendance.date")}</TableHead>
                        <TableHead>{t("attendance.student")}</TableHead>
                        <TableHead>{t("attendance.section")}</TableHead>
                        <TableHead>{t("attendance.mark")}</TableHead>
                        <TableHead>{t("attendance.note")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageRows.map((record) => {
                        const session = sessionById.get(record.session_id);
                        return (
                          <TableRow key={record.id}>
                            <TableCell className="tabular-nums">
                              {session?.session_date ?? "—"}
                              {session?.session_type === "period"
                                ? ` · ${t("attendance.period")} ${session.period_number}`
                                : ""}
                            </TableCell>
                            <TableCell className="font-medium">
                              {studentName(record.student_id)}
                            </TableCell>
                            <TableCell>
                              {session ? names.sectionLabel(session.class_section_id) : "—"}
                            </TableCell>
                            <TableCell>
                              <Badge variant={attendanceStatusVariant(record.status)}>
                                {record.status ? t(`attendance.status.${record.status}`) : "—"}
                                {record.status === "late" && record.minutes_late
                                  ? ` · ${record.minutes_late}`
                                  : ""}
                              </Badge>
                            </TableCell>
                            <TableCell>{record.note ?? "—"}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableCard>
                <Pagination page={safePage} pages={pages} onPage={setPage} />
              </div>
              <div className="hidden print:block">
                <TableCard>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("attendance.date")}</TableHead>
                        <TableHead>{t("attendance.student")}</TableHead>
                        <TableHead>{t("attendance.section")}</TableHead>
                        <TableHead>{t("attendance.mark")}</TableHead>
                        <TableHead>{t("attendance.note")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {absenceRows.map((record) => {
                        const session = sessionById.get(record.session_id);
                        return (
                          <TableRow key={record.id}>
                            <TableCell className="tabular-nums">
                              {session?.session_date ?? "—"}
                              {session?.session_type === "period"
                                ? ` · ${t("attendance.period")} ${session.period_number}`
                                : ""}
                            </TableCell>
                            <TableCell className="font-medium">
                              {studentName(record.student_id)}
                            </TableCell>
                            <TableCell>
                              {session ? names.sectionLabel(session.class_section_id) : "—"}
                            </TableCell>
                            <TableCell>
                              {record.status ? t(`attendance.status.${record.status}`) : "—"}
                              {record.status === "late" && record.minutes_late
                                ? ` · ${record.minutes_late}`
                                : ""}
                            </TableCell>
                            <TableCell>{record.note ?? "—"}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableCard>
              </div>
            </>
          )}
          <PrintFooter issuedBy={issuedBy} />
        </>
      )}
    </div>
  );
}

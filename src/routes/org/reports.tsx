import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ChartNoAxesColumn, Download } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { DownloadSheet } from "@/components/app/DownloadProgress";
import { PrintButton, PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { FilterSelect, TableCard, TextField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadProgressView } from "@/lib/download-progress";
import { errorKey } from "@/lib/errors";
import {
  assertCompleteReportExport,
  downloadCsv,
  REPORT_COLUMNS,
  REPORT_KINDS,
  REPORT_PERMS,
  reportCsv,
  reportTotals,
  validateReportRange,
  type ReportKind,
} from "@/lib/notifications";
import { advancedReportOptions, exportAdvancedReport } from "@/lib/notifications-api";
import { hasPermAllWithoutDeny, ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import { fmtDate, orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { useCtx, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/reports")({
  head: () => ({ meta: [{ title: "التقارير المتقدمة | مدرستي" }] }),
  component: ReportsPage,
});

function ReportsPage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("reports.title")}
      subtitle={t("reports.subtitle")}
      perm={ORG_PERMS.reportsView}
    >
      {(orgId, membership) => (
        <Reports orgId={orgId} orgName={localizedOrgName(membership, lang)} />
      )}
    </RequireOrg>
  );
}

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

const NUMERIC_TOTALS: Record<ReportKind, readonly string[]> = {
  attendance: ["marked", "present", "absent", "late", "excused"],
  grades: ["assessments", "scored", "absent", "excused"],
  finance: ["invoiced_total", "collected_total", "outstanding_total", "overdue_total"],
  admissions: ["applications", "enrolled"],
};

function Reports({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const perms = useOrgPerms(orgId);
  const account = useCtx();
  const issuedBy = account.data?.account?.display_name ?? account.data?.account?.email ?? undefined;
  const [kind, setKind] = useState<ReportKind>("attendance");
  const [from, setFrom] = useState(isoDaysAgo(90));
  const [to, setTo] = useState(isoDaysAgo(0));
  const [branchId, setBranchId] = useState("");

  const [exporting, setExporting] = useState(false);
  const [exportDone, setExportDone] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  // دفتر's stamp rests a few seconds after a real export, then the
  // sheet leaves; it never lingers as if work were still running.
  useEffect(() => {
    if (!exportDone) return;
    const timer = setTimeout(() => setExportDone(false), 5000);
    return () => clearTimeout(timer);
  }, [exportDone]);

  const rangeProblem = validateReportRange(from, to);
  const canKind = perms.can(REPORT_PERMS[kind]);
  // Export scope mirrors the server (export_advanced_report, g31-05):
  // a named branch needs reports.export in that branch; exporting
  // every branch needs it organization-wide with no explicit branch
  // deny (A-D2: the server fails the all-branches export closed
  // when any branch is denied, so an org-wide holder denied on one
  // branch exports branch by branch instead). Printing is bound to
  // the same canExport by explicit decision (a printed report is an
  // exported copy; docs/database-security.md), not left as a
  // view-only side door around reports.export.
  const canExport = branchId
    ? perms.canIn(ORG_PERMS.reportsExport, branchId)
    : hasPermAllWithoutDeny(perms.rows, ORG_PERMS.reportsExport);
  const branches = useQuery(branchesOptions(orgId));
  const report = useQuery({
    ...advancedReportOptions(orgId, kind, from, to, branchId),
    enabled: !rangeProblem && canKind,
  });

  const columns = REPORT_COLUMNS[kind];
  const rows = useMemo(() => report.data?.rows ?? [], [report.data]);
  const totals = useMemo(() => reportTotals(rows, NUMERIC_TOTALS[kind]), [rows, kind]);
  const numberFormat = useMemo(
    () => new Intl.NumberFormat(lang === "en" ? "en-GB" : "ar-EG", { maximumFractionDigits: 2 }),
    [lang],
  );

  const formatCell = (column: string, value: string | number | null) => {
    if (value === null || value === undefined) return "—";
    if (column === "status") return t(`reports.enrollmentStatus.${value}`, String(value));
    if (typeof value === "number") {
      return column.endsWith("_pct")
        ? `${numberFormat.format(value)}٪`
        : numberFormat.format(value);
    }
    return value;
  };

  const exportCsv = async () => {
    // Guard in the handler too, not only the disabled button.
    const view = report.data;
    if (!canExport || !canKind || rangeProblem || !view) return;
    setExporting(true);
    setExportDone(false);
    setExportError(null);
    try {
      // Rows come from the server export path, which enforces
      // reports.export; the view rows on screen are never exported
      // directly (g31-05).
      const exported = await exportAdvancedReport(orgId, kind, from, to, branchId);
      // Never download a partial export as if it were complete.
      assertCompleteReportExport(view, exported, { kind, from, to });
      const headers = new Map(columns.map((c) => [c, t(`reports.columns.${c}`)]));
      downloadCsv(`madrasti-${kind}-${from}-${to}.csv`, reportCsv(exported.rows, columns, headers));
      setExportDone(true);
    } catch (error) {
      setExportError(error);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4 print:hidden">
        <Tabs value={kind} onValueChange={(value) => setKind(value as ReportKind)}>
          <TabsList aria-label={t("reports.kind")} className="flex-wrap">
            {REPORT_KINDS.map((value) => (
              <TabsTrigger key={value} value={value}>
                {t(`reports.kinds.${value}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextField
            id="report-from"
            type="date"
            label={t("reports.from")}
            value={from}
            onChange={setFrom}
            {...(rangeProblem ? { error: t(`reports.validation.${rangeProblem}`) } : {})}
          />
          <TextField
            id="report-to"
            type="date"
            label={t("reports.to")}
            value={to}
            onChange={setTo}
          />
          <FilterSelect
            label={t("reports.branch")}
            value={branchId || "__all__"}
            onChange={(value) => setBranchId(value === "__all__" ? "" : value)}
            className="w-full"
            options={[
              { value: "__all__", label: t("reports.allBranches") },
              ...(branches.data ?? [])
                .filter((branch) => branch.status !== "archived")
                .map((branch) => ({ value: branch.id, label: branch.name })),
            ]}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!canExport || exporting || rows.length === 0}
              onClick={() => void exportCsv()}
            >
              <Download className="size-4" aria-hidden />
              {t("reports.exportCsv")}
            </Button>
            <PrintButton
              label={t("reports.print")}
              disabled={
                !canExport ||
                !canKind ||
                Boolean(rangeProblem) ||
                report.isLoading ||
                report.isError ||
                rows.length === 0
              }
            />
          </div>
        </div>
      </div>

      {exporting || exportDone ? (
        <DownloadSheet
          kind="export"
          name={t(`reports.kinds.${kind}`)}
          view={downloadProgressView(exportDone ? "done" : "downloading", 0, null)}
          className="max-w-md"
        />
      ) : null}

      {exportError ? (
        <Alert className="print:hidden">
          <ChartNoAxesColumn className="size-4" aria-hidden />
          <AlertDescription>{t(errorKey(exportError))}</AlertDescription>
        </Alert>
      ) : null}

      {!canKind ? (
        <Alert>
          <ChartNoAxesColumn className="size-4" aria-hidden />
          <AlertDescription>{t("reports.kindForbidden")}</AlertDescription>
        </Alert>
      ) : report.isLoading ? (
        <LoadingState variant="table" />
      ) : report.isError ? (
        <ErrorState title={t(errorKey(report.error))} onRetry={() => void report.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("reports.empty")} hint={t("reports.emptyHint")} />
      ) : (
        <div className={canExport ? "print-landscape space-y-6" : "space-y-6 print:hidden"}>
          <PrintHeader
            title={t(`reports.kinds.${kind}`)}
            subtitle={t("reports.title")}
            organization={orgName}
            branch={
              branchId
                ? ((branches.data ?? []).find((b) => b.id === branchId)?.name ?? "")
                : t("reports.allBranches")
            }
            scope={`${fmtDate(from, lang)} – ${fmtDate(to, lang)}`}
            issuedBy={issuedBy}
          />
          <div className="notebook-surface ledger-margin grid sm:grid-cols-2 lg:grid-cols-4 lg:[&>*]:border-s lg:[&>*:first-child]:border-s-0">
            {NUMERIC_TOTALS[kind].map((column) => (
              <div key={column} className="space-y-1 border-border p-5">
                <p className="text-xs font-medium text-muted-foreground">
                  {t(`reports.columns.${column}`)}
                </p>
                <p className="text-2xl font-bold tabular-nums">
                  {numberFormat.format(totals.get(column) ?? 0)}
                </p>
              </div>
            ))}
          </div>

          {kind === "attendance" ? (
            <Card>
              <CardContent className="space-y-3 p-5">
                {rows.slice(0, 12).map((row, index) => {
                  const pct = typeof row["attendance_pct"] === "number" ? row["attendance_pct"] : 0;
                  return (
                    <div key={index} className="space-y-1">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium">
                          {String(row["branch_name"] ?? "")} · {String(row["section_name"] ?? "")}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {numberFormat.format(pct)}٪
                        </span>
                      </div>
                      <Progress
                        value={Math.min(Math.max(pct, 0), 100)}
                        aria-label={t("reports.columns.attendance_pct")}
                      />
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}

          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  {columns.map((column) => (
                    <TableHead key={column} className="text-start">
                      {t(`reports.columns.${column}`)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, index) => (
                  <TableRow key={index}>
                    {columns.map((column) => (
                      <TableCell key={column} className="tabular-nums">
                        {formatCell(column, row[column] ?? null)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
          <p className="text-xs text-muted-foreground">{t("reports.scopeNote")}</p>
          <PrintFooter issuedBy={issuedBy} />
        </div>
      )}
    </div>
  );
}

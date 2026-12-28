import { useQuery } from "@tanstack/react-query";
import { Award, BookOpen, Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StatusChip, SudanFlag } from "@/components/app/notebook";
import { pastelClass, pastelFor } from "@/components/app/notebook-pastel";
import { PrintFooter, PrintHeader } from "@/components/app/print";
import { Progress } from "@/components/ui/progress";
import { DistributionChart, PercentBar } from "@/components/app/report-ui";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { SelectField, TableCard } from "@/components/school/shared";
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
import { fmtPercent, usePrefs } from "@/lib/prefs";
import { bandVariant, gradeBand, studentResults } from "@/lib/grades";
import { resultsOptions } from "@/lib/grades-api";
import { useCtx } from "@/lib/session";
import { useSchoolNames, type PickerProps } from "@/components/org/grades/helpers";
import { SectionTermPicker } from "@/components/org/grades/section-term-picker";

export function Results({
  orgId,
  orgName,
  sectionId,
  setSectionId,
  termId,
  setTermId,
}: PickerProps & { orgName: string }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const names = useSchoolNames(orgId);
  const { studentName } = names;
  const [studentId, setStudentId] = useState("");
  const results = useQuery(resultsOptions(orgId, sectionId, termId));
  const ranked = useMemo(() => studentResults(results.data ?? []), [results.data]);
  const selected = ranked.find((r) => r.studentId === studentId) ?? null;
  const term = (names.terms.data ?? []).find((item) => item.id === termId);
  const section = (names.sections.data ?? []).find((item) => item.id === sectionId);
  const branchName =
    (names.branches.data ?? []).find((branch) => branch.id === section?.branch_id)?.name ?? "";
  const account = useCtx();
  const issuedBy = account.data?.account?.display_name ?? account.data?.account?.email ?? undefined;
  const printScope = [names.sectionLabel(sectionId), term?.name ?? ""].filter(Boolean).join(" · ");

  if (names.loading) return <LoadingState />;
  if (names.error) return <ErrorState title={t("grades.loadError")} />;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 notebook-surface p-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
        <SectionTermPicker
          orgId={orgId}
          names={names}
          sectionId={sectionId}
          setSectionId={setSectionId}
          termId={termId}
          setTermId={setTermId}
          idPrefix="grr"
        />
        <SelectField
          id="grr-student"
          label={t("grades.reportCard")}
          value={studentId}
          onChange={setStudentId}
          options={[
            { value: "", label: t("grades.pickStudent") },
            ...ranked.map((r) => ({ value: r.studentId, label: studentName(r.studentId) })),
          ]}
        />
        <div className="flex items-end gap-2">
          <Button
            variant="outline"
            disabled={
              // isFetching, not isLoading: a background refetch must
              // not print the stale sheet still on screen.
              !sectionId || !termId || results.isFetching || results.isError || ranked.length === 0
            }
            onClick={() => window.print()}
          >
            <Printer className="size-4" aria-hidden />
            {selected ? t("grades.print") : t("grades.printSection")}
          </Button>
        </div>
      </div>

      {!sectionId || !termId ? (
        <EmptyState title={t("grades.pickSectionTitle")} hint={t("grades.pickSectionHint")} />
      ) : results.isLoading ? (
        <LoadingState />
      ) : results.isError ? (
        <ErrorState title={t("grades.loadError")} onRetry={() => void results.refetch()} />
      ) : ranked.length === 0 ? (
        <EmptyState title={t("grades.emptyResults")} hint={t("grades.emptyResultsHint")} />
      ) : selected ? (
        <div className="space-y-4 notebook-surface ledger-margin p-6">
          <PrintHeader
            title={t("grades.reportCard")}
            organization={orgName}
            branch={branchName}
            scope={`${studentName(selected.studentId)} · ${printScope}`}
            issuedBy={issuedBy}
          />
          <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
            <div>
              <p className="mb-2 flex items-center gap-2">
                <SudanFlag />
                {term?.name ? <StatusChip tone="blue">{term.name}</StatusChip> : null}
              </p>
              <h2 className="text-2xl font-extrabold">{t("grades.reportCard")}</h2>
              <p className="mt-1 font-medium">{studentName(selected.studentId)}</p>
              <p className="text-sm tabular-nums text-muted-foreground" dir="ltr">
                {names.studentNumber(selected.studentId)}
              </p>
            </div>
            <div className="text-sm text-muted-foreground">
              <p>{names.sectionLabel(sectionId)}</p>
              <p>{term?.name ?? "—"}</p>
              <p>
                {t("grades.rank")}:{" "}
                <span className="font-semibold tabular-nums">{selected.rank ?? "—"}</span>
              </p>
            </div>
          </div>
          <Table stickyFirstColumn>
            <TableHeader>
              <TableRow>
                <TableHead>{t("grades.subject")}</TableHead>
                <TableHead className="w-32">{t("grades.percent")}</TableHead>
                <TableHead className="w-32">{t("grades.band")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {selected.subjects.map((subject) => {
                const band = gradeBand(subject.percent);
                return (
                  <TableRow key={subject.subject_id}>
                    <TableCell className="font-medium">
                      <span className="flex items-center gap-2.5">
                        <span
                          aria-hidden
                          className={`grid size-10 shrink-0 place-items-center rounded-[10px] ${pastelClass(pastelFor(subject.subject_id))}`}
                        >
                          <BookOpen className="size-4" aria-hidden />
                        </span>
                        {names.subjectById.get(subject.subject_id)?.name ?? "—"}
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <span className="flex items-center gap-2">
                        <Progress
                          value={subject.percent ?? 0}
                          tone="success"
                          className="w-20"
                          aria-label={names.subjectById.get(subject.subject_id)?.name ?? ""}
                        />
                        <span className="font-display text-lg font-extrabold text-ink-navy">
                          {subject.percent === null ? "—" : fmtPercent(subject.percent, lang)}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      {band ? (
                        <Badge variant={bandVariant(band)}>{t(`grades.bands.${band}`)}</Badge>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              <TableRow className="bg-chip-amber/60">
                <TableCell className="font-bold">
                  <span className="flex items-center gap-2">
                    <Award className="size-5 text-brass" aria-hidden />
                    {t("grades.averagePercent")}
                  </span>
                </TableCell>
                <TableCell className="font-bold tabular-nums">
                  {selected.average === null ? "—" : fmtPercent(selected.average, lang)}
                </TableCell>
                <TableCell>
                  {selected.band ? (
                    <Badge variant={bandVariant(selected.band)}>
                      {t(`grades.bands.${selected.band}`)}
                    </Badge>
                  ) : (
                    "—"
                  )}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <p className="sign-line mt-10 text-xs text-muted-foreground">{t("common.signature")}</p>
          <PrintFooter issuedBy={issuedBy} />
        </div>
      ) : (
        <div className="print-landscape space-y-3">
          <PrintHeader
            title={t("grades.resultsTitle")}
            organization={orgName}
            branch={branchName}
            scope={printScope}
            issuedBy={issuedBy}
          />
          <h2 className="text-lg font-bold">
            {t("grades.resultsTitle")} · {names.sectionLabel(sectionId)} · {term?.name ?? ""}
          </h2>
          <DistributionChart
            title={t("grades.distribution")}
            emptyLabel={t("grades.distributionEmpty")}
            values={ranked.map((r) => r.average)}
            formatPercent={(value) => fmtPercent(value, lang, 0)}
          />
          <TableCard>
            <Table stickyFirstColumn>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">{t("grades.rank")}</TableHead>
                  <TableHead>{t("grades.student")}</TableHead>
                  <TableHead className="w-28">{t("grades.subjectsCount")}</TableHead>
                  <TableHead className="w-44">{t("grades.averagePercent")}</TableHead>
                  <TableHead className="w-32">{t("grades.band")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ranked.map((result) => (
                  <TableRow key={result.studentId}>
                    <TableCell className="font-bold tabular-nums">{result.rank ?? "—"}</TableCell>
                    <TableCell>
                      <p className="font-medium">{studentName(result.studentId)}</p>
                      <p className="text-xs tabular-nums text-muted-foreground" dir="ltr">
                        {names.studentNumber(result.studentId)}
                      </p>
                    </TableCell>
                    <TableCell className="tabular-nums">{result.subjects.length}</TableCell>
                    <TableCell>
                      <PercentBar
                        value={result.average}
                        label={`${t("grades.averagePercent")} — ${studentName(result.studentId)}`}
                        formatPercent={(value) => fmtPercent(value, lang)}
                      />
                    </TableCell>
                    <TableCell>
                      {result.band ? (
                        <Badge variant={bandVariant(result.band)}>
                          {t(`grades.bands.${result.band}`)}
                        </Badge>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
          <PrintFooter issuedBy={issuedBy} />
        </div>
      )}
    </div>
  );
}

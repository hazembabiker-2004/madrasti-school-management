import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Lock, Plus, Printer, RotateCcw, Save, Send, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { PrintFooter, PrintHeader } from "@/components/app/print";
import { DistributionChart, PercentBar } from "@/components/app/report-ui";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { SelectField, TableCard, TextField } from "@/components/school/shared";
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
import { fmtPercent, orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import {
  ASSESSMENT_KINDS,
  assessmentActions,
  canCreateAssessment,
  canRecordAssessment,
  assessmentStatusVariant,
  bandVariant,
  dirtyScoreStudentIds,
  draftErrors,
  entryTotals,
  gradeBand,
  isValidReason,
  mergeScoreDrafts,
  needsSaveBeforeClose,
  studentResults,
  validateAssessmentInput,
  validateDraft,
  type AssessmentKind,
  type GradeScore,
  type ScoreDraft,
  type ScoreStatus,
} from "@/lib/grades";
import {
  archiveAssessment,
  approveAssessment,
  assessmentTeacherOptions,
  assessmentsOptions,
  closeAssessment,
  correctScore,
  createAssessment,
  ownPersonOptions,
  publishAssessment,
  recordNotDeniedOptions,
  reopenAssessment,
  resultsOptions,
  saveScores,
  scoresOptions,
} from "@/lib/grades-api";
import { ORG_PERMS, type OrgPerm } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import {
  enrollmentsOptions,
  gradesOptions,
  personIdentifiersOptions,
  schoolPersonsOptions,
  sectionsOptions,
  staffOptions,
  studentsOptions,
  subjectsOptions,
  termsOptions,
} from "@/lib/school-api";
import { useCtx, useOrgPerms } from "@/lib/session";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/org/grades")({
  head: () => ({ meta: [{ title: "الدرجات والنتائج | مدرستي" }] }),
  component: GradesPage,
});

const todayIso = () => new Date().toISOString().slice(0, 10);

function GradesPage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("grades.title")}
      subtitle={t("grades.subtitle")}
      perm={ORG_PERMS.gradesView}
    >
      {(orgId, membership) => (
        <Grades
          orgId={orgId}
          orgName={localizedOrgName(membership, lang)}
          membershipId={membership.membership_id}
        />
      )}
    </RequireOrg>
  );
}

function Grades({
  orgId,
  orgName,
  membershipId,
}: {
  orgId: string;
  orgName: string;
  membershipId: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("entry");
  const [sectionId, setSectionId] = useState("");
  const [termId, setTermId] = useState("");
  const [entryDirty, setEntryDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        // Leaving the entry tab unmounts the sheet; guard unsaved scores.
        if (entryDirty && value !== tab) setPendingTab(value);
        else setTab(value);
      }}
      className="space-y-5"
    >
      <TabsList className="print:hidden">
        <TabsTrigger value="entry">{t("grades.tabs.entry")}</TabsTrigger>
        <TabsTrigger value="results">{t("grades.tabs.results")}</TabsTrigger>
      </TabsList>
      <TabsContent value="entry">
        <Entry
          orgId={orgId}
          membershipId={membershipId}
          sectionId={sectionId}
          setSectionId={setSectionId}
          termId={termId}
          setTermId={setTermId}
          onDirtyChange={setEntryDirty}
        />
      </TabsContent>
      <TabsContent value="results">
        <Results
          orgId={orgId}
          orgName={orgName}
          sectionId={sectionId}
          setSectionId={setSectionId}
          termId={termId}
          setTermId={setTermId}
        />
      </TabsContent>
      <ConfirmAction
        open={pendingTab !== null}
        onOpenChange={(open) => !open && setPendingTab(null)}
        title={t("grades.discardTitle")}
        body={t("grades.discardBody")}
        confirmLabel={t("grades.discard")}
        pending={false}
        onConfirm={() => {
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
          setEntryDirty(false);
        }}
      />
    </Tabs>
  );
}

function useSchoolNames(orgId: string) {
  const persons = useQuery(schoolPersonsOptions(orgId));
  const students = useQuery(studentsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const gradeLevels = useQuery(gradesOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const terms = useQuery(termsOptions(orgId));
  const identifiers = useQuery(personIdentifiersOptions(orgId));
  const personById = useMemo(
    () => new Map((persons.data ?? []).map((p) => [p.id, p])),
    [persons.data],
  );
  const studentById = useMemo(
    () => new Map((students.data ?? []).map((s) => [s.id, s])),
    [students.data],
  );
  const sectionById = useMemo(
    () => new Map((sections.data ?? []).map((s) => [s.id, s])),
    [sections.data],
  );
  const gradeById = useMemo(
    () => new Map((gradeLevels.data ?? []).map((g) => [g.id, g])),
    [gradeLevels.data],
  );
  const subjectById = useMemo(
    () => new Map((subjects.data ?? []).map((s) => [s.id, s])),
    [subjects.data],
  );
  const studentName = useCallback(
    (studentId: string) => {
      const student = studentById.get(studentId);
      return student ? (personById.get(student.person_id)?.full_name ?? "—") : "—";
    },
    [studentById, personById],
  );
  const studentNumber = useCallback(
    (studentId: string) => {
      const student = studentById.get(studentId);
      return student ? (identifiers.data?.get(student.person_id) ?? "—") : "—";
    },
    [studentById, identifiers.data],
  );
  const sectionLabel = (sectionId: string) => {
    const section = sectionById.get(sectionId);
    if (!section) return "—";
    const grade = gradeById.get(section.grade_level_id)?.name;
    return grade ? `${grade} · ${section.name}` : section.name;
  };
  const staffName = (staffId: string) => {
    const member = (staff.data ?? []).find((s) => s.id === staffId);
    return member ? (personById.get(member.person_id)?.full_name ?? "—") : "—";
  };
  const loading = persons.isLoading || students.isLoading || sections.isLoading || terms.isLoading;
  const error = persons.isError || students.isError || sections.isError || terms.isError;
  return {
    staff,
    sections,
    subjects,
    terms,
    branches,
    studentName,
    studentNumber,
    sectionLabel,
    staffName,
    subjectById,
    loading,
    error,
  };
}

type PickerProps = {
  orgId: string;
  sectionId: string;
  setSectionId: (value: string) => void;
  termId: string;
  setTermId: (value: string) => void;
};

function SectionTermPicker({
  names,
  sectionId,
  setSectionId,
  termId,
  setTermId,
  idPrefix,
}: PickerProps & { names: ReturnType<typeof useSchoolNames>; idPrefix: string }) {
  const { t } = useTranslation();
  const section = (names.sections.data ?? []).find((s) => s.id === sectionId);
  const activeSections = (names.sections.data ?? []).filter((s) => s.status === "active");
  const terms = (names.terms.data ?? []).filter(
    (term) => !section || term.academic_year_id === section.academic_year_id,
  );
  return (
    <>
      <SelectField
        id={`${idPrefix}-section`}
        label={t("grades.section")}
        value={sectionId}
        onChange={(value) => {
          setSectionId(value);
          setTermId("");
        }}
        options={[
          { value: "", label: t("grades.pickSection") },
          ...activeSections.map((s) => ({ value: s.id, label: names.sectionLabel(s.id) })),
        ]}
      />
      <SelectField
        id={`${idPrefix}-term`}
        label={t("grades.term")}
        value={termId}
        onChange={setTermId}
        options={[
          { value: "", label: t("grades.pickTerm") },
          ...terms.map((term) => ({ value: term.id, label: term.name })),
        ]}
      />
    </>
  );
}

function Entry({
  orgId,
  membershipId,
  sectionId,
  setSectionId,
  termId,
  setTermId,
  onDirtyChange,
}: PickerProps & { membershipId: string; onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const names = useSchoolNames(orgId);
  const { studentName } = names;
  const enrollments = useQuery(enrollmentsOptions(orgId));
  const [subjectFilter, setSubjectFilter] = useState("");
  const [assessmentId, setAssessmentId] = useState("");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<
    "close" | "approve" | "publish" | "reopen" | "archive" | null
  >(null);
  const [reason, setReason] = useState("");
  const [correcting, setCorrecting] = useState<GradeScore | null>(null);
  const [drafts, setDrafts] = useState<ScoreDraft[]>([]);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const assessments = useQuery(assessmentsOptions(orgId, sectionId, termId));
  const visibleAssessments = (assessments.data ?? []).filter(
    (a) => !subjectFilter || a.subject_id === subjectFilter,
  );
  const assessment = visibleAssessments.find((a) => a.id === assessmentId) ?? null;
  const scores = useQuery(scoresOptions(orgId, assessment?.id ?? null));

  const hasAssessment = assessment !== null;
  const roster = useMemo(() => {
    const section = (names.sections.data ?? []).find((s) => s.id === sectionId);
    if (!section || !hasAssessment) return [];
    const scoreByStudent = new Map((scores.data ?? []).map((s) => [s.student_id, s]));
    const enrolled = (enrollments.data ?? []).filter(
      (e) =>
        e.class_section_id === sectionId &&
        e.academic_year_id === section.academic_year_id &&
        e.status === "enrolled",
    );
    const enrolledIds = new Set(enrolled.map((e) => e.student_id));
    const ids = new Set(enrolledIds);
    for (const score of scores.data ?? []) ids.add(score.student_id);
    return [...ids]
      .map((studentId) => ({
        studentId,
        record: scoreByStudent.get(studentId) ?? null,
        enrolled: enrolledIds.has(studentId),
      }))
      .sort((a, b) => studentName(a.studentId).localeCompare(studentName(b.studentId)));
  }, [sectionId, hasAssessment, enrollments.data, scores.data, names.sections.data, studentName]);

  const dirtyIds = dirtyScoreStudentIds(drafts, roster);
  const isDirty = dirtyIds.size > 0;
  const dirtyRef = useRef<ReadonlySet<string>>(dirtyIds);
  useEffect(() => {
    dirtyRef.current = dirtyIds;
  }, [dirtyIds]);

  // Refetches merge around unsaved edits instead of stomping them.
  useEffect(() => {
    setDrafts((prev) => mergeScoreDrafts(prev, roster, dirtyRef.current));
  }, [roster]);

  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  // Section/term/subject/assessment switches reload the sheet; guard
  // them while scores are unsaved.
  const [discardOpen, setDiscardOpen] = useState(false);
  const pendingChange = useRef<(() => void) | null>(null);
  const guardedChange = (apply: () => void) => {
    if (!isDirty) {
      apply();
      return;
    }
    pendingChange.current = apply;
    setDiscardOpen(true);
  };

  const section = (names.sections.data ?? []).find((s) => s.id === sectionId);
  const branchId = assessment?.branch_id ?? section?.branch_id ?? "";
  // Exact per-branch truth from my_permissions: branch_ids already
  // excludes denied branches, unlike an org-wide grant flag (FE-G4-04).
  const branchPerm = (key: OrgPerm) =>
    Boolean(branchId) &&
    perms.rows.some((row) => row.permission_key === key && row.branch_ids.includes(branchId));
  const isTeacher = useQuery(assessmentTeacherOptions(orgId, assessment?.id ?? null));
  const notDenied = useQuery(recordNotDeniedOptions(orgId, branchId));
  const ownPerson = useQuery(ownPersonOptions(orgId, membershipId));
  const selfStaff = (names.staff.data ?? []).find(
    (member) =>
      member.person_id === ownPerson.data &&
      member.status === "active" &&
      member.branch_id === branchId &&
      branchId !== "",
  );
  const selfStaffInBranch = Boolean(selfStaff);
  const canRecord = canRecordAssessment({
    branchPerm: branchPerm(ORG_PERMS.gradesRecord),
    anyPermNotDenied: notDenied.data ?? false,
    isAssessmentTeacher: isTeacher.data ?? false,
  });
  const canCreate = canCreateAssessment({
    branchPerm: branchPerm(ORG_PERMS.gradesRecord),
    anyPermNotDenied: notDenied.data ?? false,
    selfStaffInBranch,
  });
  const canApprove = branchPerm(ORG_PERMS.gradesApprove);
  const canPublish = branchPerm(ORG_PERMS.gradesPublish);
  const canCorrect = branchPerm(ORG_PERMS.gradesCorrect);
  const actions = assessment ? assessmentActions(assessment.status) : null;
  const editable = Boolean(assessment && actions?.canSave && canRecord);
  const maxScore = assessment?.max_score ?? 0;
  const totals = entryTotals(drafts, maxScore);
  const errors = draftErrors(drafts, maxScore);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "grades"] });
  const fail = (error: unknown) => {
    setConfirm(null);
    setActionError(t(errorKey(error)));
  };
  const done = async (message: string) => {
    setConfirm(null);
    setReason("");
    setNotice(message);
    setActionError(null);
    await invalidate();
  };

  const saveMutation = useMutation({
    mutationFn: () => saveScores(assessment?.id ?? "", drafts),
    onSuccess: () => done(t("grades.saved")),
    onError: fail,
  });
  const transitionMutation = useMutation({
    mutationFn: async (kind: "close" | "approve" | "publish" | "reopen" | "archive") => {
      const id = assessment?.id ?? "";
      // Closing persists unsaved scores first, so a fully marked but
      // unsaved sheet closes instead of failing GRADES_INCOMPLETE.
      if (kind === "close" && needsSaveBeforeClose(drafts, roster)) {
        await saveScores(id, drafts);
      }
      return kind === "close"
        ? closeAssessment(id)
        : kind === "approve"
          ? approveAssessment(id)
          : kind === "publish"
            ? publishAssessment(id)
            : kind === "reopen"
              ? reopenAssessment(id, reason)
              : archiveAssessment(id, reason);
    },
    onSuccess: () => done(t("grades.saved")),
    onError: fail,
  });

  const setDraft = (studentId: string, patch: Partial<ScoreDraft>) =>
    setDrafts((prev) => prev.map((d) => (d.studentId === studentId ? { ...d, ...patch } : d)));

  if (names.loading) return <LoadingState />;
  if (names.error) return <ErrorState title={t("grades.loadError")} />;

  const activeSubjects = (names.subjects.data ?? []).filter(
    (s) =>
      s.status === "active" && (!s.grade_level_id || s.grade_level_id === section?.grade_level_id),
  );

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

      <div className="grid gap-3 notebook-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
        <SectionTermPicker
          orgId={orgId}
          names={names}
          sectionId={sectionId}
          setSectionId={(value) =>
            guardedChange(() => {
              setSectionId(value);
              setAssessmentId("");
            })
          }
          termId={termId}
          setTermId={(value) =>
            guardedChange(() => {
              setTermId(value);
              setAssessmentId("");
            })
          }
          idPrefix="gr"
        />
        <SelectField
          id="gr-subject-filter"
          label={t("grades.subject")}
          value={subjectFilter}
          onChange={(value) => guardedChange(() => setSubjectFilter(value))}
          options={[
            { value: "", label: t("grades.allSubjects") },
            ...activeSubjects.map((s) => ({ value: s.id, label: s.name })),
          ]}
        />
        <div className="flex items-end">
          <Button disabled={!canCreate || !sectionId || !termId} onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("grades.newAssessment")}
          </Button>
        </div>
      </div>

      {!sectionId || !termId ? (
        <EmptyState title={t("grades.pickSectionTitle")} hint={t("grades.pickSectionHint")} />
      ) : assessments.isLoading ? (
        <LoadingState />
      ) : assessments.isError ? (
        <ErrorState title={t("grades.loadError")} onRetry={() => void assessments.refetch()} />
      ) : visibleAssessments.length === 0 ? (
        <EmptyState title={t("grades.noAssessments")} hint={t("grades.noAssessmentsHint")} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("grades.title")}>
            {visibleAssessments.map((item) => (
              <Button
                key={item.id}
                type="button"
                size="sm"
                variant={item.id === assessmentId ? "default" : "outline"}
                aria-pressed={item.id === assessmentId}
                onClick={() => guardedChange(() => setAssessmentId(item.id))}
              >
                {names.subjectById.get(item.subject_id)?.name ?? "—"} · {item.title} ·{" "}
                {t(`grades.status.${item.status}`)}
              </Button>
            ))}
          </div>

          {!assessment ? (
            <EmptyState title={t("grades.pickAssessment")} />
          ) : scores.isLoading ? (
            <LoadingState />
          ) : scores.isError ? (
            <ErrorState title={t("grades.loadError")} onRetry={() => void scores.refetch()} />
          ) : roster.length === 0 ? (
            <EmptyState title={t("grades.emptyRoster")} hint={t("grades.emptyRosterHint")} />
          ) : (
            <>
              {actions?.canSave && !canRecord && !isTeacher.isPending && !notDenied.isPending ? (
                <Alert>
                  <AlertDescription>{t("grades.recordForbidden")}</AlertDescription>
                </Alert>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={assessmentStatusVariant(assessment.status)}>
                  {t(`grades.status.${assessment.status}`)}
                </Badge>
                <span className="text-sm text-muted-foreground">
                  {names.subjectById.get(assessment.subject_id)?.name ?? "—"} ·{" "}
                  {t(`grades.kinds.${assessment.kind}`)} · {assessment.assessment_date} ·{" "}
                  {t("grades.maxScore")}:{" "}
                  <span className="tabular-nums">{assessment.max_score}</span> ·{" "}
                  {t("grades.weight")}: <span className="tabular-nums">{assessment.weight}</span>
                </span>
                <div className="ms-auto flex flex-wrap gap-2">
                  {editable ? (
                    <>
                      {isDirty ? (
                        <Badge variant="outline">{t("grades.unsavedChanges")}</Badge>
                      ) : null}
                      <Button
                        size="sm"
                        disabled={saveMutation.isPending || errors.size > 0 || !isDirty}
                        onClick={() => saveMutation.mutate()}
                      >
                        <Save className="size-4" aria-hidden />
                        {t("grades.save")}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={
                          totals.unmarked > 0 ||
                          errors.size > 0 ||
                          saveMutation.isPending ||
                          transitionMutation.isPending
                        }
                        onClick={() => setConfirm("close")}
                      >
                        <Lock className="size-4" aria-hidden />
                        {t("grades.close")}
                      </Button>
                    </>
                  ) : null}
                  {actions?.canApprove && canApprove ? (
                    <Button
                      size="sm"
                      disabled={transitionMutation.isPending}
                      onClick={() => setConfirm("approve")}
                    >
                      <ShieldCheck className="size-4" aria-hidden />
                      {t("grades.approve")}
                    </Button>
                  ) : null}
                  {actions?.canPublish && canPublish ? (
                    <Button
                      size="sm"
                      disabled={transitionMutation.isPending}
                      onClick={() => setConfirm("publish")}
                    >
                      <Send className="size-4" aria-hidden />
                      {t("grades.publish")}
                    </Button>
                  ) : null}
                  {actions?.canReopen && (canApprove || canCorrect) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={transitionMutation.isPending}
                      onClick={() => setConfirm("reopen")}
                    >
                      <RotateCcw className="size-4" aria-hidden />
                      {t("grades.reopen")}
                    </Button>
                  ) : null}
                  {actions?.canArchive && (canApprove || canCorrect) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={transitionMutation.isPending || isDirty}
                      onClick={() => setConfirm("archive")}
                    >
                      <Archive className="size-4" aria-hidden />
                      {t("grades.archive")}
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {(
                  [
                    ["scored", totals.scored],
                    ["absent", totals.absent],
                    ["excused", totals.excused],
                    ["unmarked", totals.unmarked],
                    ["passing", totals.passing],
                  ] as const
                ).map(([key, value]) => (
                  <div key={key} className="px-3 py-2 text-center">
                    <p className="text-xl font-bold tabular-nums">{value}</p>
                    <p className="text-xs text-muted-foreground">{t(`grades.totals.${key}`)}</p>
                  </div>
                ))}
                <div className="px-3 py-2 text-center">
                  <p className="text-xl font-bold tabular-nums">
                    {totals.averagePercent === null
                      ? "—"
                      : fmtPercent(totals.averagePercent, lang, 1)}
                  </p>
                  <p className="text-xs text-muted-foreground">{t("grades.average")}</p>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                {t("grades.highest")}:{" "}
                <span className="font-semibold tabular-nums">{totals.highest ?? "—"}</span> ·{" "}
                {t("grades.lowest")}:{" "}
                <span className="font-semibold tabular-nums">{totals.lowest ?? "—"}</span> ·{" "}
                {t("grades.keyboardHint")}
              </p>

              <TableCard>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">#</TableHead>
                      <TableHead>{t("grades.student")}</TableHead>
                      <TableHead className="w-36">
                        {t("grades.score")} / <span className="tabular-nums">{maxScore}</span>
                      </TableHead>
                      <TableHead className="w-24">{t("grades.percent")}</TableHead>
                      <TableHead className="w-44">{t("grades.band")}</TableHead>
                      <TableHead>{t("grades.note")}</TableHead>
                      {actions?.canCorrect && canCorrect ? (
                        <TableHead className="w-28">{t("grades.correct")}</TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {drafts.map((draft, index) => {
                      const rowError = errors.get(draft.studentId);
                      const record = roster[index]?.record ?? null;
                      const value = Number(draft.score);
                      const percent =
                        draft.status === "scored" && draft.score.trim() && Number.isFinite(value)
                          ? Math.round((value / maxScore) * 1000) / 10
                          : null;
                      const band = gradeBand(percent);
                      return (
                        <TableRow key={draft.studentId}>
                          <TableCell className="tabular-nums text-muted-foreground">
                            {index + 1}
                          </TableCell>
                          <TableCell>
                            <p className="font-medium">{studentName(draft.studentId)}</p>
                            {roster[index] && !roster[index].enrolled ? (
                              <Badge variant="outline">{t("grades.notEnrolled")}</Badge>
                            ) : null}
                            <p className="text-xs tabular-nums text-muted-foreground" dir="ltr">
                              {names.studentNumber(draft.studentId)}
                            </p>
                          </TableCell>
                          <TableCell>
                            <Input
                              ref={(el) => {
                                inputRefs.current[index] = el;
                              }}
                              type="number"
                              min={0}
                              max={maxScore}
                              step="0.25"
                              inputMode="decimal"
                              value={draft.status === "scored" ? draft.score : ""}
                              disabled={
                                !editable || saveMutation.isPending || transitionMutation.isPending
                              }
                              aria-label={`${t("grades.score")} — ${studentName(draft.studentId)}`}
                              aria-invalid={Boolean(rowError)}
                              className="h-8 w-28 tabular-nums"
                              onChange={(event) =>
                                setDraft(draft.studentId, {
                                  status: event.target.value === "" ? null : "scored",
                                  score: event.target.value,
                                })
                              }
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === "ArrowDown") {
                                  event.preventDefault();
                                  inputRefs.current[index + 1]?.focus();
                                  inputRefs.current[index + 1]?.select();
                                } else if (event.key === "ArrowUp") {
                                  event.preventDefault();
                                  inputRefs.current[index - 1]?.focus();
                                  inputRefs.current[index - 1]?.select();
                                }
                              }}
                            />
                            {rowError ? (
                              <p className="mt-1 text-xs text-destructive">
                                {t(`grades.validation.${rowError}`)}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {percent === null ? "—" : fmtPercent(percent, lang)}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1">
                              {band ? (
                                <Badge variant={bandVariant(band)}>
                                  {t(`grades.bands.${band}`)}
                                </Badge>
                              ) : null}
                              {(["absent", "excused"] as const).map((status) => (
                                <Button
                                  key={status}
                                  type="button"
                                  size="sm"
                                  variant={draft.status === status ? "default" : "outline"}
                                  disabled={
                                    !editable ||
                                    saveMutation.isPending ||
                                    transitionMutation.isPending
                                  }
                                  aria-pressed={draft.status === status}
                                  className={cn(
                                    "h-7 px-2 text-xs",
                                    draft.status === status &&
                                      status === "absent" &&
                                      "bg-destructive",
                                  )}
                                  onClick={() =>
                                    setDraft(draft.studentId, {
                                      status: draft.status === status ? null : status,
                                      score: "",
                                    })
                                  }
                                >
                                  {t(`grades.scoreStatus.${status}`)}
                                </Button>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Input
                              value={draft.note}
                              disabled={
                                !editable || saveMutation.isPending || transitionMutation.isPending
                              }
                              aria-label={t("grades.note")}
                              className="h-8 min-w-32"
                              onChange={(event) =>
                                setDraft(draft.studentId, { note: event.target.value })
                              }
                            />
                          </TableCell>
                          {actions?.canCorrect && canCorrect ? (
                            <TableCell>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!record}
                                onClick={() => record && setCorrecting(record)}
                              >
                                {t("grades.correct")}
                              </Button>
                            </TableCell>
                          ) : null}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableCard>
            </>
          )}
        </>
      )}

      {confirm === "reopen" || confirm === "archive" ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setConfirm(null);
              setReason("");
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t(`grades.confirm.${confirm}Title`)}</DialogTitle>
              <DialogDescription>{t(`grades.confirm.${confirm}Body`)}</DialogDescription>
            </DialogHeader>
            <TextField
              id="gr-reason"
              label={t(confirm === "reopen" ? "grades.reopenReason" : "grades.archiveReason")}
              value={reason}
              onChange={setReason}
              error={reason && !isValidReason(reason) ? t("grades.validation.reason") : undefined}
            />
            <DialogFooter>
              <Button
                variant="outline"
                disabled={transitionMutation.isPending}
                onClick={() => {
                  setConfirm(null);
                  setReason("");
                }}
              >
                {t("grades.cancel")}
              </Button>
              <Button
                disabled={transitionMutation.isPending || !isValidReason(reason)}
                onClick={() => transitionMutation.mutate(confirm)}
              >
                {t(`grades.${confirm}`)}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : (
        <ConfirmAction
          open={confirm !== null}
          onOpenChange={(open) => !open && setConfirm(null)}
          title={confirm ? t(`grades.confirm.${confirm}Title`) : ""}
          body={
            confirm === "close" && isDirty
              ? t("grades.confirm.closeBodySaveFirst")
              : confirm
                ? t(`grades.confirm.${confirm}Body`)
                : ""
          }
          confirmLabel={confirm ? t(`grades.${confirm}`) : ""}
          pending={transitionMutation.isPending}
          onConfirm={() => confirm && transitionMutation.mutate(confirm)}
        />
      )}
      <ConfirmAction
        open={discardOpen}
        onOpenChange={(open) => !open && setDiscardOpen(false)}
        title={t("grades.discardTitle")}
        body={t("grades.discardBody")}
        confirmLabel={t("grades.discard")}
        pending={false}
        onConfirm={() => {
          setDiscardOpen(false);
          setDrafts([]);
          pendingChange.current?.();
          pendingChange.current = null;
        }}
      />
      {creating ? (
        <CreateDialog
          orgId={orgId}
          sectionId={sectionId}
          termId={termId}
          names={names}
          activeSubjects={activeSubjects}
          branchId={branchId}
          selfTeacherId={branchPerm(ORG_PERMS.gradesRecord) ? null : (selfStaff?.id ?? null)}
          onClose={() => setCreating(false)}
          onDone={async (id) => {
            setCreating(false);
            setAssessmentId(id);
            await done(t("grades.created"));
          }}
          onError={fail}
        />
      ) : null}
      {correcting && assessment ? (
        <CorrectionDialog
          record={correcting}
          maxScore={assessment.max_score}
          studentName={studentName(correcting.student_id)}
          onClose={() => setCorrecting(null)}
          onDone={async () => {
            setCorrecting(null);
            await done(t("grades.corrected"));
          }}
        />
      ) : null}
    </div>
  );
}

function CreateDialog({
  orgId,
  sectionId,
  termId,
  names,
  activeSubjects,
  branchId,
  selfTeacherId,
  onClose,
  onDone,
  onError,
}: {
  orgId: string;
  sectionId: string;
  termId: string;
  names: ReturnType<typeof useSchoolNames>;
  activeSubjects: { id: string; name: string }[];
  branchId: string;
  /** Set on the self-teacher create path: the server only accepts self. */
  selfTeacherId: string | null;
  onClose: () => void;
  onDone: (id: string) => Promise<void>;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [subjectId, setSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<AssessmentKind>("test");
  const [maxScore, setMaxScore] = useState("20");
  const [weight, setWeight] = useState("20");
  const [date, setDate] = useState(todayIso());
  const [teacherId, setTeacherId] = useState(selfTeacherId ?? "");
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const activeStaff = (names.staff.data ?? []).filter(
    (s) =>
      s.status === "active" &&
      (!s.branch_id || s.branch_id === branchId) &&
      (!selfTeacherId || s.id === selfTeacherId),
  );
  const mutation = useMutation({
    mutationFn: () =>
      createAssessment({
        orgId,
        sectionId,
        subjectId,
        termId,
        title,
        kind,
        maxScore: Number(maxScore),
        weight: Number(weight),
        date,
        teacherId,
      }),
    onSuccess: (id) => void onDone(id),
    onError,
  });
  const fieldError = (key: string) =>
    formErrors[key] ? t(`grades.validation.${formErrors[key]}`) : undefined;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("grades.createTitle")}</DialogTitle>
          <DialogDescription>{t("grades.createHint")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            id="gr-new-subject"
            label={t("grades.subject")}
            value={subjectId}
            onChange={setSubjectId}
            options={[
              { value: "", label: t("grades.pickSubject") },
              ...activeSubjects.map((s) => ({ value: s.id, label: s.name })),
            ]}
            error={fieldError("subjectId")}
          />
          <TextField
            id="gr-new-title"
            label={t("grades.assessmentTitle")}
            value={title}
            onChange={setTitle}
            error={fieldError("title")}
          />
          <SelectField
            id="gr-new-kind"
            label={t("grades.kind")}
            value={kind}
            onChange={(value) => setKind(value as AssessmentKind)}
            options={ASSESSMENT_KINDS.map((k) => ({ value: k, label: t(`grades.kinds.${k}`) }))}
          />
          <TextField
            id="gr-new-date"
            label={t("grades.date")}
            type="date"
            value={date}
            onChange={setDate}
            error={fieldError("date")}
          />
          <TextField
            id="gr-new-max"
            label={t("grades.maxScore")}
            type="number"
            value={maxScore}
            onChange={setMaxScore}
            error={fieldError("maxScore")}
          />
          <TextField
            id="gr-new-weight"
            label={t("grades.weight")}
            type="number"
            value={weight}
            onChange={setWeight}
            error={fieldError("weight")}
          />
          <SelectField
            id="gr-new-teacher"
            label={t("grades.teacher")}
            value={teacherId}
            onChange={setTeacherId}
            options={[
              ...(selfTeacherId ? [] : [{ value: "", label: t("grades.noTeacher") }]),
              ...activeStaff.map((s) => ({ value: s.id, label: names.staffName(s.id) })),
            ]}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("grades.cancel")}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => {
              const errs = validateAssessmentInput({
                sectionId,
                subjectId,
                termId,
                title,
                maxScore,
                weight,
                date,
              });
              setFormErrors(errs);
              if (Object.keys(errs).length === 0) mutation.mutate();
            }}
          >
            {t("grades.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CorrectionDialog({
  record,
  maxScore,
  studentName,
  onClose,
  onDone,
}: {
  record: GradeScore;
  maxScore: number;
  studentName: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ScoreStatus>(record.status ?? "scored");
  const [score, setScore] = useState(record.score === null ? "" : String(record.score));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const draftError = validateDraft(
    { studentId: record.student_id, status, score, note: record.note ?? "" },
    maxScore,
  );
  const mutation = useMutation({
    mutationFn: () =>
      correctScore({ scoreId: record.id, status, reason, score, note: record.note ?? "" }),
    onSuccess: () => void onDone(),
    onError: (err) => setError(t(errorKey(err))),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("grades.correctionTitle", { name: studentName })}</DialogTitle>
          <DialogDescription>{t("grades.correctionHint")}</DialogDescription>
        </DialogHeader>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="grid gap-3">
          <SelectField
            id="gr-correct-status"
            label={t("grades.score")}
            value={status}
            onChange={(value) => setStatus(value as ScoreStatus)}
            options={(["scored", "absent", "excused"] as const).map((s) => ({
              value: s,
              label: t(`grades.scoreStatus.${s}`),
            }))}
          />
          {status === "scored" ? (
            <TextField
              id="gr-correct-score"
              label={`${t("grades.score")} / ${maxScore}`}
              type="number"
              value={score}
              onChange={setScore}
              error={score.trim() && draftError ? t(`grades.validation.${draftError}`) : undefined}
            />
          ) : null}
          <TextField
            id="gr-correct-reason"
            label={t("grades.correctionReason")}
            value={reason}
            onChange={setReason}
            error={reason && !isValidReason(reason) ? t("grades.validation.reason") : undefined}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("grades.cancel")}
          </Button>
          <Button
            disabled={mutation.isPending || !isValidReason(reason) || draftError !== null}
            onClick={() => mutation.mutate()}
          >
            {t("grades.correct")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Results({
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
              <h2 className="text-xl font-bold">{t("grades.reportCard")}</h2>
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
                      {names.subjectById.get(subject.subject_id)?.name ?? "—"}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {subject.percent === null ? "—" : fmtPercent(subject.percent, lang)}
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
              <TableRow>
                <TableCell className="font-bold">{t("grades.averagePercent")}</TableCell>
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

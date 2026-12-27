import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Lock, Plus, RotateCcw, Save, Send, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { DraftRestoreBanner, DraftSavedNote } from "@/components/app/DraftBanner";
import { useFormDraft } from "@/components/app/use-form-draft";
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
import { errorKey } from "@/lib/errors";
import { fmtPercent, usePrefs } from "@/lib/prefs";
import {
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
  type GradeScore,
  type ScoreDraft,
} from "@/lib/grades";
import {
  archiveAssessment,
  approveAssessment,
  assessmentTeacherOptions,
  assessmentsOptions,
  closeAssessment,
  ownPersonOptions,
  publishAssessment,
  recordNotDeniedOptions,
  reopenAssessment,
  saveScores,
  scoresOptions,
} from "@/lib/grades-api";
import { ORG_PERMS, type OrgPerm } from "@/lib/org";
import { enrollmentsOptions } from "@/lib/school-api";
import { useCtx, useOrgPerms } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CreateDialog, CorrectionDialog } from "@/components/org/grades/dialogs";
import { useSchoolNames, type PickerProps } from "@/components/org/grades/helpers";
import { SectionTermPicker } from "@/components/org/grades/section-term-picker";

type GradesDraftData = { rows: ScoreDraft[] };

/** A restored grades draft must still match the sheet's row shape. */
function isGradesDraftData(data: unknown): data is GradesDraftData {
  if (typeof data !== "object" || data === null) return false;
  const rows = (data as { rows?: unknown }).rows;
  return (
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        typeof row === "object" &&
        row !== null &&
        typeof (row as ScoreDraft).studentId === "string" &&
        ((row as ScoreDraft).status === null ||
          (row as ScoreDraft).status === "scored" ||
          (row as ScoreDraft).status === "absent" ||
          (row as ScoreDraft).status === "excused") &&
        typeof (row as ScoreDraft).score === "string" &&
        typeof (row as ScoreDraft).note === "string",
    )
  );
}

export function Entry({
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
  const account = useCtx();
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

  // On-device draft (UX wave): only the dirty rows, isolated by
  // user+organization+assessment, autosaved while typing and offered
  // back through the announced restore banner. Deleted only after a
  // successful save/close or an explicit discard below.
  const formDraft = useFormDraft<GradesDraftData>({
    identity: account.data ? { userId: account.data.user_id, orgId } : null,
    scope: assessment ? `grades:${assessment.id}` : "",
    value: { rows: drafts.filter((draft) => dirtyIds.has(draft.studentId)) },
    dirty: isDirty && editable,
    validate: isGradesDraftData,
    onRestore: (data) => {
      const restored = new Map(data.rows.map((row) => [row.studentId, row]));
      setDrafts((prev) => prev.map((draft) => restored.get(draft.studentId) ?? draft));
    },
  });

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
    onSuccess: () => {
      formDraft.clearDraft();
      return done(t("grades.saved"));
    },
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
    onSuccess: (_data, kind) => {
      // Closing persisted the scores first; its draft is done too.
      if (kind === "close") formDraft.clearDraft();
      return done(t("grades.saved"));
    },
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

              <DraftRestoreBanner draft={formDraft} />
              <DraftSavedNote draft={formDraft} />
              <div data-ux-secondary className="grid grid-cols-3 gap-3 sm:grid-cols-6">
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
              <p data-ux-secondary className="text-sm text-muted-foreground">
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
          formDraft.clearDraft();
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

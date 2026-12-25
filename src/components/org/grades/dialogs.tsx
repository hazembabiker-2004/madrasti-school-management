import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SelectField, TextField } from "@/components/school/shared";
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
import { errorKey } from "@/lib/errors";
import {
  ASSESSMENT_KINDS,
  isValidReason,
  validateAssessmentInput,
  validateDraft,
  type AssessmentKind,
  type GradeScore,
  type ScoreStatus,
} from "@/lib/grades";
import { correctScore, createAssessment } from "@/lib/grades-api";
import { todayIso, useSchoolNames } from "@/components/org/grades/helpers";

export function CreateDialog({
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

export function CorrectionDialog({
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

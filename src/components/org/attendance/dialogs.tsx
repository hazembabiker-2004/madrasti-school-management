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
import {
  ATTENDANCE_STATUSES,
  validateCorrection,
  type AttendanceRecord,
  type AttendanceStatus,
} from "@/lib/attendance";
import { correctRecord, reopenSession } from "@/lib/attendance-api";
import { errorKey } from "@/lib/errors";

export function ReopenDialog({
  sessionId,
  onClose,
  onDone,
}: {
  sessionId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => reopenSession(sessionId, reason.trim()),
    onSuccess: onDone,
    onError: (e) => setError(t(errorKey(e))),
  });
  const invalid = reason.trim().length < 3 || reason.trim().length > 500;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("attendance.confirm.reopenTitle")}</DialogTitle>
          <DialogDescription>{t("attendance.confirm.reopenBody")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <TextField
            id="reopen-reason"
            label={t("attendance.reopenReason")}
            value={reason}
            onChange={setReason}
            error={touched && invalid ? t("attendance.validation.reason") : undefined}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t("attendance.cancel")}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => {
              setTouched(true);
              if (!invalid) mutation.mutate();
            }}
          >
            {t("attendance.reopen")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CorrectionDialog({
  record,
  studentName,
  onClose,
  onDone,
}: {
  record: AttendanceRecord;
  studentName: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<AttendanceStatus>(record.status ?? "present");
  const [reason, setReason] = useState("");
  const [minutesLate, setMinutesLate] = useState(
    record.minutes_late ? String(record.minutes_late) : "",
  );
  const [note, setNote] = useState(record.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => correctRecord({ recordId: record.id, status, reason, minutesLate, note }),
    onSuccess: onDone,
    onError: (e) => setError(t(errorKey(e))),
  });
  const [touched, setTouched] = useState(false);
  const checks = validateCorrection({ status, reason, minutesLate, note });
  const reasonError = touched && checks.reason;
  const minutesError = touched && checks.minutes;
  const noteError = touched && checks.note;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("attendance.correctionTitle", { name: studentName })}</DialogTitle>
          <DialogDescription>{t("attendance.correctionHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <SelectField
            id="corr-status"
            label={t("attendance.mark")}
            value={status}
            onChange={(v) => setStatus(v as AttendanceStatus)}
            options={ATTENDANCE_STATUSES.map((s) => ({
              value: s,
              label: t(`attendance.status.${s}`),
            }))}
          />
          {status === "late" ? (
            <TextField
              id="corr-minutes"
              label={t("attendance.minutesLate")}
              type="number"
              value={minutesLate}
              onChange={setMinutesLate}
              error={minutesError ? t("attendance.validation.minutesLate") : undefined}
            />
          ) : null}
          <TextField
            id="corr-reason"
            label={t("attendance.correctionReason")}
            value={reason}
            onChange={setReason}
            error={reasonError ? t("attendance.validation.reason") : undefined}
          />
          <TextField
            id="corr-note"
            label={t("attendance.note")}
            value={note}
            onChange={setNote}
            error={noteError ? t("attendance.validation.noteTooLong") : undefined}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t("attendance.cancel")}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => {
              setTouched(true);
              if (!checks.reason && !checks.minutes && !checks.note) mutation.mutate();
            }}
          >
            {t("attendance.correct")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

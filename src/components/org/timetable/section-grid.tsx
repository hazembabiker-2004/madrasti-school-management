import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, LoadingState } from "@/components/app/states";
import { ConfirmAction } from "@/components/org/shared";
import { SelectField, TextField } from "@/components/school/shared";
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
import { errorKey } from "@/lib/errors";
import { hasPerm, hasPermIn, ORG_PERMS } from "@/lib/org";
import { sectionsOptions, staffOptions, subjectsOptions } from "@/lib/school-api";
import { type AcademicTerm } from "@/lib/school";
import { useOrgPerms } from "@/lib/session";
import {
  DAYS,
  isSlotDraftDirty,
  MAX_PERIOD,
  sectionsForTerm,
  slotConflicts,
  subjectInkIndex,
  subjectLoads,
  validateSlot,
  withCurrent,
  type SlotDraft,
  type TimetableEntry,
} from "@/lib/timetable";
import { entryNote, moveEntry, removeEntry, roomsOptions, saveEntry } from "@/lib/timetable-api";
import { cn } from "@/lib/utils";
import { type Lookups, SUBJECT_INK_DOT_CLASSES } from "@/components/org/timetable/helpers";
import { WeekGrid } from "@/components/org/timetable/week-grid";

export function SectionGrid({
  orgId,
  orgName,
  termId,
  term,
  branchName,
  printMeta,
  entries,
  entriesPending,
  lookups,
  sectionId,
  setSectionId,
  issuedBy,
}: {
  orgId: string;
  orgName: string;
  termId: string;
  term: AcademicTerm | undefined;
  branchName: Map<string, string>;
  printMeta: string;
  entries: TimetableEntry[];
  entriesPending: boolean;
  lookups: Lookups;
  sectionId: string;
  setSectionId: (value: string) => void;
  issuedBy?: string | undefined;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const sections = useQuery(sectionsOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const rooms = useQuery(roomsOptions(orgId));
  const [dialog, setDialog] = useState<{
    entry: TimetableEntry | null;
    draft: SlotDraft;
    initial: SlotDraft;
  } | null>(null);
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteFailed, setNoteFailed] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const section = (sections.data ?? []).find((s) => s.id === sectionId);
  const canManage = section
    ? hasPermIn(perms.rows, ORG_PERMS.timetableManage, section.branch_id)
    : hasPerm(perms.rows, ORG_PERMS.timetableManage);
  const mine = entries.filter((e) => e.class_section_id === sectionId);
  // Only this term's year; inactive sections stay viewable/editable for
  // their existing lessons, archived ones only if they still have some.
  const termSections = sectionsForTerm(sections.data ?? [], term).filter(
    (row) => row.status !== "archived" || entries.some((e) => e.class_section_id === row.id),
  );
  const gradeSubjects = (subjects.data ?? []).filter(
    (row) =>
      (row.status === "active" || mine.some((e) => e.subject_id === row.id)) &&
      (!section || row.grade_level_id === null || row.grade_level_id === section.grade_level_id),
  );
  const loads = subjectLoads(mine, gradeSubjects).filter((l) => l.assigned > 0 || l.target);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "timetable"] });
  const save = useMutation({
    mutationFn: () =>
      saveEntry(orgId, dialog?.entry?.id ?? null, termId, dialog?.draft as SlotDraft),
    onSuccess: async () => {
      setDialog(null);
      setActionError(null);
      await invalidate();
    },
    onError: (e) => setActionError(errorKey(e)),
  });
  const move = useMutation({
    mutationFn: ({ id, day, period }: { id: string; day: number; period: number }) =>
      moveEntry(id, day, period),
    onSuccess: async () => {
      setActionError(null);
      await invalidate();
    },
    onError: (e) => setActionError(errorKey(e)),
  });
  const remove = useMutation({
    mutationFn: () => removeEntry(dialog?.entry?.id as string),
    onSuccess: async () => {
      setConfirmRemove(false);
      setDialog(null);
      await invalidate();
    },
    onError: (e) => setActionError(errorKey(e)),
  });

  const openCell = (day: number, period: number, entry: TimetableEntry | null) => {
    setActionError(null);
    const draft: SlotDraft = {
      sectionId,
      subjectId: entry?.subject_id ?? "",
      teacherId: entry?.teacher_staff_id ?? "",
      roomId: entry?.room_id ?? "",
      day,
      period,
      startsAt: entry?.starts_at?.slice(0, 5) ?? "",
      endsAt: entry?.ends_at?.slice(0, 5) ?? "",
      note: "",
    };
    setDialog({ entry, draft, initial: draft });
    setNoteFailed(false);
    if (entry) {
      // The note is manager-only data, fetched per entry (never listed).
      setNoteLoading(true);
      entryNote(entry.id)
        .then((note) =>
          setDialog((current) =>
            current?.entry?.id === entry.id
              ? {
                  ...current,
                  draft: { ...current.draft, note },
                  initial: { ...current.initial, note },
                }
              : current,
          ),
        )
        .catch((e: unknown) => {
          // Saving now would overwrite the stored note with the
          // empty draft, so a failed note fetch blocks saving.
          setNoteFailed(true);
          setActionError(errorKey(e));
        })
        .finally(() => setNoteLoading(false));
    }
  };
  const dialogDirty = dialog ? isSlotDraftDirty(dialog.draft, dialog.initial) : false;
  const dialogPending = save.isPending || remove.isPending || noteLoading;
  useEffect(() => {
    if (!dialogDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dialogDirty]);
  const requestCloseDialog = () => {
    if (dialogPending) return;
    if (dialogDirty) setConfirmDiscard(true);
    else setDialog(null);
  };

  const draft = dialog?.draft;
  const conflicts = draft ? slotConflicts(entries, draft, dialog.entry?.id ?? null) : [];
  const errors = draft ? validateSlot(draft) : {};
  const dayNames = t("timetable.days", { returnObjects: true }) as string[];

  return (
    <div className="space-y-4">
      <div className="max-w-sm print:hidden">
        <SelectField
          id="tt-section"
          label={t("timetable.section")}
          value={sectionId}
          onChange={setSectionId}
          options={termSections.map((row) => ({
            value: row.id,
            label: `${row.name} · ${branchName.get(row.branch_id) ?? ""}${
              row.status !== "active" ? ` ${t("timetable.inactiveSuffix")}` : ""
            }`,
          }))}
        />
      </div>
      {actionError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t(actionError)}</AlertDescription>
        </Alert>
      ) : null}
      {section && section.status !== "active" ? (
        <Alert role="alert">
          <AlertDescription>{t("timetable.sectionInactive")}</AlertDescription>
        </Alert>
      ) : null}
      {!termId ? (
        <EmptyState title={t("timetable.noTerm")} />
      ) : !sectionId ? (
        <EmptyState title={t("timetable.chooseSection")} />
      ) : entriesPending ? (
        <LoadingState />
      ) : (
        <div className="print-landscape space-y-4">
          <PrintHeader
            title={t("timetable.title")}
            organization={orgName}
            branch={branchName.get(section?.branch_id ?? "") ?? ""}
            scope={[section?.name ?? "", printMeta].filter(Boolean).join(" · ")}
            issuedBy={issuedBy}
          />
          <WeekGrid
            entries={mine}
            allEntries={entries}
            lookups={lookups}
            canManage={canManage}
            canAssign={canManage && section?.status === "active"}
            movePending={move.isPending}
            onCell={openCell}
            onDropEntry={(id, day, period) => move.mutate({ id, day, period })}
            onDropConflict={() => setActionError("errors.TIMETABLE_CONFLICT")}
          />
          {loads.length ? (
            <div className="notebook-surface p-4 print:hidden">
              <h3 className="mb-3 font-semibold">{t("timetable.loadTitle")}</h3>
              <div className="flex flex-wrap gap-2">
                {loads.map((load) => (
                  <Badge
                    key={load.subjectId}
                    variant={
                      load.delta === null || load.delta === 0
                        ? "secondary"
                        : load.delta > 0
                          ? "destructive"
                          : "outline"
                    }
                    className="gap-1.5 px-3 py-1.5 text-xs"
                  >
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        SUBJECT_INK_DOT_CLASSES[subjectInkIndex(load.subjectId)],
                      )}
                    />
                    {lookups.subjectName.get(load.subjectId)} ·{" "}
                    {load.target === null
                      ? t("timetable.loadNoTarget", { assigned: load.assigned })
                      : t("timetable.loadAssigned", {
                          assigned: load.assigned,
                          target: load.target,
                        })}
                    {load.delta !== null && load.delta !== 0
                      ? ` · ${t(load.delta > 0 ? "timetable.loadOver" : "timetable.loadUnder", {
                          delta: Math.abs(load.delta),
                        })}`
                      : load.delta === 0
                        ? ` · ${t("timetable.loadOk")}`
                        : ""}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}
          <PrintFooter issuedBy={issuedBy} />
        </div>
      )}

      <Dialog open={Boolean(dialog)} onOpenChange={(open) => !open && requestCloseDialog()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.entry ? t("timetable.editTitle") : t("timetable.assignTitle")} ·{" "}
              {draft
                ? `${dayNames[draft.day]} — ${t("timetable.period", { n: draft.period })}`
                : ""}
            </DialogTitle>
            <DialogDescription>{section?.name}</DialogDescription>
            {dialogDirty ? <Badge variant="outline">{t("timetable.unsavedChanges")}</Badge> : null}
          </DialogHeader>
          {draft ? (
            <fieldset disabled={dialogPending} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <SelectField
                  id="tt-day"
                  label={t("timetable.day")}
                  value={String(draft.day)}
                  onChange={(v) => setDialog({ ...dialog, draft: { ...draft, day: Number(v) } })}
                  options={DAYS.map((day) => ({ value: String(day), label: dayNames[day] ?? "" }))}
                  error={errors["day"] ? t(`timetable.validation.${errors["day"]}`) : undefined}
                />
                <SelectField
                  id="tt-period"
                  label={t("timetable.periodLabel")}
                  value={String(draft.period)}
                  onChange={(v) => setDialog({ ...dialog, draft: { ...draft, period: Number(v) } })}
                  options={Array.from({ length: MAX_PERIOD }, (_, i) => ({
                    value: String(i + 1),
                    label: t("timetable.period", { n: i + 1 }),
                  }))}
                  error={
                    errors["period"] ? t(`timetable.validation.${errors["period"]}`) : undefined
                  }
                />
              </div>
              <SelectField
                id="tt-subject"
                label={t("timetable.subject")}
                value={draft.subjectId}
                onChange={(v) => setDialog({ ...dialog, draft: { ...draft, subjectId: v } })}
                options={withCurrent(gradeSubjects, draft.subjectId).map((row) => ({
                  value: row.id,
                  label: `${row.name}${row.status !== "active" ? ` ${t("timetable.inactiveSuffix")}` : ""}`,
                }))}
                error={
                  errors["subjectId"] ? t(`timetable.validation.${errors["subjectId"]}`) : undefined
                }
              />
              <SelectField
                id="tt-teacher"
                label={t("timetable.teacher")}
                value={draft.teacherId}
                onChange={(v) => setDialog({ ...dialog, draft: { ...draft, teacherId: v } })}
                options={[
                  { value: "", label: t("timetable.noTeacher") },
                  ...withCurrent(staff.data ?? [], draft.teacherId)
                    .filter(
                      (row) =>
                        row.id === draft.teacherId ||
                        !section ||
                        row.branch_id === null ||
                        row.branch_id === section.branch_id,
                    )
                    .map((row) => ({
                      value: row.id,
                      label: `${lookups.teacherName.get(row.id) ?? row.id.slice(0, 8)}${
                        row.status !== "active" ? ` ${t("timetable.inactiveSuffix")}` : ""
                      }`,
                    })),
                ]}
              />
              <SelectField
                id="tt-room"
                label={t("timetable.room")}
                value={draft.roomId}
                onChange={(v) => setDialog({ ...dialog, draft: { ...draft, roomId: v } })}
                options={[
                  { value: "", label: t("timetable.noRoom") },
                  ...withCurrent(rooms.data ?? [], draft.roomId)
                    .filter(
                      (row) => row.id === draft.roomId || row.branch_id === section?.branch_id,
                    )
                    .map((row) => ({
                      value: row.id,
                      label: `${row.name} (${row.code})${
                        row.status !== "active" ? ` ${t("timetable.inactiveSuffix")}` : ""
                      }`,
                    })),
                ]}
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  id="tt-starts"
                  label={t("timetable.startsAt")}
                  type="time"
                  value={draft.startsAt}
                  onChange={(v) => setDialog({ ...dialog, draft: { ...draft, startsAt: v } })}
                  error={
                    errors["startsAt"] ? t(`timetable.validation.${errors["startsAt"]}`) : undefined
                  }
                />
                <TextField
                  id="tt-ends"
                  label={t("timetable.endsAt")}
                  type="time"
                  value={draft.endsAt}
                  onChange={(v) => setDialog({ ...dialog, draft: { ...draft, endsAt: v } })}
                  error={
                    errors["endsAt"] ? t(`timetable.validation.${errors["endsAt"]}`) : undefined
                  }
                />
              </div>
              <TextField
                id="tt-note"
                label={t("timetable.note")}
                value={draft.note}
                onChange={(v) => setDialog({ ...dialog, draft: { ...draft, note: v } })}
                hint={
                  noteLoading
                    ? t("timetable.noteLoading")
                    : noteFailed
                      ? t("timetable.noteLoadFailed")
                      : t("timetable.noteHint")
                }
                error={errors["note"] ? t(`timetable.validation.${errors["note"]}`) : undefined}
              />
              {dialog.entry &&
              ((subjects.data ?? []).some(
                (row) => row.id === draft.subjectId && row.status !== "active",
              ) ||
                (staff.data ?? []).some(
                  (row) => row.id === draft.teacherId && row.status !== "active",
                ) ||
                (rooms.data ?? []).some(
                  (row) => row.id === draft.roomId && row.status !== "active",
                ) ||
                section?.status !== "active") ? (
                <Alert role="alert">
                  <AlertDescription>{t("timetable.inactiveRefHint")}</AlertDescription>
                </Alert>
              ) : null}
              {conflicts.map((kind) => (
                <Alert key={kind} variant="destructive" role="alert">
                  <AlertDescription>
                    {t(
                      kind === "section"
                        ? "timetable.conflictSection"
                        : kind === "teacher"
                          ? "timetable.conflictTeacher"
                          : "timetable.conflictRoom",
                    )}
                  </AlertDescription>
                </Alert>
              ))}
              {actionError ? (
                <Alert variant="destructive">
                  <AlertDescription>{t(actionError)}</AlertDescription>
                </Alert>
              ) : null}
            </fieldset>
          ) : null}
          <DialogFooter className="gap-2">
            {dialog?.entry ? (
              <Button
                variant="destructive"
                className="me-auto"
                disabled={dialogPending}
                onClick={() => setConfirmRemove(true)}
              >
                <Trash2 className="me-2 size-4" />
                {t("timetable.remove")}
              </Button>
            ) : null}
            <Button
              disabled={
                dialogPending ||
                noteFailed ||
                !dialogDirty ||
                conflicts.length > 0 ||
                Object.keys(errors).length > 0
              }
              onClick={() => save.mutate()}
            >
              {t("timetable.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmAction
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t("timetable.remove")}
        body={t("timetable.removeConfirm")}
        confirmLabel={t("timetable.remove")}
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
      <ConfirmAction
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={t("timetable.discardTitle")}
        body={t("timetable.discardConfirm")}
        confirmLabel={t("timetable.discardTitle")}
        onConfirm={() => {
          setConfirmDiscard(false);
          setDialog(null);
        }}
      />
    </div>
  );
}

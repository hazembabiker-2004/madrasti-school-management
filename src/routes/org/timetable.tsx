import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarDays, DoorOpen, GripVertical, Plus, Printer, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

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
import { hasPerm, hasPermIn, ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import {
  schoolPersonsOptions,
  sectionsOptions,
  staffOptions,
  subjectsOptions,
  termsOptions,
} from "@/lib/school-api";
import { useOrgPerms } from "@/lib/session";
import {
  DAYS,
  entryAt,
  gridPeriods,
  isRoomDraftDirty,
  isSlotDraftDirty,
  MAX_PERIOD,
  SCHOOL_DAYS,
  slotConflicts,
  subjectHue,
  subjectLoads,
  validateRoom,
  validateSlot,
  type RoomDraft,
  type SlotDraft,
  type TimetableEntry,
  type TimetableRoom,
} from "@/lib/timetable";
import {
  entriesOptions,
  moveEntry,
  removeEntry,
  roomsOptions,
  saveEntry,
  saveRoom,
  setRoomStatus,
} from "@/lib/timetable-api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/org/timetable")({
  head: () => ({ meta: [{ title: "الجدول الدراسي | مدرستي" }] }),
  component: TimetablePage,
});

function TimetablePage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("timetable.title")}
      subtitle={t("timetable.subtitle")}
      perm={ORG_PERMS.timetableView}
    >
      {(orgId) => <Timetable orgId={orgId} />}
    </RequireOrg>
  );
}

type Lookups = {
  subjectName: Map<string, string>;
  teacherName: Map<string, string>;
  roomName: Map<string, string>;
  sectionName: Map<string, string>;
};

function Timetable({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("grid");
  const [termId, setTermId] = useState("");
  const terms = useQuery(termsOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));
  const rooms = useQuery(roomsOptions(orgId));
  const entries = useQuery(entriesOptions(orgId, termId));
  const effectiveTerm = termId || terms.data?.[0]?.id || "";
  const termEntries = useQuery(entriesOptions(orgId, effectiveTerm));

  const lookups: Lookups = useMemo(() => {
    const personName = new Map((persons.data ?? []).map((p) => [p.id, p.full_name]));
    return {
      subjectName: new Map((subjects.data ?? []).map((s) => [s.id, s.name])),
      teacherName: new Map(
        (staff.data ?? []).map((s) => [s.id, personName.get(s.person_id) ?? s.id.slice(0, 8)]),
      ),
      roomName: new Map((rooms.data ?? []).map((r) => [r.id, `${r.name} (${r.code})`])),
      sectionName: new Map((sections.data ?? []).map((s) => [s.id, s.name])),
    };
  }, [persons.data, subjects.data, staff.data, rooms.data, sections.data]);

  if (terms.isPending || sections.isPending) return <LoadingState />;
  if (terms.isError || sections.isError)
    return <ErrorState title={t("timetable.title")} onRetry={() => void terms.refetch()} />;

  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <TabsList>
          <TabsTrigger value="grid">{t("timetable.tabs.grid")}</TabsTrigger>
          <TabsTrigger value="teacher">{t("timetable.tabs.teacher")}</TabsTrigger>
          <TabsTrigger value="rooms">{t("timetable.tabs.rooms")}</TabsTrigger>
        </TabsList>
        <div className="min-w-52">
          <SelectField
            id="tt-term"
            label={t("timetable.term")}
            value={effectiveTerm}
            onChange={setTermId}
            options={(terms.data ?? []).map((term) => ({ value: term.id, label: term.name }))}
          />
        </div>
        <Button variant="outline" className="ms-auto" onClick={() => window.print()}>
          <Printer className="me-2 size-4" />
          {t("timetable.print")}
        </Button>
      </div>
      <TabsContent value="grid">
        <SectionGrid
          orgId={orgId}
          termId={effectiveTerm}
          entries={termEntries.data ?? []}
          entriesPending={termEntries.isPending}
          lookups={lookups}
        />
      </TabsContent>
      <TabsContent value="teacher">
        <TeacherGrid
          orgId={orgId}
          entries={termEntries.data ?? []}
          entriesPending={termEntries.isPending}
          lookups={lookups}
        />
      </TabsContent>
      <TabsContent value="rooms">
        <Rooms orgId={orgId} rooms={rooms.data ?? []} pending={rooms.isPending} />
      </TabsContent>
      {entries.isError ? (
        <ErrorState title={t("timetable.title")} onRetry={() => void entries.refetch()} />
      ) : null}
    </Tabs>
  );
}

function LessonCard({
  entry,
  lookups,
  showSection,
  draggable,
  onClick,
}: {
  entry: TimetableEntry;
  lookups: Lookups;
  showSection?: boolean | undefined;
  draggable?: boolean | undefined;
  onClick?: (() => void) | undefined;
}) {
  const hue = subjectHue(entry.subject_id);
  return (
    <button
      type="button"
      draggable={draggable}
      onClick={onClick}
      onDragStart={(e) => e.dataTransfer.setData("text/timetable-entry", entry.id)}
      className="group w-full rounded-2xl border p-2.5 text-start shadow-sm transition hover:shadow-md focus-visible:outline-2"
      style={{
        backgroundColor: `hsl(${hue} 85% 94%)`,
        borderColor: `hsl(${hue} 60% 78%)`,
        color: `hsl(${hue} 45% 22%)`,
      }}
    >
      <span className="flex items-center gap-1 font-semibold">
        {draggable ? <GripVertical className="size-3.5 shrink-0 opacity-50 print:hidden" /> : null}
        <span className="truncate">{lookups.subjectName.get(entry.subject_id) ?? "—"}</span>
      </span>
      <span className="mt-0.5 block truncate text-xs opacity-80">
        {showSection
          ? (lookups.sectionName.get(entry.class_section_id) ?? "")
          : entry.teacher_staff_id
            ? (lookups.teacherName.get(entry.teacher_staff_id) ?? "")
            : ""}
        {entry.room_id ? ` · ${lookups.roomName.get(entry.room_id) ?? ""}` : ""}
      </span>
      {entry.starts_at ? (
        <span className="block text-[11px] tabular-nums opacity-70" dir="ltr">
          {entry.starts_at.slice(0, 5)}
          {entry.ends_at ? `–${entry.ends_at.slice(0, 5)}` : ""}
        </span>
      ) : null}
    </button>
  );
}

function WeekGrid({
  entries,
  lookups,
  showSection,
  canManage,
  onCell,
  onDropEntry,
}: {
  entries: TimetableEntry[];
  lookups: Lookups;
  showSection?: boolean | undefined;
  canManage: boolean;
  onCell?: (day: number, period: number, entry: TimetableEntry | null) => void;
  onDropEntry?: (entryId: string, day: number, period: number) => void;
}) {
  const { t } = useTranslation();
  const [weekend, setWeekend] = useState(false);
  const [extra, setExtra] = useState(0);
  const days = weekend ? DAYS : SCHOOL_DAYS;
  const periods = gridPeriods(entries, extra);
  const dayNames = t("timetable.days", { returnObjects: true }) as string[];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Button variant="outline" size="sm" onClick={() => setWeekend((v) => !v)}>
          <CalendarDays className="me-2 size-4" />
          {t("timetable.showWeekend")}
        </Button>
        {periods.length < MAX_PERIOD ? (
          <Button variant="outline" size="sm" onClick={() => setExtra(periods.length + 1)}>
            <Plus className="me-2 size-4" />
            {t("timetable.addPeriod")}
          </Button>
        ) : null}
        {canManage ? (
          <span className="text-xs text-muted-foreground">{t("timetable.dragHint")}</span>
        ) : null}
      </div>
      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24" />
              {days.map((day) => (
                <TableHead key={day} className="min-w-36 text-center font-semibold">
                  {dayNames[day]}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {periods.map((period) => (
              <TableRow key={period}>
                <TableCell className="text-center font-medium text-muted-foreground">
                  {t("timetable.period", { n: period })}
                </TableCell>
                {days.map((day) => {
                  const entry = entryAt(entries, day, period);
                  return (
                    <TableCell
                      key={day}
                      className="p-1.5 align-top"
                      onDragOver={canManage ? (e) => e.preventDefault() : undefined}
                      onDrop={
                        canManage && onDropEntry
                          ? (e) => {
                              e.preventDefault();
                              const id = e.dataTransfer.getData("text/timetable-entry");
                              if (id) onDropEntry(id, day, period);
                            }
                          : undefined
                      }
                    >
                      {entry ? (
                        <LessonCard
                          entry={entry}
                          lookups={lookups}
                          showSection={showSection}
                          draggable={canManage}
                          onClick={
                            canManage && onCell ? () => onCell(day, period, entry) : undefined
                          }
                        />
                      ) : canManage && onCell ? (
                        <button
                          type="button"
                          onClick={() => onCell(day, period, null)}
                          className="flex min-h-14 w-full items-center justify-center rounded-2xl border border-dashed text-xs text-muted-foreground transition hover:border-primary/50 hover:bg-primary/5 hover:text-primary print:hidden"
                        >
                          <Plus className="me-1 size-3.5" />
                          {t("timetable.emptyCell")}
                        </button>
                      ) : (
                        <div className="min-h-14 rounded-2xl bg-muted/30" />
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </div>
  );
}

function SectionGrid({
  orgId,
  termId,
  entries,
  entriesPending,
  lookups,
}: {
  orgId: string;
  termId: string;
  entries: TimetableEntry[];
  entriesPending: boolean;
  lookups: Lookups;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const sections = useQuery(sectionsOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const rooms = useQuery(roomsOptions(orgId));
  const [sectionId, setSectionId] = useState("");
  const [dialog, setDialog] = useState<{
    entry: TimetableEntry | null;
    draft: SlotDraft;
    initial: SlotDraft;
  } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const section = (sections.data ?? []).find((s) => s.id === sectionId);
  const canManage = section
    ? hasPermIn(perms.rows, ORG_PERMS.timetableManage, section.branch_id)
    : hasPerm(perms.rows, ORG_PERMS.timetableManage);
  const mine = entries.filter((e) => e.class_section_id === sectionId);
  const gradeSubjects = (subjects.data ?? []).filter(
    (s) =>
      s.status === "active" &&
      (!section || s.grade_level_id === null || s.grade_level_id === section.grade_level_id),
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
      note: entry?.note ?? "",
    };
    setDialog({ entry, draft, initial: draft });
  };
  const dialogDirty = dialog ? isSlotDraftDirty(dialog.draft, dialog.initial) : false;
  const dialogPending = save.isPending || remove.isPending;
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
          options={(sections.data ?? [])
            .filter((s) => s.status === "active")
            .map((s) => ({ value: s.id, label: s.name }))}
        />
      </div>
      {actionError ? (
        <Alert variant="destructive">
          <AlertDescription>{t(`errors.${actionError}`)}</AlertDescription>
        </Alert>
      ) : null}
      {!sectionId || !termId ? (
        <EmptyState title={t("timetable.chooseSection")} />
      ) : entriesPending ? (
        <LoadingState />
      ) : (
        <>
          <h2 className="hidden text-lg font-bold print:block">
            {section?.name} · {t("timetable.title")}
          </h2>
          <WeekGrid
            entries={mine}
            lookups={lookups}
            canManage={canManage && !move.isPending}
            onCell={openCell}
            onDropEntry={(id, day, period) => move.mutate({ id, day, period })}
          />
          {loads.length ? (
            <div className="rounded-3xl border bg-card p-4 shadow-[var(--shadow-card)] print:hidden">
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
                      className="size-2 rounded-full"
                      style={{ backgroundColor: `hsl(${subjectHue(load.subjectId)} 70% 55%)` }}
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
        </>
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
              <SelectField
                id="tt-subject"
                label={t("timetable.subject")}
                value={draft.subjectId}
                onChange={(v) => setDialog({ ...dialog, draft: { ...draft, subjectId: v } })}
                options={gradeSubjects.map((s) => ({ value: s.id, label: s.name }))}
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
                  ...(staff.data ?? [])
                    .filter(
                      (s) =>
                        s.status === "active" &&
                        (!section || s.branch_id === null || s.branch_id === section.branch_id),
                    )
                    .map((s) => ({
                      value: s.id,
                      label: lookups.teacherName.get(s.id) ?? s.id.slice(0, 8),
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
                  ...(rooms.data ?? [])
                    .filter((r) => r.status === "active" && r.branch_id === section?.branch_id)
                    .map((r) => ({ value: r.id, label: `${r.name} (${r.code})` })),
                ]}
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  id="tt-starts"
                  label={t("timetable.startsAt")}
                  type="time"
                  value={draft.startsAt}
                  onChange={(v) => setDialog({ ...dialog, draft: { ...draft, startsAt: v } })}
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
                error={errors["note"] ? t(`timetable.validation.${errors["note"]}`) : undefined}
              />
              {conflicts.map((kind) => (
                <Alert key={kind} variant="destructive">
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
                  <AlertDescription>{t(`errors.${actionError}`)}</AlertDescription>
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

function TeacherGrid({
  orgId,
  entries,
  entriesPending,
  lookups,
}: {
  orgId: string;
  entries: TimetableEntry[];
  entriesPending: boolean;
  lookups: Lookups;
}) {
  const { t } = useTranslation();
  const staff = useQuery(staffOptions(orgId));
  const [teacherId, setTeacherId] = useState("");
  const mine = entries.filter((e) => e.teacher_staff_id === teacherId);
  return (
    <div className="space-y-4">
      <div className="max-w-sm print:hidden">
        <SelectField
          id="tt-teacher-view"
          label={t("timetable.teacher")}
          value={teacherId}
          onChange={setTeacherId}
          options={(staff.data ?? [])
            .filter((s) => s.status === "active")
            .map((s) => ({
              value: s.id,
              label: lookups.teacherName.get(s.id) ?? s.id.slice(0, 8),
            }))}
        />
      </div>
      {!teacherId ? (
        <EmptyState title={t("timetable.chooseTeacher")} />
      ) : entriesPending ? (
        <LoadingState />
      ) : mine.length === 0 ? (
        <EmptyState title={t("timetable.noEntries")} />
      ) : (
        <>
          <h2 className="hidden text-lg font-bold print:block">
            {lookups.teacherName.get(teacherId)} · {t("timetable.title")}
          </h2>
          <WeekGrid entries={mine} lookups={lookups} showSection canManage={false} />
        </>
      )}
    </div>
  );
}

function Rooms({
  orgId,
  rooms,
  pending,
}: {
  orgId: string;
  rooms: TimetableRoom[];
  pending: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const branches = useQuery(branchesOptions(orgId));
  const [dialog, setDialog] = useState<(RoomDraft & { initial: RoomDraft }) | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [archiveRoom, setArchiveRoom] = useState<TimetableRoom | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const branchName = new Map((branches.data ?? []).map((b) => [b.id, b.name]));
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "timetable"] });
  const save = useMutation({
    mutationFn: () =>
      saveRoom(orgId, dialog?.id ?? null, {
        branchId: dialog?.branchId as string,
        name: dialog?.name as string,
        code: dialog?.code as string,
        capacity: dialog?.capacity as string,
      }),
    onSuccess: async () => {
      setDialog(null);
      setActionError(null);
      await invalidate();
    },
    onError: (e) => setActionError(errorKey(e)),
  });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => setRoomStatus(id, status),
    onSuccess: async () => {
      setArchiveRoom(null);
      await invalidate();
    },
    onError: (e) => setActionError(errorKey(e)),
  });
  const errors = dialog ? validateRoom(dialog) : {};
  const canManageAny = hasPerm(perms.rows, ORG_PERMS.timetableManage);
  const dialogDirty = dialog ? isRoomDraftDirty(dialog, dialog.initial) : false;
  useEffect(() => {
    if (!dialogDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dialogDirty]);
  const requestCloseDialog = () => {
    if (save.isPending) return;
    if (dialogDirty) setConfirmDiscard(true);
    else setDialog(null);
  };

  if (pending) return <LoadingState />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <h3 className="flex items-center gap-2 font-semibold">
          <DoorOpen className="size-5" />
          {t("timetable.roomsTitle")}
        </h3>
        {canManageAny ? (
          <Button
            onClick={() => {
              const draft: RoomDraft = {
                id: null,
                branchId: "",
                name: "",
                code: "",
                capacity: "",
              };
              setDialog({ ...draft, initial: draft });
            }}
          >
            <Plus className="me-2 size-4" />
            {t("timetable.addRoom")}
          </Button>
        ) : null}
      </div>
      {actionError ? (
        <Alert variant="destructive">
          <AlertDescription>{t(`errors.${actionError}`)}</AlertDescription>
        </Alert>
      ) : null}
      {rooms.length === 0 ? (
        <EmptyState title={t("timetable.noRooms")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("timetable.roomName")}</TableHead>
                <TableHead>{t("timetable.roomCode")}</TableHead>
                <TableHead>{t("timetable.branch")}</TableHead>
                <TableHead>{t("timetable.roomCapacity")}</TableHead>
                <TableHead />
                <TableHead className="print:hidden" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rooms.map((room) => {
                const canManage = hasPermIn(perms.rows, ORG_PERMS.timetableManage, room.branch_id);
                return (
                  <TableRow key={room.id} className={cn(room.status !== "active" && "opacity-60")}>
                    <TableCell className="font-medium">{room.name}</TableCell>
                    <TableCell dir="ltr" className="text-start">
                      {room.code}
                    </TableCell>
                    <TableCell>{branchName.get(room.branch_id) ?? "—"}</TableCell>
                    <TableCell>{room.capacity ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant={room.status === "active" ? "secondary" : "outline"}>
                        {t(`timetable.roomStatus.${room.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="print:hidden">
                      {canManage && room.status !== "archived" ? (
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              const draft: RoomDraft = {
                                id: room.id,
                                branchId: room.branch_id,
                                name: room.name,
                                code: room.code,
                                capacity: room.capacity?.toString() ?? "",
                              };
                              setDialog({ ...draft, initial: draft });
                            }}
                          >
                            {t("timetable.editRoom")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={setStatus.isPending}
                            onClick={() =>
                              setStatus.mutate({
                                id: room.id,
                                status: room.status === "active" ? "inactive" : "active",
                              })
                            }
                          >
                            {t(
                              room.status === "active"
                                ? "timetable.deactivate"
                                : "timetable.reactivate",
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={setStatus.isPending}
                            onClick={() => setArchiveRoom(room)}
                          >
                            {t("timetable.archive")}
                          </Button>
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      <Dialog open={Boolean(dialog)} onOpenChange={(open) => !open && requestCloseDialog()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.id ? t("timetable.editRoom") : t("timetable.addRoom")}
            </DialogTitle>
            {dialogDirty ? <Badge variant="outline">{t("timetable.unsavedChanges")}</Badge> : null}
          </DialogHeader>
          {dialog ? (
            <fieldset disabled={save.isPending} className="space-y-4">
              <SelectField
                id="room-branch"
                label={t("timetable.branch")}
                value={dialog.branchId}
                onChange={(v) => setDialog({ ...dialog, branchId: v })}
                options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
                error={
                  errors["branchId"] ? t(`timetable.validation.${errors["branchId"]}`) : undefined
                }
              />
              <TextField
                id="room-name"
                label={t("timetable.roomName")}
                value={dialog.name}
                onChange={(v) => setDialog({ ...dialog, name: v })}
                error={errors["name"] ? t(`timetable.validation.${errors["name"]}`) : undefined}
              />
              <TextField
                id="room-code"
                label={t("timetable.roomCode")}
                dir="ltr"
                value={dialog.code}
                onChange={(v) => setDialog({ ...dialog, code: v })}
                error={errors["code"] ? t(`timetable.validation.${errors["code"]}`) : undefined}
              />
              <TextField
                id="room-capacity"
                label={t("timetable.roomCapacity")}
                type="number"
                value={dialog.capacity}
                onChange={(v) => setDialog({ ...dialog, capacity: v })}
                error={
                  errors["capacity"] ? t(`timetable.validation.${errors["capacity"]}`) : undefined
                }
              />
              {actionError ? (
                <Alert variant="destructive">
                  <AlertDescription>{t(`errors.${actionError}`)}</AlertDescription>
                </Alert>
              ) : null}
            </fieldset>
          ) : null}
          <DialogFooter>
            <Button
              disabled={save.isPending || !dialogDirty || Object.keys(errors).length > 0}
              onClick={() => save.mutate()}
            >
              {t("timetable.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmAction
        open={Boolean(archiveRoom)}
        onOpenChange={(open) => !open && setArchiveRoom(null)}
        title={t("timetable.archive")}
        body={t("timetable.archiveConfirm")}
        confirmLabel={t("timetable.archive")}
        pending={setStatus.isPending}
        onConfirm={() =>
          archiveRoom && setStatus.mutate({ id: archiveRoom.id, status: "archived" })
        }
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

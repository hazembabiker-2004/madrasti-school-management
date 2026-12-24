import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  TriangleAlert,
  CalendarDays,
  DoorOpen,
  GripVertical,
  Plus,
  Printer,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { PrintFooter, PrintHeader } from "@/components/app/print";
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
  yearsOptions,
} from "@/lib/school-api";
import { STAFF_TYPES, type AcademicTerm } from "@/lib/school";
import { orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { useCtx, useOrgPerms } from "@/lib/session";
import {
  DAYS,
  dragTargetState,
  duplicateSlots,
  entriesAt,
  gridPeriods,
  isRoomDraftDirty,
  isSlotDraftDirty,
  MAX_PERIOD,
  nextLesson,
  pickDefaultTerm,
  roomUsage,
  SCHOOL_DAYS,
  sectionsForTerm,
  slotConflicts,
  subjectInkIndex,
  teacherLoad,
  teacherPickerRows,
  subjectLoads,
  validateRoom,
  validateSlot,
  weekendCount,
  withCurrent,
  type RoomDraft,
  type SlotDraft,
  type TimetableEntry,
  type TimetableRoom,
} from "@/lib/timetable";
import {
  entriesOptions,
  entryNote,
  moveEntry,
  removeEntry,
  roomsOptions,
  roomUsageOptions,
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
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("timetable.title")}
      subtitle={t("timetable.subtitle")}
      perm={ORG_PERMS.timetableView}
    >
      {(orgId, membership) => (
        <Timetable orgId={orgId} orgName={localizedOrgName(membership, lang)} />
      )}
    </RequireOrg>
  );
}

type Lookups = {
  subjectName: Map<string, string>;
  teacherName: Map<string, string>;
  roomName: Map<string, string>;
  sectionName: Map<string, string>;
};

function Timetable({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("grid");
  const [termId, setTermId] = useState("");
  // Lifted so switching term never clears the chosen teacher (FE-G4-10).
  const [teacherId, setTeacherId] = useState("");
  // Lifted so the print button can refuse a blank sheet before a
  // section is chosen, exactly as it already did for the teacher tab.
  const [sectionId, setSectionId] = useState("");
  const ctx = useCtx();
  const issuedBy = ctx.data?.account?.display_name ?? ctx.data?.account?.email ?? undefined;
  const terms = useQuery(termsOptions(orgId));
  const years = useQuery(yearsOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));
  const rooms = useQuery(roomsOptions(orgId));
  const usage = useQuery(roomUsageOptions(orgId));
  const today = new Date().toISOString().slice(0, 10);
  const currentYearId = (years.data ?? []).find((y) => y.is_current)?.id ?? null;
  const effectiveTerm = termId || pickDefaultTerm(terms.data ?? [], today, currentYearId);
  const termEntries = useQuery(entriesOptions(orgId, effectiveTerm));
  const term = (terms.data ?? []).find((row) => row.id === effectiveTerm);
  const yearName = new Map((years.data ?? []).map((y) => [y.id, y.name]));
  const branchName = new Map((branches.data ?? []).map((b) => [b.id, b.name]));
  const printMeta = term ? `${term.name} · ${yearName.get(term.academic_year_id) ?? ""}` : "";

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

  // Every feeding query: a failed fetch must never masquerade as empty.
  const feeding = [terms, years, branches, sections, subjects, staff, persons, rooms, usage];
  if (feeding.some((q) => q.isPending) || (effectiveTerm && termEntries.isLoading))
    return <LoadingState />;
  const failed = [...feeding, termEntries].filter((q) => q.isError);
  if (failed.length)
    return (
      <ErrorState
        title={t("timetable.title")}
        onRetry={() => failed.forEach((q) => void q.refetch())}
      />
    );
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
            options={(terms.data ?? []).map((row) => ({
              value: row.id,
              label: `${row.name} · ${yearName.get(row.academic_year_id) ?? ""}`,
            }))}
          />
        </div>
        <Button
          variant="outline"
          className="ms-auto min-h-11"
          disabled={
            tab === "rooms"
              ? (rooms.data ?? []).length === 0
              : !effectiveTerm ||
                termEntries.isLoading ||
                (tab === "grid" && !sectionId) ||
                (tab === "teacher" &&
                  (!teacherId ||
                    !(termEntries.data ?? []).some((e) => e.teacher_staff_id === teacherId)))
          }
          onClick={() => window.print()}
        >
          <Printer className="me-2 size-4" />
          {t("timetable.print")}
        </Button>
      </div>
      <TabsContent value="grid">
        <SectionGrid
          key={effectiveTerm}
          orgId={orgId}
          orgName={orgName}
          termId={effectiveTerm}
          term={term}
          branchName={branchName}
          printMeta={printMeta}
          entries={termEntries.data ?? []}
          entriesPending={termEntries.isLoading}
          lookups={lookups}
          sectionId={sectionId}
          setSectionId={setSectionId}
          issuedBy={issuedBy}
        />
      </TabsContent>
      <TabsContent value="teacher">
        <TeacherGrid
          orgId={orgId}
          orgName={orgName}
          termId={effectiveTerm}
          teacherId={teacherId}
          setTeacherId={setTeacherId}
          branchName={branchName}
          branches={(branches.data ?? []).filter((branch) => branch.status !== "archived")}
          printMeta={printMeta}
          entries={termEntries.data ?? []}
          entriesPending={termEntries.isLoading}
          lookups={lookups}
          issuedBy={issuedBy}
        />
      </TabsContent>
      <TabsContent value="rooms">
        <Rooms
          orgId={orgId}
          orgName={orgName}
          rooms={rooms.data ?? []}
          usage={roomUsage(usage.data ?? [])}
          pending={false}
          issuedBy={issuedBy}
        />
      </TabsContent>
    </Tabs>
  );
}

/** Margin-rule ink per subject index (see subjectInkIndex). */
const SUBJECT_INK_CLASSES = [
  "border-s-[3px] border-s-chart-1",
  "border-s-[3px] border-s-chart-2",
  "border-s-[3px] border-s-chart-3",
  "border-s-[3px] border-s-chart-4",
  "border-s-[3px] border-s-chart-5",
] as const;

const SUBJECT_INK_DOT_CLASSES = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
] as const;

function LessonCard({
  entry,
  lookups,
  showSection,
  draggable,
  duplicateCount,
  ariaLabel,
  onClick,
  onDragStart,
  onDragEnd,
}: {
  entry: TimetableEntry;
  lookups: Lookups;
  showSection?: boolean | undefined;
  draggable?: boolean | undefined;
  duplicateCount?: number | undefined;
  ariaLabel?: string | undefined;
  onClick?: (() => void) | undefined;
  onDragStart?: (() => void) | undefined;
  onDragEnd?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const actionable = Boolean(onClick || draggable);
  // Paper card, ink margin rule: one of the five notebook inks
  // (--chart-1..5), so light, «حبر ليلي» and print all read from the
  // same tokens. No pastel fill, no algorithmic hue.
  const className = cn(
    "group min-h-11 w-full rounded-lg border bg-card p-2.5 text-start text-card-foreground print:[print-color-adjust:exact]",
    SUBJECT_INK_CLASSES[subjectInkIndex(entry.subject_id)],
    actionable && "transition-colors hover:bg-accent focus-visible:outline-2",
    (duplicateCount ?? 0) > 1 && "border-destructive outline-2 outline-destructive",
  );
  const body = (
    <>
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
        <span className="block text-[11px] tabular-nums opacity-80" dir="ltr">
          {entry.starts_at.slice(0, 5)}
          {entry.ends_at ? `–${entry.ends_at.slice(0, 5)}` : ""}
        </span>
      ) : null}
      {(duplicateCount ?? 0) > 1 ? (
        <span className="mt-1 flex items-center gap-1 text-[11px] font-bold text-destructive">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
          {t("timetable.duplicateSlot", { count: duplicateCount })}
        </span>
      ) : null}
    </>
  );
  // Read-only cards are plain content, never focusable buttons with no
  // action behind them (FE-G4-10).
  if (!actionable) {
    return <div className={className}>{body}</div>;
  }
  return (
    <button
      type="button"
      draggable={draggable}
      aria-label={ariaLabel}
      onClick={onClick}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/timetable-entry", entry.id);
        e.dataTransfer.effectAllowed = "move";
        onDragStart?.();
      }}
      onDragEnd={() => onDragEnd?.()}
      className={className}
    >
      {body}
    </button>
  );
}

function WeekGrid({
  entries,
  allEntries,
  lookups,
  showSection,
  canManage,
  canAssign,
  movePending,
  onCell,
  onDropEntry,
  onDropConflict,
}: {
  entries: TimetableEntry[];
  allEntries?: TimetableEntry[] | undefined;
  lookups: Lookups;
  showSection?: boolean | undefined;
  canManage: boolean;
  canAssign?: boolean | undefined;
  movePending?: boolean | undefined;
  onCell?: (day: number, period: number, entry: TimetableEntry | null) => void;
  onDropEntry?: (entryId: string, day: number, period: number) => void;
  onDropConflict?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const weekendLessons = weekendCount(entries);
  const [weekendChoice, setWeekendChoice] = useState<boolean | null>(null);
  // Weekend lessons are shown (and printed) by default, never hidden silently.
  const weekend = weekendChoice ?? weekendLessons > 0;
  const [extra, setExtra] = useState(0);
  const [dragId, setDragId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ day: number; period: number } | null>(null);
  const dragged = dragId ? ((allEntries ?? entries).find((e) => e.id === dragId) ?? null) : null;
  const days = weekend ? DAYS : SCHOOL_DAYS;
  const periods = gridPeriods(entries, extra);
  const dayNames = t("timetable.days", { returnObjects: true }) as string[];
  const todayDay = new Date().getDay();
  const duplicates = duplicateSlots(entries);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Button
          variant="outline"
          size="sm"
          className="min-h-11"
          aria-pressed={weekend}
          onClick={() => setWeekendChoice(!weekend)}
        >
          <CalendarDays className="me-2 size-4" />
          {t(weekend ? "timetable.hideWeekend" : "timetable.showWeekend")}
          {weekendLessons > 0 ? (
            <Badge variant="secondary" className="ms-2">
              {t("timetable.weekendHidden", { count: weekendLessons })}
            </Badge>
          ) : null}
        </Button>
        {canManage && periods.length < MAX_PERIOD ? (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => setExtra(periods.length + 1)}
          >
            <Plus className="me-2 size-4" />
            {t("timetable.addPeriod")}
          </Button>
        ) : null}
        {canManage ? (
          <span className="text-xs text-muted-foreground">{t("timetable.dragHint")}</span>
        ) : null}
      </div>
      {duplicates.length ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t("timetable.duplicateWarning")}</AlertDescription>
        </Alert>
      ) : null}
      {weekendLessons > 0 && !weekend ? (
        <p className="hidden text-sm font-medium print:block">
          {t("timetable.weekendHidden", { count: weekendLessons })}
        </p>
      ) : null}
      <TableCard>
        <Table className="timetable-grid">
          <TableHeader>
            <TableRow>
              <TableHead className="w-24" />
              {days.map((day) => (
                <TableHead
                  key={day}
                  aria-current={day === todayDay ? "date" : undefined}
                  className={cn(
                    "min-w-36 text-center font-semibold",
                    day === todayDay && "bg-primary/10 text-primary",
                  )}
                >
                  {dayNames[day]}
                  {day === todayDay ? (
                    <Badge variant="default" className="ms-2">
                      {t("timetable.today")}
                    </Badge>
                  ) : null}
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
                  const cellEntries = entriesAt(entries, day, period);
                  const target =
                    dragged && hover?.day === day && hover?.period === period
                      ? dragTargetState(allEntries ?? entries, dragged, day, period)
                      : null;
                  return (
                    <TableCell
                      key={day}
                      className={cn(
                        "p-1.5 align-top",
                        day === todayDay && "bg-primary/5",
                        target === "ok" && "rounded-lg bg-primary/10 outline-2 outline-primary",
                        target === "conflict" &&
                          "rounded-lg bg-destructive/10 outline-2 outline-destructive",
                      )}
                      onDragOver={
                        canManage && !movePending
                          ? (e) => {
                              e.preventDefault();
                              e.dataTransfer.dropEffect =
                                dragged &&
                                dragTargetState(allEntries ?? entries, dragged, day, period) ===
                                  "conflict"
                                  ? "none"
                                  : "move";
                              setHover({ day, period });
                            }
                          : undefined
                      }
                      onDragLeave={() => setHover(null)}
                      onDrop={
                        canManage && !movePending && onDropEntry
                          ? (e) => {
                              e.preventDefault();
                              const id = e.dataTransfer.getData("text/timetable-entry");
                              const moving = (allEntries ?? entries).find((row) => row.id === id);
                              setDragId(null);
                              setHover(null);
                              if (!id || !moving) return;
                              if (
                                dragTargetState(allEntries ?? entries, moving, day, period) ===
                                "conflict"
                              ) {
                                onDropConflict?.();
                                return;
                              }
                              onDropEntry(id, day, period);
                            }
                          : undefined
                      }
                    >
                      {cellEntries.length ? (
                        <div className="space-y-1.5">
                          {cellEntries.map((entry) => (
                            <LessonCard
                              key={entry.id}
                              entry={entry}
                              lookups={lookups}
                              showSection={showSection}
                              duplicateCount={cellEntries.length}
                              draggable={canManage && !movePending}
                              ariaLabel={t("timetable.cellLabel", {
                                day: dayNames[day],
                                period: t("timetable.period", { n: period }),
                                subject: lookups.subjectName.get(entry.subject_id) ?? "—",
                              })}
                              onDragStart={() => setDragId(entry.id)}
                              onDragEnd={() => {
                                setDragId(null);
                                setHover(null);
                              }}
                              onClick={
                                canManage && onCell ? () => onCell(day, period, entry) : undefined
                              }
                            />
                          ))}
                        </div>
                      ) : (canAssign ?? canManage) && onCell ? (
                        <button
                          type="button"
                          aria-label={t("timetable.emptyCellLabel", {
                            day: dayNames[day],
                            period: t("timetable.period", { n: period }),
                          })}
                          onClick={() => onCell(day, period, null)}
                          className="flex min-h-14 w-full items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground transition hover:border-primary/50 hover:bg-primary/5 hover:text-primary print:hidden"
                        >
                          <Plus className="me-1 size-3.5" />
                          {t("timetable.emptyCell")}
                        </button>
                      ) : (
                        <div className="min-h-14 rounded-lg bg-muted/30" />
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

function TeacherGrid({
  orgId,
  orgName,
  termId,
  teacherId,
  setTeacherId,
  branchName,
  branches,
  printMeta,
  entries,
  entriesPending,
  lookups,
  issuedBy,
}: {
  orgId: string;
  orgName: string;
  termId: string;
  teacherId: string;
  setTeacherId: (value: string) => void;
  branchName: Map<string, string>;
  branches: { id: string; name: string }[];
  printMeta: string;
  entries: TimetableEntry[];
  entriesPending: boolean;
  lookups: Lookups;
  issuedBy?: string | undefined;
}) {
  const { t } = useTranslation();
  const staff = useQuery(staffOptions(orgId));
  const [typeFilter, setTypeFilter] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const mine = entries.filter((e) => e.teacher_staff_id === teacherId);
  const teacher = (staff.data ?? []).find((row) => row.id === teacherId);
  const load = teacherLoad(mine);
  const now = new Date();
  const todayDay = now.getDay();
  const upcoming = nextLesson(mine, todayDay, now.getHours() * 60 + now.getMinutes());
  const dayNames = t("timetable.days", { returnObjects: true }) as string[];
  const teacherBranches = [
    ...new Set(
      mine
        .map((entry) => branchName.get(entry.branch_id))
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  const branchLabel = teacher
    ? teacher.branch_id
      ? (branchName.get(teacher.branch_id) ?? "")
      : t("timetable.orgWide")
    : "";
  const printBranches = teacherBranches.length ? teacherBranches.join(" · ") : branchLabel;
  const pickerRows = teacherPickerRows(staff.data ?? [], entries, {
    type: typeFilter,
    branchId: branchFilter,
    selectedId: teacherId,
  });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 print:hidden sm:grid-cols-3">
        <SelectField
          id="tt-teacher-type"
          label={t("school.staffTypeField")}
          value={typeFilter}
          onChange={setTypeFilter}
          options={[
            { value: "", label: t("timetable.allTypes") },
            ...STAFF_TYPES.map((type) => ({
              value: type,
              label: t(`school.staffType.${type}`),
            })),
          ]}
        />
        <SelectField
          id="tt-teacher-branch"
          label={t("timetable.branch")}
          value={branchFilter}
          onChange={setBranchFilter}
          options={[
            { value: "", label: t("timetable.allBranches") },
            ...branches.map((branch) => ({ value: branch.id, label: branch.name })),
          ]}
        />
        <SelectField
          id="tt-teacher-view"
          label={t("timetable.teacher")}
          value={teacherId}
          onChange={setTeacherId}
          options={pickerRows.map((row) => ({
            value: row.id,
            label: `${lookups.teacherName.get(row.id) ?? row.id.slice(0, 8)} · ${t(
              `school.staffType.${row.staff_type}`,
            )} · ${
              row.branch_id ? (branchName.get(row.branch_id) ?? "") : t("timetable.orgWide")
            }${row.status !== "active" ? ` ${t("timetable.inactiveSuffix")}` : ""}`,
          }))}
        />
      </div>
      {!termId ? (
        <EmptyState title={t("timetable.noTerm")} />
      ) : !teacherId ? (
        <EmptyState title={t("timetable.chooseTeacher")} />
      ) : entriesPending ? (
        <LoadingState />
      ) : mine.length === 0 ? (
        <EmptyState title={t("timetable.noEntries")} />
      ) : (
        <div className="print-landscape space-y-4">
          <PrintHeader
            title={t("timetable.title")}
            organization={orgName}
            branch={printBranches}
            scope={`${lookups.teacherName.get(teacherId) ?? ""} · ${printMeta} · ${t(
              "timetable.loadWeekly",
              { count: load.total },
            )}`}
            issuedBy={issuedBy}
          />
          <div className="notebook-surface space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              <Badge variant="secondary">{t("timetable.loadWeekly", { count: load.total })}</Badge>
              <Badge variant="outline">
                {t("timetable.teachingDays", { count: load.teachingDays })}
              </Badge>
              <Badge variant="outline">
                {t("timetable.freePeriods", { count: load.freePeriods })}
              </Badge>
              <Badge variant="outline">
                {t("timetable.todayLessons", { count: load.perDay[todayDay] ?? 0 })}
              </Badge>
              <Badge variant="outline">
                {upcoming
                  ? t("timetable.nextLesson", {
                      subject: lookups.subjectName.get(upcoming.entry.subject_id) ?? "—",
                      day: dayNames[upcoming.entry.day_of_week],
                      period: t("timetable.period", { n: upcoming.entry.period }),
                    })
                  : t("timetable.noNextLesson")}
              </Badge>
            </div>
            <div
              className="flex flex-wrap gap-2"
              aria-label={t("timetable.loadWeekly", { count: load.total })}
            >
              {load.perDay.map((count, day) =>
                // Weekend badges only when taught then (or today).
                day >= 5 && count === 0 && day !== todayDay ? null : (
                  <Badge
                    key={day}
                    variant={day === todayDay ? "default" : count ? "secondary" : "outline"}
                    className="tabular-nums"
                  >
                    {dayNames[day]}: {count}
                    {day === todayDay ? ` · ${t("timetable.today")}` : ""}
                  </Badge>
                ),
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{t("timetable.gaps")}: </span>
              {load.gaps.length
                ? load.gaps
                    .map((gap) =>
                      t("timetable.gapDay", {
                        day: dayNames[gap.day],
                        periods: gap.periods.join("، "),
                      }),
                    )
                    .join(" · ")
                : t("timetable.noGaps")}
            </p>
          </div>
          <WeekGrid entries={mine} lookups={lookups} showSection canManage={false} />
          <PrintFooter issuedBy={issuedBy} />
        </div>
      )}
    </div>
  );
}

function Rooms({
  orgId,
  orgName,
  rooms,
  usage,
  pending,
  issuedBy,
}: {
  orgId: string;
  orgName: string;
  rooms: TimetableRoom[];
  usage: Map<string, number>;
  pending: boolean;
  issuedBy?: string | undefined;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const branches = useQuery(branchesOptions(orgId));
  const [dialog, setDialog] = useState<(RoomDraft & { initial: RoomDraft }) | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [statusRoom, setStatusRoom] = useState<{ room: TimetableRoom; status: string } | null>(
    null,
  );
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
      setStatusRoom(null);
      setActionError(null);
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
      <PrintHeader
        title={t("timetable.roomsTitle")}
        organization={orgName}
        branch={t("timetable.allBranches")}
        scope={t("timetable.title")}
        issuedBy={issuedBy}
      />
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
          <AlertDescription>{t(actionError)}</AlertDescription>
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
                    <TableCell className="font-medium">
                      {room.name}
                      {(usage.get(room.id) ?? 0) > 0 ? (
                        <Badge variant="outline" className="ms-2">
                          {t("timetable.roomUsageLabel", { count: usage.get(room.id) })}
                        </Badge>
                      ) : null}
                    </TableCell>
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
                            className="min-h-11"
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
                            className="min-h-11"
                            disabled={setStatus.isPending}
                            onClick={() =>
                              room.status === "active"
                                ? setStatusRoom({ room, status: "inactive" })
                                : setStatus.mutate({ id: room.id, status: "active" })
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
                            className="min-h-11"
                            disabled={setStatus.isPending}
                            onClick={() => setStatusRoom({ room, status: "archived" })}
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
      <PrintFooter issuedBy={issuedBy} />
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
                options={(branches.data ?? [])
                  .filter(
                    (b) =>
                      b.id === dialog.branchId ||
                      hasPermIn(perms.rows, ORG_PERMS.timetableManage, b.id),
                  )
                  .map((b) => ({ value: b.id, label: b.name }))}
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
                onChange={(v) => setDialog({ ...dialog, code: v.toUpperCase() })}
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
                  <AlertDescription>{t(actionError)}</AlertDescription>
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
        open={Boolean(statusRoom)}
        onOpenChange={(open) => !open && setStatusRoom(null)}
        title={t(statusRoom?.status === "archived" ? "timetable.archive" : "timetable.deactivate")}
        body={
          statusRoom && (usage.get(statusRoom.room.id) ?? 0) > 0
            ? t("timetable.roomInUseWarning", { count: usage.get(statusRoom.room.id) })
            : t(
                statusRoom?.status === "archived"
                  ? "timetable.archiveConfirm"
                  : "timetable.deactivateConfirm",
              )
        }
        confirmLabel={t(
          statusRoom?.status === "archived" ? "timetable.archive" : "timetable.deactivate",
        )}
        pending={setStatus.isPending}
        onConfirm={() =>
          statusRoom && setStatus.mutate({ id: statusRoom.room.id, status: statusRoom.status })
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

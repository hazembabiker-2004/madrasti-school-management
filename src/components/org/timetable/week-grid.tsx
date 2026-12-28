import { BookOpen, TriangleAlert, CalendarDays, GripVertical, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TiltBadge } from "@/components/app/notebook";
import { pastelClass, pastelFor } from "@/components/app/notebook-pastel";
import { TableCard } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import {
  DAYS,
  dragTargetState,
  duplicateSlots,
  entriesAt,
  gridPeriods,
  MAX_PERIOD,
  SCHOOL_DAYS,
  subjectInkIndex,
  weekendCount,
  type TimetableEntry,
} from "@/lib/timetable";
import { cn } from "@/lib/utils";
import { type Lookups, SUBJECT_INK_CLASSES } from "@/components/org/timetable/helpers";

export function LessonCard({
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
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const isCurrent = Boolean(
    entry.day_of_week === now.getDay() &&
    entry.starts_at &&
    entry.ends_at &&
    entry.starts_at.slice(0, 5) <= hhmm &&
    hhmm < entry.ends_at.slice(0, 5),
  );
  const className = cn(
    "group relative min-h-11 w-full rounded-xl border bg-card p-2.5 text-start text-card-foreground print:[print-color-adjust:exact]",
    SUBJECT_INK_CLASSES[subjectInkIndex(entry.subject_id)],
    isCurrent && "border-2 border-primary bg-chip-green/50",
    actionable && "transition-colors hover:bg-chip-green/60 focus-visible:outline-2",
    (duplicateCount ?? 0) > 1 && "border-destructive outline-2 outline-destructive",
  );
  const body = (
    <>
      {isCurrent ? (
        <span className="absolute -top-2.5 end-2">
          <TiltBadge>{t("timetable.now")}</TiltBadge>
        </span>
      ) : null}
      <span className="flex items-center gap-2 font-semibold">
        <span
          aria-hidden
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-[10px]",
            pastelClass(pastelFor(entry.subject_id)),
          )}
        >
          <BookOpen className="size-4" aria-hidden />
        </span>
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

export function WeekGrid({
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
                    day === todayDay && "bg-primary text-white",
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
                        day === todayDay && "bg-chip-green/50",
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
                          className="flex min-h-14 w-full items-center justify-center rounded-xl border border-dashed border-border-green text-xs text-muted-foreground transition hover:border-primary hover:bg-chip-green hover:text-primary print:hidden"
                        >
                          <Plus className="me-1 size-3.5" />
                          {t("timetable.emptyCell")}
                        </button>
                      ) : (
                        <div className="min-h-14 rounded-xl bg-chip-amber/50" />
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

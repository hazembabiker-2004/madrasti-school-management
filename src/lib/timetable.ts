/** Phase 10 timetable: row shapes and pure grid/conflict logic. */

/** 0 = Sunday .. 6 = Saturday (Sudan school week starts Sunday). */
export const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const SCHOOL_DAYS = [0, 1, 2, 3, 4] as const;
export const MAX_PERIOD = 12;
export const DEFAULT_PERIODS = 8;

export type TimetableRoom = {
  id: string;
  organization_id: string;
  branch_id: string;
  name: string;
  code: string;
  capacity: number | null;
  status: string;
  created_at: string;
};

export type TimetableEntry = {
  id: string;
  organization_id: string;
  branch_id: string;
  class_section_id: string;
  subject_id: string;
  teacher_staff_id: string | null;
  room_id: string | null;
  academic_year_id: string;
  academic_term_id: string;
  day_of_week: number;
  period: number;
  starts_at: string | null;
  ends_at: string | null;
  /** Never in list reads; fetched via timetable_entry_note for managers only. */
  note?: string | null;
  status: string;
  created_at: string;
};

export type SlotDraft = {
  sectionId: string;
  subjectId: string;
  teacherId: string;
  roomId: string;
  day: number;
  period: number;
  startsAt: string;
  endsAt: string;
  note: string;
};

export type ConflictKind = "section" | "teacher" | "room";

/**
 * Instant client-side conflict check against every loaded entry of the
 * term; the database unique indexes stay the final authority.
 */
export function slotConflicts(
  entries: readonly TimetableEntry[],
  draft: Pick<SlotDraft, "sectionId" | "teacherId" | "roomId" | "day" | "period"> &
    Partial<Pick<SlotDraft, "startsAt" | "endsAt">>,
  excludeId: string | null,
): ConflictKind[] {
  const kinds = new Set<ConflictKind>();
  for (const entry of entries) {
    if (entry.status !== "active" || entry.id === excludeId) continue;
    if (entry.day_of_week !== draft.day) continue;
    // Same period, or explicit clock times that overlap (mirrors the RPC).
    const overlaps =
      entry.period === draft.period ||
      Boolean(
        draft.startsAt &&
        draft.endsAt &&
        entry.starts_at &&
        entry.ends_at &&
        entry.starts_at.slice(0, 5) < draft.endsAt &&
        draft.startsAt < entry.ends_at.slice(0, 5),
      );
    if (!overlaps) continue;
    if (entry.class_section_id === draft.sectionId) kinds.add("section");
    if (draft.teacherId && entry.teacher_staff_id === draft.teacherId) kinds.add("teacher");
    if (draft.roomId && entry.room_id === draft.roomId) kinds.add("room");
  }
  return [...kinds];
}

/** Entry occupying one grid cell, if any. */
export function entryAt(
  entries: readonly TimetableEntry[],
  day: number,
  period: number,
): TimetableEntry | null {
  return (
    entries.find((e) => e.status === "active" && e.day_of_week === day && e.period === period) ??
    null
  );
}

/** Highest period in use, at least the default school day length. */
export function gridPeriods(entries: readonly TimetableEntry[], extra: number): number[] {
  const highest = entries.reduce((max, e) => Math.max(max, e.period), DEFAULT_PERIODS);
  const count = Math.min(MAX_PERIOD, Math.max(highest, extra));
  return Array.from({ length: count }, (_, i) => i + 1);
}

export type SubjectLoad = {
  subjectId: string;
  assigned: number;
  target: number | null;
  /** assigned - target when a target exists, else null. */
  delta: number | null;
};

/** Weekly lessons assigned per subject vs the subject's weekly target. */
export function subjectLoads(
  entries: readonly TimetableEntry[],
  subjects: readonly { id: string; weekly_periods: number | null }[],
): SubjectLoad[] {
  return subjects.map((subject) => {
    const assigned = entries.filter(
      (e) => e.status === "active" && e.subject_id === subject.id,
    ).length;
    const target = subject.weekly_periods;
    return {
      subjectId: subject.id,
      assigned,
      target,
      delta: target === null ? null : assigned - target,
    };
  });
}

export function validateSlot(draft: SlotDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.sectionId) errors["sectionId"] = "required";
  if (!draft.subjectId) errors["subjectId"] = "required";
  if (!Number.isInteger(draft.day) || draft.day < 0 || draft.day > 6) errors["day"] = "invalid";
  if (!Number.isInteger(draft.period) || draft.period < 1 || draft.period > MAX_PERIOD) {
    errors["period"] = "invalid";
  }
  if (Boolean(draft.startsAt) !== Boolean(draft.endsAt)) {
    errors[draft.startsAt ? "endsAt" : "startsAt"] = "timePair";
  } else if (draft.startsAt && draft.endsAt && draft.endsAt <= draft.startsAt) {
    errors["endsAt"] = "endsBeforeStarts";
  }
  if (draft.note.length > 300) errors["note"] = "noteTooLong";
  return errors;
}

export function validateRoom(input: {
  branchId: string;
  name: string;
  code: string;
  capacity: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.branchId) errors["branchId"] = "required";
  if (input.name.trim().length < 1 || input.name.trim().length > 80) errors["name"] = "invalid";
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(input.code.trim())) errors["code"] = "invalidCode";
  if (input.capacity.trim()) {
    const value = Number(input.capacity);
    if (!Number.isInteger(value) || value < 1 || value > 2000) errors["capacity"] = "invalid";
  }
  return errors;
}

/**
 * Subject ink from the notebook's limited series — chalkboard green,
 * brass, stamp, sage, umber (the --chart-1..5 tokens, which carry
 * light, «حبر ليلي» dark and print values). The design system forbids
 * rainbow/algorithmic identity colouring: a subject is assigned one
 * of the five inks deterministically from its id, never an arbitrary
 * hue, and the lesson card stays paper with an ink margin rule rather
 * than a pastel fill that would glare on the dark register.
 */
export const SUBJECT_INK_COUNT = 5;

export function subjectInkIndex(subjectId: string): number {
  let hash = 0;
  for (let i = 0; i < subjectId.length; i += 1) {
    hash = (hash * 31 + subjectId.charCodeAt(i)) % 997;
  }
  return hash % SUBJECT_INK_COUNT;
}

/** A dialog draft differs from the snapshot it opened with. */
export function isSlotDraftDirty(draft: SlotDraft, initial: SlotDraft): boolean {
  return (
    draft.sectionId !== initial.sectionId ||
    draft.subjectId !== initial.subjectId ||
    draft.teacherId !== initial.teacherId ||
    draft.roomId !== initial.roomId ||
    draft.day !== initial.day ||
    draft.period !== initial.period ||
    draft.startsAt !== initial.startsAt ||
    draft.endsAt !== initial.endsAt ||
    draft.note !== initial.note
  );
}

export type RoomDraft = {
  id: string | null;
  branchId: string;
  name: string;
  code: string;
  capacity: string;
};

export function isRoomDraftDirty(draft: RoomDraft, initial: RoomDraft): boolean {
  return (
    draft.branchId !== initial.branchId ||
    draft.name !== initial.name ||
    draft.code !== initial.code ||
    draft.capacity !== initial.capacity
  );
}

export type TermLike = {
  id: string;
  academic_year_id: string;
  starts_on: string;
  ends_on: string;
  status: string;
  sort_order: number;
};

/**
 * Default term: the open term containing today, else the current year's
 * nearest open term, else the nearest upcoming, else the latest open,
 * else the first. Never silently the oldest year (QA3).
 */
export function pickDefaultTerm(
  terms: readonly TermLike[],
  today: string,
  currentYearId: string | null,
): string {
  if (terms.length === 0) return "";
  const open = terms.filter((term) => term.status !== "closed" && term.status !== "archived");
  const pool = open.length ? open : [...terms];
  const containing = pool.find((term) => term.starts_on <= today && today <= term.ends_on);
  if (containing) return containing.id;
  const byStart = [...pool].sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const upcoming = byStart.find((term) => term.starts_on > today);
  const currentYear = currentYearId
    ? byStart.filter((term) => term.academic_year_id === currentYearId)
    : [];
  if (currentYear.length) {
    return (
      currentYear.find((term) => term.starts_on > today) ?? currentYear[currentYear.length - 1]!
    ).id;
  }
  if (upcoming) return upcoming.id;
  return byStart[byStart.length - 1]!.id;
}

/** Sections belonging to the selected term's academic year (QA3). */
export function sectionsForTerm<T extends { academic_year_id: string }>(
  sections: readonly T[],
  term: { academic_year_id: string } | undefined,
): T[] {
  if (!term) return [];
  return sections.filter((section) => section.academic_year_id === term.academic_year_id);
}

/** Active rows plus the currently-referenced row even if since deactivated (QA4). */
export function withCurrent<T extends { id: string; status: string }>(
  rows: readonly T[],
  currentId: string,
): T[] {
  return rows.filter(
    (row) => row.status === "active" || (currentId !== "" && row.id === currentId),
  );
}

/** Active lessons on Friday/Saturday, which the default grid hides (QA3). */
export function weekendCount(entries: readonly TimetableEntry[]): number {
  return entries.filter((e) => e.status === "active" && e.day_of_week >= 5).length;
}

export type DragTarget = "same" | "ok" | "conflict";

/** Whether dropping the dragged entry on a cell would conflict (QA1). */
export function dragTargetState(
  entries: readonly TimetableEntry[],
  dragged: TimetableEntry,
  day: number,
  period: number,
): DragTarget {
  if (dragged.day_of_week === day && dragged.period === period) return "same";
  const conflicts = slotConflicts(
    entries,
    {
      sectionId: dragged.class_section_id,
      teacherId: dragged.teacher_staff_id ?? "",
      roomId: dragged.room_id ?? "",
      day,
      period,
      startsAt: dragged.starts_at?.slice(0, 5) ?? "",
      endsAt: dragged.ends_at?.slice(0, 5) ?? "",
    },
    dragged.id,
  );
  return conflicts.length ? "conflict" : "ok";
}

/** Active-lesson count per room, for the numeric deactivation warning (QA4). */
export function roomUsage(rows: readonly { room_id: string | null }[]): Map<string, number> {
  const usage = new Map<string, number>();
  for (const row of rows) {
    if (row.room_id) usage.set(row.room_id, (usage.get(row.room_id) ?? 0) + 1);
  }
  return usage;
}

/** Every active entry occupying one grid cell (duplicates stay visible). */
export function entriesAt(
  entries: readonly TimetableEntry[],
  day: number,
  period: number,
): TimetableEntry[] {
  return entries.filter(
    (e) => e.status === "active" && e.day_of_week === day && e.period === period,
  );
}

export type DuplicateSlot = { day: number; period: number; entries: TimetableEntry[] };

/** Cells holding more than one active lesson, in day/period order. */
export function duplicateSlots(entries: readonly TimetableEntry[]): DuplicateSlot[] {
  const bySlot = new Map<string, DuplicateSlot>();
  for (const entry of entries) {
    if (entry.status !== "active") continue;
    const key = `${entry.day_of_week}:${entry.period}`;
    const slot = bySlot.get(key) ?? { day: entry.day_of_week, period: entry.period, entries: [] };
    slot.entries.push(entry);
    bySlot.set(key, slot);
  }
  return [...bySlot.values()]
    .filter((slot) => slot.entries.length > 1)
    .sort((a, b) => a.day - b.day || a.period - b.period);
}

export type TeacherLoad = {
  total: number;
  /** Active lessons per weekday, index 0=Sunday .. 6=Saturday. */
  perDay: number[];
  teachingDays: number;
  /** Unoccupied school-week (Sun-Thu) slots within the displayed periods. */
  freePeriods: number;
  /** Empty periods between the first and last lesson of a teaching day. */
  gaps: { day: number; periods: number[] }[];
  duplicates: DuplicateSlot[];
};

/** Weekly load, free periods and internal gaps for one teacher's entries. */
export function teacherLoad(entries: readonly TimetableEntry[]): TeacherLoad {
  const active = entries.filter((e) => e.status === "active");
  const perDay = DAYS.map((day) => active.filter((e) => e.day_of_week === day).length);
  const periodCount = gridPeriods(active, 0).length;
  const occupiedSchoolSlots = new Set(
    active
      .filter((e) => (SCHOOL_DAYS as readonly number[]).includes(e.day_of_week))
      .map((e) => `${e.day_of_week}:${e.period}`),
  );
  const gaps: TeacherLoad["gaps"] = [];
  for (const day of DAYS) {
    const periods = [
      ...new Set(active.filter((e) => e.day_of_week === day).map((e) => e.period)),
    ].sort((a, b) => a - b);
    if (periods.length < 2) continue;
    const empty: number[] = [];
    for (let period = periods[0]! + 1; period < periods[periods.length - 1]!; period += 1) {
      if (!periods.includes(period)) empty.push(period);
    }
    if (empty.length) gaps.push({ day, periods: empty });
  }
  return {
    total: active.length,
    perDay,
    teachingDays: perDay.filter((count) => count > 0).length,
    freePeriods: SCHOOL_DAYS.length * periodCount - occupiedSchoolSlots.size,
    gaps,
    duplicates: duplicateSlots(active),
  };
}

export type NextLesson = { entry: TimetableEntry; dayOffset: number };

/**
 * The next lesson from `day`/`minutes` (local clock): today's remaining
 * timed lessons first, then the earliest lesson of the next teaching
 * day within the coming week. Untimed lessons today cannot be ordered
 * against the clock, so they only surface from tomorrow onwards.
 */
export function nextLesson(
  entries: readonly TimetableEntry[],
  day: number,
  minutes: number,
): NextLesson | null {
  const active = entries.filter((e) => e.status === "active");
  const startMinutes = (entry: TimetableEntry) =>
    entry.starts_at
      ? Number(entry.starts_at.slice(0, 2)) * 60 + Number(entry.starts_at.slice(3, 5))
      : null;
  const byTimeThenPeriod = (a: TimetableEntry, b: TimetableEntry) =>
    (startMinutes(a) ?? Number.MAX_SAFE_INTEGER) - (startMinutes(b) ?? Number.MAX_SAFE_INTEGER) ||
    a.period - b.period;
  const today = active
    .filter((e) => e.day_of_week === day && (startMinutes(e) ?? -1) > minutes)
    .sort(byTimeThenPeriod);
  if (today[0]) return { entry: today[0], dayOffset: 0 };
  for (let offset = 1; offset <= 7; offset += 1) {
    const upcoming = active
      .filter((e) => e.day_of_week === (day + offset) % 7)
      .sort(byTimeThenPeriod);
    if (upcoming[0]) return { entry: upcoming[0], dayOffset: offset };
  }
  return null;
}

export type TeacherPickerStaff = {
  id: string;
  branch_id: string | null;
  staff_type: string;
  status: string;
};

/**
 * Teacher-picker rows under type/branch filters. The current selection
 * always stays listed, so filtering or switching term never silently
 * drops the chosen teacher; inactive staff stay only while they still
 * teach in the term, and org-wide staff (branch_id null) match every
 * branch filter.
 */
export function teacherPickerRows<T extends TeacherPickerStaff>(
  staff: readonly T[],
  entries: readonly TimetableEntry[],
  filter: { type: string; branchId: string; selectedId: string },
): T[] {
  return staff.filter((row) => {
    const teaching = entries.some((e) => e.teacher_staff_id === row.id);
    if (row.status !== "active" && !teaching && row.id !== filter.selectedId) return false;
    if (row.id === filter.selectedId) return true;
    if (filter.type && row.staff_type !== filter.type) return false;
    if (filter.branchId && row.branch_id !== null && row.branch_id !== filter.branchId)
      return false;
    return true;
  });
}

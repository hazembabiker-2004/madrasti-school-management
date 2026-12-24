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
  note: string | null;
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
  if (draft.startsAt && draft.endsAt && draft.endsAt <= draft.startsAt) {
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

/** Deterministic pastel hue per subject so the grid reads at a glance. */
export function subjectHue(subjectId: string): number {
  let hash = 0;
  for (let i = 0; i < subjectId.length; i += 1) {
    hash = (hash * 31 + subjectId.charCodeAt(i)) % 360;
  }
  return hash;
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

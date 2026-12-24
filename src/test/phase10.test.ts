import { describe, expect, it } from "vitest";

import {
  dragTargetState,
  duplicateSlots,
  entriesAt,
  entryAt,
  gridPeriods,
  isRoomDraftDirty,
  pickDefaultTerm,
  roomUsage,
  sectionsForTerm,
  isSlotDraftDirty,
  nextLesson,
  slotConflicts,
  SUBJECT_INK_COUNT,
  subjectInkIndex,
  subjectLoads,
  teacherLoad,
  teacherPickerRows,
  validateRoom,
  validateSlot,
  weekendCount,
  withCurrent,
  type TimetableEntry,
} from "@/lib/timetable";

function entry(partial: Partial<TimetableEntry>): TimetableEntry {
  return {
    id: "e1",
    organization_id: "org",
    branch_id: "br",
    class_section_id: "sec1",
    subject_id: "math",
    teacher_staff_id: "t1",
    room_id: "r1",
    academic_year_id: "y",
    academic_term_id: "term",
    day_of_week: 0,
    period: 1,
    starts_at: null,
    ends_at: null,
    note: null,
    status: "active",
    created_at: "",
    ...partial,
  };
}

describe("phase 10 timetable logic", () => {
  it("detects section, teacher and room conflicts instantly", () => {
    const entries = [entry({})];
    expect(
      slotConflicts(
        entries,
        { sectionId: "sec1", teacherId: "", roomId: "", day: 0, period: 1 },
        null,
      ),
    ).toEqual(["section"]);
    expect(
      slotConflicts(
        entries,
        { sectionId: "sec2", teacherId: "t1", roomId: "r1", day: 0, period: 1 },
        null,
      ),
    ).toEqual(["teacher", "room"]);
    expect(
      slotConflicts(
        entries,
        { sectionId: "sec2", teacherId: "t2", roomId: "r2", day: 0, period: 2 },
        null,
      ),
    ).toEqual([]);
    // Editing the same entry never conflicts with itself; archived rows free the slot.
    expect(
      slotConflicts(
        entries,
        { sectionId: "sec1", teacherId: "t1", roomId: "r1", day: 0, period: 1 },
        "e1",
      ),
    ).toEqual([]);
    expect(
      slotConflicts(
        [entry({ status: "archived" })],
        { sectionId: "sec1", teacherId: "t1", roomId: "r1", day: 0, period: 1 },
        null,
      ),
    ).toEqual([]);
  });

  it("builds the grid and finds cell entries", () => {
    const entries = [entry({ day_of_week: 2, period: 9 })];
    expect(entryAt(entries, 2, 9)?.id).toBe("e1");
    expect(entryAt(entries, 2, 8)).toBeNull();
    expect(gridPeriods([], 0)).toHaveLength(8);
    expect(gridPeriods(entries, 0)).toHaveLength(9);
    expect(gridPeriods([], 99)).toHaveLength(12);
  });

  it("compares assigned lessons with weekly subject targets", () => {
    const entries = [
      entry({ id: "a", period: 1 }),
      entry({ id: "b", period: 2 }),
      entry({ id: "c", period: 3, subject_id: "arabic" }),
      entry({ id: "d", period: 4, status: "archived" }),
    ];
    const loads = subjectLoads(entries, [
      { id: "math", weekly_periods: 5 },
      { id: "arabic", weekly_periods: 1 },
      { id: "science", weekly_periods: null },
    ]);
    expect(loads).toEqual([
      { subjectId: "math", assigned: 2, target: 5, delta: -3 },
      { subjectId: "arabic", assigned: 1, target: 1, delta: 0 },
      { subjectId: "science", assigned: 0, target: null, delta: null },
    ]);
  });

  it("validates slots and rooms", () => {
    const base = {
      sectionId: "s",
      subjectId: "m",
      teacherId: "",
      roomId: "",
      day: 0,
      period: 1,
      startsAt: "08:00",
      endsAt: "08:45",
      note: "",
    };
    expect(validateSlot(base)).toEqual({});
    expect(validateSlot({ ...base, subjectId: "" })["subjectId"]).toBe("required");
    expect(validateSlot({ ...base, day: 7 })["day"]).toBe("invalid");
    expect(validateSlot({ ...base, period: 13 })["period"]).toBe("invalid");
    expect(validateSlot({ ...base, endsAt: "07:00" })["endsAt"]).toBe("endsBeforeStarts");
    expect(validateSlot({ ...base, endsAt: "" })["endsAt"]).toBe("timePair");
    expect(validateSlot({ ...base, startsAt: "" })["startsAt"]).toBe("timePair");
    expect(validateRoom({ branchId: "b", name: "قاعة 1", code: "R-1", capacity: "40" })).toEqual(
      {},
    );
    expect(validateRoom({ branchId: "", name: "", code: "bad code!", capacity: "0" })).toEqual({
      branchId: "required",
      name: "invalid",
      code: "invalidCode",
      capacity: "invalid",
    });
  });

  it("detects explicit clock-time overlap across periods", () => {
    const entries = [entry({ period: 1, starts_at: "08:00:00", ends_at: "08:45:00" })];
    expect(
      slotConflicts(
        entries,
        {
          sectionId: "sec2",
          teacherId: "t1",
          roomId: "",
          day: 0,
          period: 2,
          startsAt: "08:30",
          endsAt: "09:15",
        },
        null,
      ),
    ).toEqual(["teacher"]);
    expect(
      slotConflicts(
        entries,
        {
          sectionId: "sec2",
          teacherId: "t1",
          roomId: "",
          day: 0,
          period: 2,
          startsAt: "08:45",
          endsAt: "09:30",
        },
        null,
      ),
    ).toEqual([]);
  });

  it("tracks dialog dirty state against the opening snapshot", () => {
    const draft = {
      sectionId: "s",
      subjectId: "m",
      teacherId: "",
      roomId: "",
      day: 0,
      period: 1,
      startsAt: "",
      endsAt: "",
      note: "",
    };
    expect(isSlotDraftDirty(draft, draft)).toBe(false);
    expect(isSlotDraftDirty({ ...draft, note: "x" }, draft)).toBe(true);
    const room = { id: null, branchId: "b", name: "قاعة", code: "R1", capacity: "40" };
    expect(isRoomDraftDirty(room, room)).toBe(false);
    expect(isRoomDraftDirty({ ...room, capacity: "41" }, room)).toBe(true);
  });

  it("assigns subjects one of the five notebook inks, never a hue", () => {
    expect(SUBJECT_INK_COUNT).toBe(5);
    expect(subjectInkIndex("math")).toBe(subjectInkIndex("math"));
    const used = new Set(Array.from({ length: 200 }, (_, i) => subjectInkIndex(`subject-${i}`)));
    for (const index of used) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(SUBJECT_INK_COUNT);
    }
    expect(used.size).toBe(SUBJECT_INK_COUNT);
  });

  it("picks the current term, filters sections by its year, counts weekend lessons", () => {
    const terms = [
      {
        id: "old",
        academic_year_id: "y1",
        starts_on: "2025-09-01",
        ends_on: "2025-12-31",
        status: "active",
        sort_order: 1,
      },
      {
        id: "now",
        academic_year_id: "y2",
        starts_on: "2026-09-01",
        ends_on: "2026-12-31",
        status: "active",
        sort_order: 1,
      },
      {
        id: "next",
        academic_year_id: "y2",
        starts_on: "2027-01-10",
        ends_on: "2027-05-31",
        status: "planned",
        sort_order: 2,
      },
      {
        id: "closed",
        academic_year_id: "y2",
        starts_on: "2026-10-01",
        ends_on: "2026-11-01",
        status: "closed",
        sort_order: 0,
      },
    ];
    expect(pickDefaultTerm(terms, "2026-10-15", "y2")).toBe("now");
    expect(pickDefaultTerm(terms, "2027-01-01", "y2")).toBe("next");
    expect(pickDefaultTerm(terms, "2028-01-01", null)).toBe("next");
    expect(pickDefaultTerm([], "2026-10-15", null)).toBe("");
    const sections = [
      { id: "a", academic_year_id: "y1" },
      { id: "b", academic_year_id: "y2" },
    ];
    expect(sectionsForTerm(sections, terms[1]).map((row) => row.id)).toEqual(["b"]);
    expect(sectionsForTerm(sections, undefined)).toEqual([]);
    expect(
      weekendCount([
        entry({ day_of_week: 5 }),
        entry({ id: "x", day_of_week: 6, status: "archived" }),
        entry({ id: "y", day_of_week: 0 }),
      ]),
    ).toBe(1);
  });

  it("keeps a deactivated current reference selectable and counts room usage", () => {
    const rows = [
      { id: "a", status: "active" },
      { id: "b", status: "inactive" },
      { id: "c", status: "archived" },
    ];
    expect(withCurrent(rows, "b").map((row) => row.id)).toEqual(["a", "b"]);
    expect(withCurrent(rows, "").map((row) => row.id)).toEqual(["a"]);
    expect(roomUsage([{ room_id: "r1" }, { room_id: "r1" }, { room_id: null }]).get("r1")).toBe(2);
  });

  it("classifies drag targets as same, ok or conflict", () => {
    const dragged = entry({});
    const other = entry({
      id: "e2",
      class_section_id: "sec2",
      teacher_staff_id: "t2",
      room_id: "r2",
      day_of_week: 1,
      period: 1,
    });
    expect(dragTargetState([dragged, other], dragged, 0, 1)).toBe("same");
    expect(dragTargetState([dragged, other], dragged, 2, 1)).toBe("ok");
    const busyTeacher = entry({
      id: "e3",
      class_section_id: "sec3",
      room_id: "r3",
      day_of_week: 1,
      period: 1,
    });
    expect(dragTargetState([dragged, busyTeacher], dragged, 1, 1)).toBe("conflict");
  });
});

describe("teacher load, duplicates and picker (FE-G4-10)", () => {
  const mine = [
    entry({ id: "a", day_of_week: 0, period: 1, starts_at: "08:00:00" }),
    entry({ id: "b", day_of_week: 0, period: 3, starts_at: "10:00:00" }),
    entry({ id: "c", day_of_week: 0, period: 3, subject_id: "arabic" }),
    entry({ id: "d", day_of_week: 2, period: 2, starts_at: "09:00:00" }),
    entry({ id: "e", day_of_week: 2, period: 4, status: "archived" }),
  ];

  it("keeps duplicate slot entries visible instead of first-match only", () => {
    expect(entriesAt(mine, 0, 3).map((row) => row.id)).toEqual(["b", "c"]);
    expect(duplicateSlots(mine)).toEqual([{ day: 0, period: 3, entries: [mine[1], mine[2]] }]);
  });

  it("computes weekly load, free periods and internal gaps", () => {
    const load = teacherLoad(mine);
    expect(load.total).toBe(4);
    expect(load.perDay).toEqual([3, 0, 1, 0, 0, 0, 0]);
    expect(load.teachingDays).toBe(2);
    // Sun-Thu x 8 displayed periods, 3 distinct occupied school slots.
    expect(load.freePeriods).toBe(37);
    expect(load.gaps).toEqual([{ day: 0, periods: [2] }]);
    expect(load.duplicates).toHaveLength(1);
  });

  it("finds today's next timed lesson, then the next teaching day", () => {
    expect(nextLesson(mine, 0, 9 * 60)?.entry.id).toBe("b");
    expect(nextLesson(mine, 0, 9 * 60)?.dayOffset).toBe(0);
    expect(nextLesson(mine, 0, 11 * 60)?.entry.id).toBe("d");
    expect(nextLesson(mine, 0, 11 * 60)?.dayOffset).toBe(2);
    expect(nextLesson([], 0, 0)).toBeNull();
  });

  it("filters the picker by type and branch but always keeps the selection", () => {
    const staff = [
      { id: "t1", branch_id: "br1", staff_type: "teacher", status: "active" },
      { id: "t2", branch_id: "br2", staff_type: "teacher", status: "active" },
      { id: "e1", branch_id: "br1", staff_type: "employee", status: "active" },
      { id: "o1", branch_id: null, staff_type: "teacher", status: "active" },
      { id: "x1", branch_id: "br1", staff_type: "teacher", status: "inactive" },
    ];
    const rows = teacherPickerRows(staff, mine, {
      type: "teacher",
      branchId: "br1",
      selectedId: "t2",
    });
    // t2 kept as the selection despite the branch filter; o1 is org-wide;
    // e1 filtered by type; inactive x1 has no lessons and is dropped.
    expect(rows.map((row) => row.id)).toEqual(["t1", "t2", "o1"]);
    const withInactiveTeacher = teacherPickerRows(staff, [entry({ teacher_staff_id: "x1" })], {
      type: "teacher",
      branchId: "br1",
      selectedId: "",
    });
    expect(withInactiveTeacher.map((row) => row.id)).toContain("x1");
  });
});

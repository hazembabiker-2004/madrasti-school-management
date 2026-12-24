import { describe, expect, it } from "vitest";

import {
  entryAt,
  gridPeriods,
  isRoomDraftDirty,
  isSlotDraftDirty,
  slotConflicts,
  subjectHue,
  subjectLoads,
  validateRoom,
  validateSlot,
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

  it("assigns stable subject hues", () => {
    expect(subjectHue("math")).toBe(subjectHue("math"));
    expect(subjectHue("math")).toBeGreaterThanOrEqual(0);
    expect(subjectHue("math")).toBeLessThan(360);
  });
});

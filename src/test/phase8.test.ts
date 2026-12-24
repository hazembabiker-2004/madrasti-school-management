import { describe, expect, it } from "vitest";

import {
  isRealIsoDate,
  localTodayIso,
  mergeSheetMarks,
  sessionActions,
  sheetIsDirty,
  validateCorrection,
  sheetErrors,
  sheetTotals,
  sortSummary,
  statusForKey,
  validateMark,
  validateReportRange,
  validateSessionInput,
  type AttendanceRecord,
  type MarkDraft,
  type RosterRow,
} from "@/lib/attendance";
import { errorKey } from "@/lib/errors";

const mark = (status: MarkDraft["status"], minutesLate = ""): MarkDraft => ({
  studentId: Math.random().toString(36),
  status,
  minutesLate,
  note: "",
});

describe("attendance sheet logic", () => {
  it("computes instant totals and rate from marked students only", () => {
    const totals = sheetTotals([
      mark("present"),
      mark("present"),
      mark("late", "10"),
      mark("absent"),
      mark(null),
    ]);
    expect(totals).toMatchObject({
      total: 5,
      present: 2,
      absent: 1,
      late: 1,
      excused: 0,
      unmarked: 1,
      rate: 75,
    });
    expect(sheetTotals([mark(null)]).rate).toBeNull();
  });

  it("requires minutes for late marks within bounds", () => {
    expect(validateMark(mark("late"))).toBe("minutesLate");
    expect(validateMark(mark("late", "0"))).toBe("minutesLate");
    expect(validateMark(mark("late", "601"))).toBe("minutesLate");
    expect(validateMark(mark("late", "15"))).toBeNull();
    expect(validateMark(mark("absent"))).toBeNull();
    expect(sheetErrors([mark("late"), mark("present")]).size).toBe(1);
  });

  it("maps keyboard shortcuts in English and Arabic", () => {
    expect(statusForKey("1")).toBe("present");
    expect(statusForKey("A")).toBe("absent");
    expect(statusForKey("م")).toBe("late");
    expect(statusForKey("ع")).toBe("excused");
    expect(statusForKey("x")).toBeNull();
  });

  it("validates session input: section, future date, period bounds", () => {
    const base = {
      sectionId: "s1",
      date: "2026-12-24",
      type: "daily" as const,
      period: "1",
      today: "2026-12-24",
    };
    expect(validateSessionInput(base)).toEqual({});
    expect(validateSessionInput({ ...base, sectionId: "" })["sectionId"]).toBe("required");
    expect(validateSessionInput({ ...base, date: "2026-12-25" })["date"]).toBe("futureDate");
    expect(validateSessionInput({ ...base, type: "period", period: "13" })["period"]).toBe(
      "periodRange",
    );
    expect(validateSessionInput({ ...base, type: "period", period: "3" })).toEqual({});
  });

  it("validates report ranges", () => {
    expect(validateReportRange("2026-12-01", "2026-12-24")).toBeNull();
    expect(validateReportRange("2026-12-24", "2026-12-01")).toBe("dateOrder");
    expect(validateReportRange("2025-01-01", "2026-12-24")).toBe("rangeTooLong");
    expect(validateReportRange("", "2026-12-24")).toBe("required");
  });

  it("gates actions by session status", () => {
    expect(sessionActions("open")).toMatchObject({
      canSave: true,
      canClose: true,
      canCorrect: false,
    });
    expect(sessionActions("closed")).toMatchObject({
      canSave: false,
      canApprove: true,
      canReopen: true,
      canCorrect: true,
    });
    expect(sessionActions("approved")).toMatchObject({
      canApprove: false,
      canReopen: false,
      canCorrect: true,
    });
  });

  it("sorts summary by absence pressure", () => {
    const rows = sortSummary([
      {
        student_id: "a",
        present_count: 9,
        absent_count: 1,
        late_count: 0,
        excused_count: 0,
        marked_count: 10,
        attendance_rate: 90,
      },
      {
        student_id: "b",
        present_count: 5,
        absent_count: 3,
        late_count: 1,
        excused_count: 2,
        marked_count: 11,
        attendance_rate: 54.5,
      },
    ]);
    expect(rows[0]?.student_id).toBe("b");
  });

  it("maps attendance backend errors to translation keys", () => {
    expect(errorKey(new Error("ATTENDANCE_INCOMPLETE"))).toBe("errors.ATTENDANCE_INCOMPLETE");
    expect(errorKey(new Error("SESSION_APPROVED"))).toBe("errors.SESSION_APPROVED");
    expect(errorKey(new Error("MINUTES_LATE_REQUIRED"))).toBe("errors.MINUTES_LATE_REQUIRED");
  });

  it("keeps unsaved marks across roster refetches and reports dirty state", () => {
    const record = (status: AttendanceRecord["status"]): AttendanceRecord => ({
      id: "r1",
      organization_id: "o1",
      session_id: "s1",
      student_id: "st1",
      enrollment_id: "e1",
      status,
      minutes_late: null,
      note: null,
      marked_by: null,
      marked_at: null,
    });
    const roster: RosterRow[] = [
      { studentId: "st1", record: record(null), enrolled: true },
      { studentId: "st2", record: null, enrolled: false },
    ];
    const local: MarkDraft[] = [
      { studentId: "st1", status: "absent", minutesLate: "", note: "sick" },
    ];
    const merged = mergeSheetMarks(local, roster);
    expect(merged[0]).toEqual(local[0]);
    expect(merged[1]?.status).toBeNull();
    expect(sheetIsDirty(merged, roster)).toBe(true);
    const saved: RosterRow[] = [
      { studentId: "st1", record: { ...record("absent"), note: "sick" }, enrolled: true },
      roster[1] as RosterRow,
    ];
    expect(sheetIsDirty(merged, saved)).toBe(false);
  });

  it("uses the local calendar date and rejects impossible dates", () => {
    expect(localTodayIso(new Date(2026, 11, 24, 0, 30))).toBe("2026-12-24");
    expect(isRealIsoDate("2026-02-31")).toBe(false);
    expect(isRealIsoDate("2026-12-24")).toBe(true);
    expect(
      validateSessionInput({
        sectionId: "s1",
        date: "2026-02-31",
        type: "daily",
        period: "1",
        today: "2026-12-24",
      })["date"],
    ).toBe("required");
  });

  it("validates corrections: integer minutes, reason and note bounds", () => {
    const base = { status: "late" as const, reason: "documented", minutesLate: "15", note: "" };
    expect(validateCorrection(base)).toEqual({ reason: false, minutes: false, note: false });
    expect(validateCorrection({ ...base, minutesLate: "15.5" }).minutes).toBe(true);
    expect(validateCorrection({ ...base, reason: "x".repeat(501) }).reason).toBe(true);
    expect(validateCorrection({ ...base, note: "x".repeat(501) }).note).toBe(true);
    expect(errorKey(new Error("APPROVER_MUST_DIFFER"))).toBe("errors.APPROVER_MUST_DIFFER");
    expect(errorKey(new Error("REOPEN_REASON_REQUIRED"))).toBe("errors.REOPEN_REASON_REQUIRED");
  });
});

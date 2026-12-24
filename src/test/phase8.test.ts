import { describe, expect, it } from "vitest";

import {
  dirtyStudentIds,
  isRealIsoDate,
  localTodayIso,
  mergeRosterMarks,
  needsSaveBeforeClose,
  sessionActions,
  sheetErrors,
  sheetTotals,
  sortSummary,
  statusForKey,
  validateCorrection,
  validateMark,
  validateReportRange,
  validateSessionInput,
  type AttendanceRecord,
  type MarkDraft,
  type RosterEntry,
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
    expect(
      validateSessionInput({
        ...base,
        type: "period",
        period: "3",
        subjectId: "sub1",
        teacherId: "t1",
      }),
    ).toEqual({});
    const periodNoSubject = validateSessionInput({ ...base, type: "period", period: "3" });
    expect(periodNoSubject["subjectId"]).toBe("required");
    expect(periodNoSubject["teacherId"]).toBe("required");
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
});

describe("PR42 remnants: dates and correction bounds", () => {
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
    expect(errorKey(new Error("ACADEMIC_YEAR_INACTIVE"))).toBe("errors.ACADEMIC_YEAR_INACTIVE");
  });
});

describe("unsaved-mark protection", () => {
  const record = (studentId: string, status: AttendanceRecord["status"]): AttendanceRecord => ({
    id: `rec-${studentId}`,
    organization_id: "org",
    session_id: "sess",
    student_id: studentId,
    enrollment_id: null,
    status,
    minutes_late: null,
    note: null,
    marked_by: null,
    marked_at: null,
  });
  const entry = (
    studentId: string,
    status: AttendanceRecord["status"],
    enrolled = true,
  ): RosterEntry => ({
    studentId,
    record: record(studentId, status),
    enrolled,
  });
  const draft = (studentId: string, status: MarkDraft["status"]): MarkDraft => ({
    studentId,
    status,
    minutesLate: "",
    note: "",
  });

  it("detects dirty rows against saved records", () => {
    const roster = [entry("a", "present"), entry("b", null)];
    expect(dirtyStudentIds([draft("a", "present"), draft("b", null)], roster).size).toBe(0);
    expect([...dirtyStudentIds([draft("a", "absent"), draft("b", null)], roster)]).toEqual(["a"]);
    expect(needsSaveBeforeClose([draft("a", "absent"), draft("b", "present")], roster)).toBe(true);
    expect(needsSaveBeforeClose([draft("a", "present"), draft("b", null)], roster)).toBe(false);
  });

  it("refetch merge keeps dirty edits, follows server for clean rows, adds new students", () => {
    const prev = [draft("a", "absent"), draft("b", "present")];
    const roster = [entry("a", "present"), entry("b", "excused"), entry("c", null)];
    const merged = mergeRosterMarks(prev, roster, new Set(["a"]));
    expect(merged.map((m) => [m.studentId, m.status])).toEqual([
      ["a", "absent"],
      ["b", "excused"],
      ["c", null],
    ]);
  });

  it("withdrawn snapshot student stays on the sheet and savable", () => {
    const roster = [entry("a", null, false), entry("b", "present")];
    const merged = mergeRosterMarks([draft("a", "absent")], roster, new Set(["a"]));
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ studentId: "a", status: "absent" });
    expect(roster[0]?.enrolled).toBe(false);
  });
});

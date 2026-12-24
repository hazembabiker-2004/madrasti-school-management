import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import {
  assessmentActions,
  canCreateAssessment,
  canRecordAssessment,
  dirtyScoreStudentIds,
  draftErrors,
  entryTotals,
  gradeBand,
  isValidReason,
  mergeScoreDrafts,
  needsSaveBeforeClose,
  studentResults,
  validateAssessmentInput,
  validateDraft,
  type GradeResultRow,
  type GradeScore,
  type ScoreDraft,
  type ScoreRosterEntry,
} from "@/lib/grades";

const draft = (status: ScoreDraft["status"], score = ""): ScoreDraft => ({
  studentId: Math.random().toString(36),
  status,
  score,
  note: "",
});

describe("grades entry logic", () => {
  it("computes instant totals, average percent and passing count", () => {
    const totals = entryTotals(
      [
        draft("scored", "18"),
        draft("scored", "10"),
        draft("absent"),
        draft("excused"),
        draft(null),
      ],
      20,
    );
    expect(totals).toMatchObject({
      total: 5,
      scored: 2,
      absent: 1,
      excused: 1,
      unmarked: 1,
      averagePercent: 70,
      highest: 18,
      lowest: 10,
      passing: 2,
    });
    expect(entryTotals([draft(null)], 20).averagePercent).toBeNull();
  });

  it("validates scores against the assessment maximum inline", () => {
    expect(validateDraft(draft("scored", "21"), 20)).toBe("scoreAboveMax");
    expect(validateDraft(draft("scored", ""), 20)).toBe("scoreRequired");
    expect(validateDraft(draft("scored", "-1"), 20)).toBe("scoreInvalid");
    expect(validateDraft(draft("scored", "20"), 20)).toBeNull();
    expect(validateDraft(draft("absent"), 20)).toBeNull();
    expect(draftErrors([draft("scored", "99"), draft("scored", "5")], 20).size).toBe(1);
  });

  it("validates assessment creation input bounds", () => {
    const base = {
      sectionId: "s1",
      subjectId: "sub1",
      termId: "t1",
      title: "اختبار رياضيات",
      maxScore: "20",
      weight: "40",
      date: "2026-12-24",
    };
    expect(validateAssessmentInput(base)).toEqual({});
    expect(validateAssessmentInput({ ...base, subjectId: "" })["subjectId"]).toBe("required");
    expect(validateAssessmentInput({ ...base, maxScore: "0" })["maxScore"]).toBe("maxScore");
    expect(validateAssessmentInput({ ...base, weight: "101" })["weight"]).toBe("weight");
    expect(validateAssessmentInput({ ...base, title: "x" })["title"]).toBe("title");
  });

  it("gates actions by assessment lifecycle status", () => {
    expect(assessmentActions("open")).toMatchObject({
      canSave: true,
      canClose: true,
      canCorrect: false,
    });
    expect(assessmentActions("closed")).toMatchObject({
      canSave: false,
      canApprove: true,
      canReopen: true,
      canCorrect: true,
    });
    expect(assessmentActions("approved")).toMatchObject({ canPublish: true, canReopen: false });
    expect(assessmentActions("published")).toMatchObject({
      canPublish: false,
      canCorrect: true,
      canArchive: false,
    });
    expect(assessmentActions("open").canArchive).toBe(true);
    expect(assessmentActions("closed").canArchive).toBe(true);
    expect(assessmentActions("archived")).toMatchObject({
      canSave: false,
      canCorrect: false,
      canArchive: false,
    });
  });

  it("maps percents to تقدير bands", () => {
    expect(gradeBand(95)).toBe("excellent");
    expect(gradeBand(85)).toBe("veryGood");
    expect(gradeBand(75)).toBe("good");
    expect(gradeBand(65)).toBe("acceptable");
    expect(gradeBand(55)).toBe("weak");
    expect(gradeBand(49.9)).toBe("fail");
    expect(gradeBand(null)).toBeNull();
  });

  it("rolls subject percents into averages with competition ranking", () => {
    const row = (student: string, subject: string, percent: number | null): GradeResultRow => ({
      student_id: student,
      subject_id: subject,
      percent,
      scored_count: 1,
      absent_count: 0,
      excused_count: 0,
      total_weight: 40,
    });
    const results = studentResults([
      row("a", "math", 90),
      row("a", "arabic", 80),
      row("b", "math", 85),
      row("b", "arabic", 85),
      row("c", "math", 60),
      row("d", "math", null),
    ]);
    expect(results.map((r) => [r.studentId, r.average, r.rank])).toEqual([
      ["a", 85, 1],
      ["b", 85, 1],
      ["c", 60, 3],
      ["d", null, null],
    ]);
    expect(results[0]?.band).toBe("veryGood");
  });

  it("maps grades backend errors to translation keys", () => {
    expect(errorKey(new Error("SCORE_ABOVE_MAX"))).toBe("errors.SCORE_ABOVE_MAX");
    expect(errorKey(new Error("GRADES_INCOMPLETE"))).toBe("errors.GRADES_INCOMPLETE");
    expect(errorKey(new Error("ASSESSMENT_NOT_APPROVED"))).toBe("errors.ASSESSMENT_NOT_APPROVED");
    for (const code of [
      "ASSESSMENT_DUPLICATE",
      "APPROVER_MUST_DIFFER",
      "PUBLISHER_MUST_DIFFER",
      "CORRECTOR_MUST_DIFFER",
      "REOPEN_REASON_REQUIRED",
      "ARCHIVE_REASON_REQUIRED",
      "TERM_CLOSED",
      "ACADEMIC_YEAR_INACTIVE",
    ]) {
      expect(errorKey(new Error(code))).toBe(`errors.${code}`);
    }
  });

  it("validates reopen/archive reasons and over-precise scores", () => {
    expect(isValidReason("  سبب موثق  ")).toBe(true);
    expect(isValidReason("ab")).toBe(false);
    expect(isValidReason("")).toBe(false);
    expect(isValidReason("x".repeat(501))).toBe(false);
    expect(validateDraft(draft("scored", "9.999"), 20)).toBe("scoreInvalid");
    expect(validateDraft(draft("scored", "9.99"), 20)).toBeNull();
  });

  it("tracks dirty scores, merges refetches and gates close on save", () => {
    const record = (studentId: string, score: number | null): GradeScore => ({
      id: `score-${studentId}`,
      organization_id: "org",
      assessment_id: "assessment",
      student_id: studentId,
      enrollment_id: null,
      status: score === null ? null : "scored",
      score,
      note: null,
      marked_by: null,
      marked_at: null,
    });
    const roster: ScoreRosterEntry[] = [
      { studentId: "a", record: record("a", 16), enrolled: true },
      { studentId: "b", record: record("b", null), enrolled: false },
    ];
    const clean: ScoreDraft[] = [
      { studentId: "a", status: "scored", score: "16", note: "" },
      { studentId: "b", status: null, score: "", note: "" },
    ];
    expect(dirtyScoreStudentIds(clean, roster).size).toBe(0);
    expect(needsSaveBeforeClose(clean, roster)).toBe(false);

    const edited: ScoreDraft[] = [
      { studentId: "a", status: "scored", score: "18", note: "" },
      { studentId: "b", status: "absent", score: "", note: "" },
    ];
    expect([...dirtyScoreStudentIds(edited, roster)].sort()).toEqual(["a", "b"]);
    expect(needsSaveBeforeClose(edited, roster)).toBe(true);

    // A refetch (server now shows a=10, plus a newly enrolled c) must not
    // stomp the dirty a row, while clean rows follow the server.
    const refreshed: ScoreRosterEntry[] = [
      { studentId: "a", record: record("a", 10), enrolled: true },
      { studentId: "b", record: record("b", null), enrolled: false },
      { studentId: "c", record: record("c", null), enrolled: true },
    ];
    const merged = mergeScoreDrafts(edited, refreshed, new Set(["a"]));
    expect(merged).toEqual([
      { studentId: "a", status: "scored", score: "18", note: "" },
      { studentId: "b", status: null, score: "", note: "" },
      { studentId: "c", status: null, score: "", note: "" },
    ]);
  });
});

describe("canRecord branch/teacher contract (FE-G4-04)", () => {
  it("rejects a record holder from another branch who is not the teacher", () => {
    expect(
      canRecordAssessment({
        branchPerm: false,
        anyPermNotDenied: true,
        isAssessmentTeacher: false,
      }),
    ).toBe(false);
  });
  it("allows the branch record holder and the assessment teacher", () => {
    expect(
      canRecordAssessment({
        branchPerm: true,
        anyPermNotDenied: false,
        isAssessmentTeacher: false,
      }),
    ).toBe(true);
    expect(
      canRecordAssessment({ branchPerm: false, anyPermNotDenied: true, isAssessmentTeacher: true }),
    ).toBe(true);
  });
  it("a branch deny stops the teacher path", () => {
    expect(
      canRecordAssessment({
        branchPerm: false,
        anyPermNotDenied: false,
        isAssessmentTeacher: true,
      }),
    ).toBe(false);
  });
  it("creation needs the branch perm or self as staff of that branch", () => {
    expect(
      canCreateAssessment({ branchPerm: false, anyPermNotDenied: true, selfStaffInBranch: false }),
    ).toBe(false);
    expect(
      canCreateAssessment({ branchPerm: false, anyPermNotDenied: true, selfStaffInBranch: true }),
    ).toBe(true);
    expect(
      canCreateAssessment({ branchPerm: true, anyPermNotDenied: false, selfStaffInBranch: false }),
    ).toBe(true);
  });
});

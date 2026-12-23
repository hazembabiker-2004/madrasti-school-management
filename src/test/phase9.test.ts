import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import {
  assessmentActions,
  draftErrors,
  entryTotals,
  gradeBand,
  studentResults,
  validateAssessmentInput,
  validateDraft,
  type GradeResultRow,
  type ScoreDraft,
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
  });
});

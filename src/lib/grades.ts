/** Phase 09 grades: row shapes and pure entry/results logic. */

export const ASSESSMENT_KINDS = ["quiz", "test", "exam", "assignment", "project", "other"] as const;
export type AssessmentKind = (typeof ASSESSMENT_KINDS)[number];
export type AssessmentStatus = "open" | "closed" | "approved" | "published" | "archived";
export const SCORE_STATUSES = ["scored", "absent", "excused"] as const;
export type ScoreStatus = (typeof SCORE_STATUSES)[number];

export type GradeAssessment = {
  id: string;
  organization_id: string;
  branch_id: string;
  class_section_id: string;
  subject_id: string;
  academic_year_id: string;
  academic_term_id: string;
  teacher_staff_id: string | null;
  title: string;
  kind: AssessmentKind;
  max_score: number;
  weight: number;
  assessment_date: string;
  status: AssessmentStatus;
  created_at: string;
};

export type GradeScore = {
  id: string;
  organization_id: string;
  assessment_id: string;
  student_id: string;
  enrollment_id: string | null;
  status: ScoreStatus | null;
  score: number | null;
  note: string | null;
  marked_by: string | null;
  marked_at: string | null;
};

/** One editable entry row; status null means not marked yet. */
export type ScoreDraft = {
  studentId: string;
  status: ScoreStatus | null;
  score: string;
  note: string;
};

export type GradeResultRow = {
  student_id: string;
  subject_id: string;
  percent: number | null;
  scored_count: number;
  absent_count: number;
  excused_count: number;
  total_weight: number;
};

export type EntryTotals = {
  total: number;
  scored: number;
  absent: number;
  excused: number;
  unmarked: number;
  /** Mean percent over scored rows, 0-100. */
  averagePercent: number | null;
  highest: number | null;
  lowest: number | null;
  /** Scored rows at or above the pass mark (50%). */
  passing: number;
};

export const PASS_PERCENT = 50;

export function entryTotals(drafts: readonly ScoreDraft[], maxScore: number): EntryTotals {
  const totals: EntryTotals = {
    total: drafts.length,
    scored: 0,
    absent: 0,
    excused: 0,
    unmarked: 0,
    averagePercent: null,
    highest: null,
    lowest: null,
    passing: 0,
  };
  let percentSum = 0;
  for (const draft of drafts) {
    if (draft.status === null) totals.unmarked += 1;
    else totals[draft.status] += 1;
    if (draft.status === "scored") {
      const value = Number(draft.score);
      if (Number.isFinite(value) && maxScore > 0) {
        const percent = (value / maxScore) * 100;
        percentSum += percent;
        totals.highest = totals.highest === null ? value : Math.max(totals.highest, value);
        totals.lowest = totals.lowest === null ? value : Math.min(totals.lowest, value);
        if (percent >= PASS_PERCENT) totals.passing += 1;
      }
    }
  }
  totals.averagePercent =
    totals.scored === 0 ? null : Math.round((percentSum / totals.scored) * 10) / 10;
  return totals;
}

/** Inline validation key for one draft row, or null when the row is sound. */
export function validateDraft(draft: ScoreDraft, maxScore: number): string | null {
  if (draft.status === "scored") {
    if (!draft.score.trim()) return "scoreRequired";
    const value = Number(draft.score);
    if (!Number.isFinite(value) || value < 0 || Math.round(value * 100) !== value * 100)
      return "scoreInvalid";
    if (value > maxScore) return "scoreAboveMax";
  }
  if (draft.note.length > 500) return "noteTooLong";
  return null;
}

export function draftErrors(drafts: readonly ScoreDraft[], maxScore: number): Map<string, string> {
  const errors = new Map<string, string>();
  for (const draft of drafts) {
    const error = validateDraft(draft, maxScore);
    if (error) errors.set(draft.studentId, error);
  }
  return errors;
}

export function validateAssessmentInput(input: {
  sectionId: string;
  subjectId: string;
  termId: string;
  title: string;
  maxScore: string;
  weight: string;
  date: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.sectionId) errors["sectionId"] = "required";
  if (!input.subjectId) errors["subjectId"] = "required";
  if (!input.termId) errors["termId"] = "required";
  if (input.title.trim().length < 2 || input.title.trim().length > 120) errors["title"] = "title";
  const max = Number(input.maxScore);
  if (
    !input.maxScore.trim() ||
    !Number.isFinite(max) ||
    max <= 0 ||
    max > 1000 ||
    Math.round(max * 100) !== max * 100
  )
    errors["maxScore"] = "maxScore";
  const weight = Number(input.weight);
  if (
    !input.weight.trim() ||
    !Number.isFinite(weight) ||
    weight <= 0 ||
    weight > 100 ||
    Math.round(weight * 100) !== weight * 100
  )
    errors["weight"] = "weight";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) errors["date"] = "required";
  return errors;
}

/** Actions the entry sheet may offer for an assessment status. */
export function assessmentActions(status: AssessmentStatus): {
  canSave: boolean;
  canClose: boolean;
  canApprove: boolean;
  canPublish: boolean;
  canReopen: boolean;
  canCorrect: boolean;
  canArchive: boolean;
} {
  return {
    canSave: status === "open",
    canClose: status === "open",
    canApprove: status === "closed",
    canPublish: status === "approved",
    canReopen: status === "closed",
    canCorrect: status === "closed" || status === "approved" || status === "published",
    canArchive: status === "open" || status === "closed",
  };
}

/** Reopen/archive reasons are mandatory audit text (3-500 chars). */
export function isValidReason(reason: string): boolean {
  const trimmed = reason.trim();
  return trimmed.length >= 3 && trimmed.length <= 500;
}

export type GradeBand = "excellent" | "veryGood" | "good" | "acceptable" | "weak" | "fail";

/** Arabic-school تقدير bands over a 0-100 percent. */
export function gradeBand(percent: number | null): GradeBand | null {
  if (percent === null || !Number.isFinite(percent)) return null;
  if (percent >= 90) return "excellent";
  if (percent >= 80) return "veryGood";
  if (percent >= 70) return "good";
  if (percent >= 60) return "acceptable";
  if (percent >= PASS_PERCENT) return "weak";
  return "fail";
}

export function bandVariant(
  band: GradeBand | null,
): "default" | "secondary" | "destructive" | "outline" {
  switch (band) {
    case "excellent":
    case "veryGood":
      return "default";
    case "good":
    case "acceptable":
      return "secondary";
    case "fail":
      return "destructive";
    default:
      return "outline";
  }
}

export type StudentResult = {
  studentId: string;
  subjects: GradeResultRow[];
  /** Mean of subject percents that have a value. */
  average: number | null;
  band: GradeBand | null;
  /** Competition rank (1,2,2,4) over average; null when no average. */
  rank: number | null;
};

/** Roll published per-subject rows into ranked student results. */
export function studentResults(rows: readonly GradeResultRow[]): StudentResult[] {
  const byStudent = new Map<string, GradeResultRow[]>();
  for (const row of rows) {
    const list = byStudent.get(row.student_id) ?? [];
    list.push(row);
    byStudent.set(row.student_id, list);
  }
  const results: StudentResult[] = [...byStudent.entries()].map(([studentId, subjects]) => {
    const percents = subjects
      .map((s) => s.percent)
      .filter((p): p is number => p !== null && Number.isFinite(Number(p)))
      .map(Number);
    const average =
      percents.length === 0
        ? null
        : Math.round((percents.reduce((a, b) => a + b, 0) / percents.length) * 100) / 100;
    return { studentId, subjects, average, band: gradeBand(average), rank: null };
  });
  const ranked = results
    .filter((r) => r.average !== null)
    .sort((a, b) => (b.average ?? 0) - (a.average ?? 0));
  ranked.forEach((result, index) => {
    const previous = ranked[index - 1];
    result.rank = previous && previous.average === result.average ? previous.rank : index + 1;
  });
  return results.sort(
    (a, b) => (b.average ?? -1) - (a.average ?? -1) || a.studentId.localeCompare(b.studentId),
  );
}

export function assessmentStatusVariant(
  status: AssessmentStatus,
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "published":
      return "default";
    case "approved":
      return "secondary";
    case "closed":
      return "outline";
    default:
      return "outline";
  }
}

/** One entry-roster row: a currently-enrolled student, or a snapshot
 *  student whose enrollment changed after the assessment was created
 *  (enrolled=false; the save RPC still accepts their mark). */
export type ScoreRosterEntry = {
  studentId: string;
  record: GradeScore | null;
  enrolled: boolean;
};

export function draftFromScoreRoster(entry: ScoreRosterEntry): ScoreDraft {
  return {
    studentId: entry.studentId,
    status: entry.record?.status ?? null,
    score:
      entry.record?.score === null || entry.record?.score === undefined
        ? ""
        : String(entry.record.score),
    note: entry.record?.note ?? "",
  };
}

function sameScoreDraft(a: ScoreDraft, b: ScoreDraft): boolean {
  return a.status === b.status && a.score === b.score && a.note === b.note;
}

/** Students whose local draft differs from the saved record. */
export function dirtyScoreStudentIds(
  drafts: readonly ScoreDraft[],
  roster: readonly ScoreRosterEntry[],
): Set<string> {
  const saved = new Map(roster.map((entry) => [entry.studentId, draftFromScoreRoster(entry)]));
  const dirty = new Set<string>();
  for (const draft of drafts) {
    const baseline = saved.get(draft.studentId);
    if (!baseline || !sameScoreDraft(draft, baseline)) dirty.add(draft.studentId);
  }
  return dirty;
}

/**
 * Merge a refreshed roster into local drafts without stomping unsaved
 * edits: dirty rows keep their local draft, clean rows follow the
 * server, and newly enrolled students appear. Snapshot students who
 * withdrew stay in the roster (the RPC accepts their mark), so their
 * row remains editable and savable.
 */
export function mergeScoreDrafts(
  prev: readonly ScoreDraft[],
  roster: readonly ScoreRosterEntry[],
  dirtyIds: ReadonlySet<string>,
): ScoreDraft[] {
  const prevById = new Map(prev.map((draft) => [draft.studentId, draft]));
  return roster.map((entry) => {
    const local = prevById.get(entry.studentId);
    return local && dirtyIds.has(entry.studentId) ? local : draftFromScoreRoster(entry);
  });
}

/** Closing entry must persist local scores first when any are unsaved. */
export function needsSaveBeforeClose(
  drafts: readonly ScoreDraft[],
  roster: readonly ScoreRosterEntry[],
): boolean {
  return dirtyScoreStudentIds(drafts, roster).size > 0;
}

/**
 * Client mirror of the server can_grades(_perm='grades.record') contract:
 * record permission in the assessment's own branch, or the assessment's
 * teacher holding record somewhere and not denied in that branch. A
 * record grant in another branch alone never enables editing (FE-G4-04).
 */
export function canRecordAssessment(input: {
  branchPerm: boolean;
  anyPermNotDenied: boolean;
  isAssessmentTeacher: boolean;
}): boolean {
  return input.branchPerm || (input.anyPermNotDenied && input.isAssessmentTeacher);
}

/**
 * Client mirror of create_grade_assessment: branch record permission, or
 * a staff member of that exact branch naming themselves as teacher while
 * holding record somewhere and not denied in the branch.
 */
export function canCreateAssessment(input: {
  branchPerm: boolean;
  anyPermNotDenied: boolean;
  selfStaffInBranch: boolean;
}): boolean {
  return input.branchPerm || (input.anyPermNotDenied && input.selfStaffInBranch);
}

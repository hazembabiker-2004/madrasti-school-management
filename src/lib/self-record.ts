// «لي» / «أبنائي» derivations (UI/UX wave 2026-12-27).
//
// Pure summaries over rows the caller already loaded through the
// existing APIs. Honesty boundary, verified against the migrations:
// there is no self-scoped RLS path or RPC for a student/guardian
// account today -- students/guardians/attendance/grades/fees/
// timetable reads all require staff view permissions, and absence /
// invoice / results notifications are addressed to permission
// holders, not to guardians. So this surface shows real rows when
// the member's permissions let the existing APIs return their own
// (or their children's) records, and an explicit not-linked /
// not-enabled state otherwise. It never invents a record, never
// shows another student's row, and a future self-scoped RPC can
// feed the same summaries unchanged.

export type SelfIdentity = {
  personId: string | null;
  /** Own student record id, when readable and present. */
  studentId: string | null;
  /** Own guardian record id, when readable and present. */
  guardianId: string | null;
  /** Own staff record id, when readable and present. */
  staffId: string | null;
  /** Student ids this member is linked to as guardian. */
  childStudentIds: string[];
};

export type SelfKind = "student" | "guardian" | "staff" | "unlinked";

export function selfKind(identity: SelfIdentity | null | undefined): SelfKind {
  if (!identity) return "unlinked";
  if (identity.studentId) return "student";
  if (identity.guardianId || identity.childStudentIds.length > 0) return "guardian";
  if (identity.staffId) return "staff";
  return "unlinked";
}

/** Student ids whose day this member may be shown: self, or children. */
export function selfStudentIds(identity: SelfIdentity | null | undefined): string[] {
  if (!identity) return [];
  const ids = identity.studentId ? [identity.studentId] : [...identity.childStudentIds];
  return [...new Set(ids)];
}

export type AttendanceMark = { status: string | null };

export type AttendanceSummary = {
  present: number;
  absent: number;
  late: number;
  excused: number;
  total: number;
};

export function summarizeAttendance(marks: readonly AttendanceMark[]): AttendanceSummary {
  const summary: AttendanceSummary = { present: 0, absent: 0, late: 0, excused: 0, total: 0 };
  for (const mark of marks) {
    if (mark.status === "present") summary.present += 1;
    else if (mark.status === "absent") summary.absent += 1;
    else if (mark.status === "late") summary.late += 1;
    else if (mark.status === "excused") summary.excused += 1;
    else continue;
    summary.total += 1;
  }
  return summary;
}

export type PublishedScore = {
  assessmentId: string;
  title: string;
  score: number;
  maxScore: number;
  date: string;
};

/**
 * Latest published results only: a score counts when its assessment
 * is published and the score itself is a real number. Draft, closed
 * or approved-but-unpublished assessments never leak into «لي».
 */
export function latestPublishedResults(
  scores: readonly { assessment_id: string; score: number | null; status: string }[],
  assessments: readonly {
    id: string;
    title: string;
    max_score: number;
    assessment_date: string;
    status: string;
  }[],
  limit = 5,
): PublishedScore[] {
  const byId = new Map(assessments.map((a) => [a.id, a]));
  const rows: PublishedScore[] = [];
  for (const score of scores) {
    const assessment = byId.get(score.assessment_id);
    if (!assessment || assessment.status !== "published") continue;
    if (score.score === null || !Number.isFinite(score.score)) continue;
    rows.push({
      assessmentId: assessment.id,
      title: assessment.title,
      score: score.score,
      maxScore: Number(assessment.max_score),
      date: assessment.assessment_date,
    });
  }
  return rows
    .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
    .slice(0, Math.max(0, limit));
}

export type FeesSummary = {
  invoiceCount: number;
  outstanding: number;
  currency: string | null;
  nextDueDate: string | null;
};

/** Outstanding balance over live invoices; drafts/cancelled excluded. */
export function summarizeFees(
  invoices: readonly {
    status: string;
    balance: number;
    currency_code: string;
    due_date: string | null;
  }[],
): FeesSummary {
  const live = invoices.filter((i) => i.status !== "draft" && i.status !== "cancelled");
  const outstanding = live.reduce(
    (sum, i) => sum + (Number.isFinite(Number(i.balance)) ? Number(i.balance) : 0),
    0,
  );
  const dueDates = live
    .filter((i) => Number(i.balance) > 0 && i.due_date)
    .map((i) => i.due_date as string)
    .sort();
  return {
    invoiceCount: live.length,
    outstanding,
    currency: live[0]?.currency_code ?? null,
    nextDueDate: dueDates[0] ?? null,
  };
}

export type TodayLesson = {
  id: string;
  period: number;
  subjectId: string;
  startsAt: string | null;
  endsAt: string | null;
};

/** Active lessons for one weekday (0 = Sunday, matching day_of_week). */
export function todayLessons(
  entries: readonly {
    id: string;
    day_of_week: number;
    period: number;
    subject_id: string;
    starts_at: string | null;
    ends_at: string | null;
    status: string;
  }[],
  weekday: number,
): TodayLesson[] {
  return entries
    .filter((e) => e.status === "active" && e.day_of_week === weekday)
    .sort((a, b) => a.period - b.period)
    .map((e) => ({
      id: e.id,
      period: e.period,
      subjectId: e.subject_id,
      startsAt: e.starts_at,
      endsAt: e.ends_at,
    }));
}

export type TodayAttendance = {
  date: string;
  status: "present" | "absent" | "late" | "excused" | null;
};

/**
 * Today's mark for one student from today's sessions: the daily
 * session wins over a period session, and an unmarked roster row
 * (status null) is "not recorded yet", never a guessed presence.
 */
export function todayAttendanceStatus(
  marks: readonly { session_id: string; status: string | null }[],
  sessions: readonly { id: string; session_date: string; session_type: string }[],
  today: string,
): TodayAttendance {
  const todays = sessions.filter((s) => s.session_date === today);
  const daily = todays.find((s) => s.session_type === "daily");
  const ordered = daily ? [daily, ...todays.filter((s) => s.id !== daily.id)] : todays;
  for (const session of ordered) {
    const mark = marks.find((m) => m.session_id === session.id);
    if (
      mark &&
      (mark.status === "present" ||
        mark.status === "absent" ||
        mark.status === "late" ||
        mark.status === "excused")
    )
      return { date: today, status: mark.status };
  }
  return { date: today, status: null };
}

/** Local ISO date (the school day the family sees), not UTC. */
export function localIsoDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

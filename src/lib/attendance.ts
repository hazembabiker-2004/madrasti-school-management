/** Phase 08 attendance: row shapes and pure sheet/report logic. */

export const ATTENDANCE_STATUSES = ["present", "absent", "late", "excused"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export type SessionType = "daily" | "period";
export type SessionStatus = "open" | "closed" | "approved";

export type AttendanceSession = {
  id: string;
  organization_id: string;
  branch_id: string;
  class_section_id: string;
  academic_year_id: string;
  academic_term_id: string | null;
  session_date: string;
  session_type: SessionType;
  period_number: number | null;
  subject_id: string | null;
  teacher_staff_id: string | null;
  status: SessionStatus;
  opened_by: string | null;
  closed_by: string | null;
  closed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
};

export type AttendanceRecord = {
  id: string;
  organization_id: string;
  session_id: string;
  student_id: string;
  enrollment_id: string | null;
  status: AttendanceStatus | null;
  minutes_late: number | null;
  note: string | null;
  marked_by: string | null;
  marked_at: string | null;
};

/** One editable sheet row; status null means not marked yet. */
export type MarkDraft = {
  studentId: string;
  status: AttendanceStatus | null;
  minutesLate: string;
  note: string;
};

export type AttendanceSummaryRow = {
  student_id: string;
  present_count: number;
  absent_count: number;
  late_count: number;
  excused_count: number;
  marked_count: number;
  attendance_rate: number | null;
};

export type SheetTotals = {
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  unmarked: number;
  /** Share of marked students who attended (present + late), 0-100. */
  rate: number | null;
};

export function sheetTotals(marks: readonly MarkDraft[]): SheetTotals {
  const totals: SheetTotals = {
    total: marks.length,
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
    unmarked: 0,
    rate: null,
  };
  for (const mark of marks) {
    if (mark.status === null) totals.unmarked += 1;
    else totals[mark.status] += 1;
  }
  const marked = totals.total - totals.unmarked;
  totals.rate =
    marked === 0 ? null : Math.round(((totals.present + totals.late) / marked) * 1000) / 10;
  return totals;
}

/** Inline validation key for one draft row, or null when the row is sound. */
export function validateMark(mark: MarkDraft): string | null {
  if (mark.status === "late") {
    const minutes = Number(mark.minutesLate);
    if (!mark.minutesLate.trim() || !Number.isInteger(minutes) || minutes < 1 || minutes > 600)
      return "minutesLate";
  }
  if (mark.note.length > 500) return "noteTooLong";
  return null;
}

export function sheetErrors(marks: readonly MarkDraft[]): Map<string, string> {
  const errors = new Map<string, string>();
  for (const mark of marks) {
    const error = validateMark(mark);
    if (error) errors.set(mark.studentId, error);
  }
  return errors;
}

/** Keyboard-first marking: 1-4, p/a/l/e and Arabic ح/غ/م/ع. */
export function statusForKey(key: string): AttendanceStatus | null {
  switch (key.toLowerCase()) {
    case "1":
    case "p":
    case "ح":
      return "present";
    case "2":
    case "a":
    case "غ":
      return "absent";
    case "3":
    case "l":
    case "م":
      return "late";
    case "4":
    case "e":
    case "ع":
      return "excused";
    default:
      return null;
  }
}

export function validateSessionInput(input: {
  sectionId: string;
  date: string;
  type: SessionType;
  period: string;
  today: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.sectionId) errors["sectionId"] = "required";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) errors["date"] = "required";
  else if (input.date > input.today) errors["date"] = "futureDate";
  if (input.type === "period") {
    const period = Number(input.period);
    if (!Number.isInteger(period) || period < 1 || period > 12) errors["period"] = "periodRange";
  }
  return errors;
}

export function validateReportRange(from: string, to: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return "required";
  if (to < from) return "dateOrder";
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days > 366) return "rangeTooLong";
  return null;
}

/** Actions the sheet may offer for a session status. */
export function sessionActions(status: SessionStatus): {
  canSave: boolean;
  canClose: boolean;
  canApprove: boolean;
  canReopen: boolean;
  canCorrect: boolean;
} {
  return {
    canSave: status === "open",
    canClose: status === "open",
    canApprove: status === "closed",
    canReopen: status === "closed",
    canCorrect: status !== "open",
  };
}

export function attendanceStatusVariant(
  status: AttendanceStatus | SessionStatus | null,
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "present":
    case "approved":
      return "default";
    case "absent":
      return "destructive";
    case "late":
    case "closed":
      return "secondary";
    default:
      return "outline";
  }
}

/** Sort summary rows by absence pressure: most absent+excused first. */
export function sortSummary(rows: readonly AttendanceSummaryRow[]): AttendanceSummaryRow[] {
  return [...rows].sort(
    (a, b) =>
      b.absent_count + b.excused_count - (a.absent_count + a.excused_count) ||
      b.late_count - a.late_count,
  );
}

/** One roster row: a currently-enrolled student, or a snapshot student
 *  whose enrollment changed after the session opened (enrolled=false). */
export type RosterEntry = {
  studentId: string;
  record: AttendanceRecord | null;
  enrolled: boolean;
};

export function draftFromRoster(entry: RosterEntry): MarkDraft {
  return {
    studentId: entry.studentId,
    status: entry.record?.status ?? null,
    minutesLate: entry.record?.minutes_late ? String(entry.record.minutes_late) : "",
    note: entry.record?.note ?? "",
  };
}

function sameDraft(a: MarkDraft, b: MarkDraft): boolean {
  return a.status === b.status && a.minutesLate === b.minutesLate && a.note === b.note;
}

/** Students whose local draft differs from the saved record. */
export function dirtyStudentIds(
  marks: readonly MarkDraft[],
  roster: readonly RosterEntry[],
): Set<string> {
  const saved = new Map(roster.map((entry) => [entry.studentId, draftFromRoster(entry)]));
  const dirty = new Set<string>();
  for (const mark of marks) {
    const baseline = saved.get(mark.studentId);
    if (!baseline || !sameDraft(mark, baseline)) dirty.add(mark.studentId);
  }
  return dirty;
}

/**
 * Merge a refreshed roster into local drafts without stomping unsaved
 * edits: dirty rows keep their local draft, clean rows follow the
 * server, newly enrolled students appear, and rows that left the
 * roster (withdrawn before ever being snapshotted, hence unsavable)
 * drop out. Snapshot students who withdrew stay: the RPC accepts
 * roster-snapshot marks, so their row remains editable and savable.
 */
export function mergeRosterMarks(
  prev: readonly MarkDraft[],
  roster: readonly RosterEntry[],
  dirtyIds: ReadonlySet<string>,
): MarkDraft[] {
  const prevById = new Map(prev.map((mark) => [mark.studentId, mark]));
  return roster.map((entry) => {
    const local = prevById.get(entry.studentId);
    return local && dirtyIds.has(entry.studentId) ? local : draftFromRoster(entry);
  });
}

/** Closing must persist local marks first when any are unsaved. */
export function needsSaveBeforeClose(
  marks: readonly MarkDraft[],
  roster: readonly RosterEntry[],
): boolean {
  return dirtyStudentIds(marks, roster).size > 0;
}

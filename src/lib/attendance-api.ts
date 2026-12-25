import { queryOptions } from "@tanstack/react-query";

import { db } from "@/lib/phase-db";
import type {
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  AttendanceSummaryRow,
  MarkDraft,
  SessionType,
} from "@/lib/attendance";
import { offlineRead, READ_TTL_MS } from "@/lib/offline";
import { fetchAllRows } from "@/lib/pagination";
import { unwrap } from "@/lib/session";

export function sessionOptions(
  orgId: string,
  sectionId: string,
  date: string,
  type: SessionType,
  period: number | null,
) {
  return queryOptions({
    queryKey: ["org", orgId, "attendance", "session", sectionId, date, type, period],
    // Offline read cache (user+org keyed): the sheet must reopen on a
    // dropped connection so marks can be taken and queued.
    queryFn: () =>
      offlineRead(
        orgId,
        `attendance:sheet:${sectionId}:${date}:${type}:${period ?? ""}`,
        READ_TTL_MS.attendance,
        async () => {
          let query = db
            .from("attendance_sessions")
            .select(
              "id,organization_id,branch_id,class_section_id,academic_year_id,academic_term_id,session_date,session_type,period_number,subject_id,teacher_staff_id,status,opened_by,closed_by,closed_at,approved_by,approved_at,created_at",
            )
            .eq("organization_id", orgId)
            .eq("class_section_id", sectionId)
            .eq("session_date", date)
            .eq("session_type", type);
          query =
            period === null ? query.is("period_number", null) : query.eq("period_number", period);
          const rows = unwrap(await query) as AttendanceSession[];
          return rows[0] ?? null;
        },
      ),
    staleTime: 10_000,
  });
}

export function recordsOptions(orgId: string, sessionId: string | null) {
  return queryOptions({
    queryKey: ["org", orgId, "attendance", "records", sessionId],
    queryFn: () =>
      offlineRead(
        orgId,
        `attendance:records:${sessionId ?? ""}`,
        READ_TTL_MS.attendance,
        () =>
          fetchAllRows<AttendanceRecord>((from, to) =>
            db
              .from("attendance_records")
              .select(
                "id,organization_id,session_id,student_id,enrollment_id,status,minutes_late,note,marked_by,marked_at",
              )
              .eq("organization_id", orgId)
              .eq("session_id", sessionId ?? "")
              .order("id")
              .range(from, to),
          ),
        // Free-text record notes do not rest on the device.
        (rows) => rows.map((row) => ({ ...row, note: null })),
      ),
    enabled: Boolean(sessionId),
    staleTime: 10_000,
  });
}

export type ReportFilters = {
  from: string;
  to: string;
  branchId: string;
  sectionId: string;
};

export function reportSessionsOptions(orgId: string, filters: ReportFilters) {
  return queryOptions({
    queryKey: ["org", orgId, "attendance", "reportSessions", filters],
    queryFn: async () =>
      fetchAllRows<AttendanceSession>((from, to) => {
        let query = db
          .from("attendance_sessions")
          .select(
            "id,organization_id,branch_id,class_section_id,academic_year_id,academic_term_id,session_date,session_type,period_number,subject_id,teacher_staff_id,status,opened_by,closed_by,closed_at,approved_by,approved_at,created_at",
          )
          .eq("organization_id", orgId)
          .in("status", ["closed", "approved"])
          .gte("session_date", filters.from)
          .lte("session_date", filters.to)
          .order("session_date", { ascending: false })
          .order("id", { ascending: false });
        if (filters.branchId !== "all") query = query.eq("branch_id", filters.branchId);
        if (filters.sectionId !== "all") query = query.eq("class_section_id", filters.sectionId);
        return query.range(from, to);
      }),
    staleTime: 30_000,
  });
}

export function reportRecordsOptions(orgId: string, sessionIds: string[]) {
  return queryOptions({
    queryKey: ["org", orgId, "attendance", "reportRecords", sessionIds.join(",")],
    queryFn: async () =>
      fetchAllRows<AttendanceRecord>((from, to) =>
        db
          .from("attendance_records")
          .select(
            "id,organization_id,session_id,student_id,enrollment_id,status,minutes_late,note,marked_by,marked_at",
          )
          .eq("organization_id", orgId)
          .in("session_id", sessionIds)
          .not("status", "is", null)
          .order("id")
          .range(from, to),
      ),
    enabled: sessionIds.length > 0,
    staleTime: 30_000,
  });
}

export function summaryOptions(orgId: string, filters: ReportFilters) {
  return queryOptions({
    queryKey: ["org", orgId, "attendance", "summary", filters],
    // Set-returning RPC: page past the PostgREST 1000-row cap over the
    // group-by key (student_id is unique per row), or a large school's
    // summary silently truncates (SUPA-G4-06).
    queryFn: async () =>
      fetchAllRows<AttendanceSummaryRow>((from, to) =>
        db
          .rpc<AttendanceSummaryRow[]>("attendance_summary", {
            _org: orgId,
            _from: filters.from,
            _to: filters.to,
            _branch: filters.branchId === "all" ? null : filters.branchId,
            _section: filters.sectionId === "all" ? null : filters.sectionId,
          })
          .order("student_id", { ascending: true })
          .range(from, to),
      ),
    staleTime: 30_000,
  });
}

export async function openSession(input: {
  orgId: string;
  sectionId: string;
  date: string;
  type: SessionType;
  period: number | null;
  subjectId: string;
  teacherId: string;
}): Promise<string> {
  return unwrap(
    await db.rpc("open_attendance_session", {
      _org: input.orgId,
      _section: input.sectionId,
      _date: input.date,
      _type: input.type,
      _period: input.period,
      _subject: input.subjectId || null,
      _teacher: input.teacherId || null,
    }),
  ) as string;
}

export async function saveMarks(sessionId: string, marks: readonly MarkDraft[]): Promise<number> {
  return unwrap(
    await db.rpc("save_attendance", {
      _session: sessionId,
      _marks: marks.map((mark) => ({
        student_id: mark.studentId,
        status: mark.status,
        minutes_late: mark.status === "late" ? Number(mark.minutesLate) : null,
        note: mark.note.trim() || null,
      })),
    }),
  ) as number;
}

export async function closeSession(sessionId: string): Promise<void> {
  unwrap(await db.rpc("close_attendance_session", { _session: sessionId }));
}

export async function approveSession(sessionId: string): Promise<void> {
  unwrap(await db.rpc("approve_attendance_session", { _session: sessionId }));
}

export async function reopenSession(sessionId: string, reason: string): Promise<void> {
  unwrap(await db.rpc("reopen_attendance_session", { _session: sessionId, _reason: reason }));
}

export async function deleteEmptySession(sessionId: string): Promise<void> {
  unwrap(await db.rpc("delete_attendance_session", { _session: sessionId }));
}

export async function correctRecord(input: {
  recordId: string;
  status: AttendanceStatus;
  reason: string;
  minutesLate: string;
  note: string;
}): Promise<string> {
  return unwrap(
    await db.rpc("correct_attendance_record", {
      _record: input.recordId,
      _status: input.status,
      _reason: input.reason.trim(),
      _minutes: input.status === "late" ? Number(input.minutesLate) : null,
      _note: input.note.trim(),
    }),
  ) as string;
}

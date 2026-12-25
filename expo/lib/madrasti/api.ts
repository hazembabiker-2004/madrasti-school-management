import type { Database } from "../../integrations/supabase/types";
import { fetchAllPages, mayAcceptInvitations, type Mark, type PermRow } from "./logic";
import { supabase } from "./supabase";

// Same contracts as the web app: RLS-scoped reads and trusted RPC writes.
// Row shapes are declared here (the generated Database types in
// expo/integrations/supabase/types.ts cover the full schema); the
// database stays the authority.
const db = supabase;

function unwrap<T>(result: { data: T | null; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data as T;
}

export type Membership = {
  membership_id: string;
  organization_id: string;
  name: string;
  name_en: string | null;
  slug: string;
  status: string;
  locale: string;
};

export type Ctx = {
  user_id: string;
  account: {
    email: string | null;
    display_name: string | null;
    preferred_locale: string;
    status: string;
  } | null;
  platform_permissions: string[];
  needs_setup: boolean;
  memberships: Membership[];
};

/**
 * Claim pending invitations for a confirmed email, exactly like the web
 * login. Failure never blocks sign-in: my_context is the source of truth
 * and the claim is idempotent, so the next sign-in retries it.
 */
export async function claimInvitations(
  user: { email_confirmed_at?: string | null } | null | undefined,
): Promise<void> {
  if (!mayAcceptInvitations(user)) return;
  await db.rpc("accept_invitations").then(
    () => undefined,
    () => undefined,
  );
}

export async function fetchContext(): Promise<Ctx> {
  return unwrap(await db.rpc("my_context")) as Ctx;
}

export async function fetchPermissions(orgId: string): Promise<PermRow[]> {
  return unwrap(await db.rpc("my_permissions", { _org: orgId })) as PermRow[];
}

export type Section = {
  id: string;
  branch_id: string;
  academic_year_id: string;
  homeroom_staff_id: string | null;
  name: string;
  code: string;
  status: string;
};

export type Term = { id: string; academic_year_id: string; name: string; status: string };
export type Subject = { id: string; name: string; name_en: string | null; code: string };

export async function fetchSections(orgId: string): Promise<Section[]> {
  return fetchAllPages<Section>((from, to) =>
    db
      .from("class_sections")
      .select("id,branch_id,academic_year_id,homeroom_staff_id,name,code,status")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("code")
      .order("id")
      .range(from, to),
  );
}

export async function fetchTerms(orgId: string): Promise<Term[]> {
  return fetchAllPages<Term>((from, to) =>
    db
      .from("academic_terms")
      .select("id,academic_year_id,name,status")
      .eq("organization_id", orgId)
      .order("sort_order")
      .order("id")
      .range(from, to),
  );
}

export async function fetchSubjects(orgId: string): Promise<Subject[]> {
  return fetchAllPages<Subject>((from, to) =>
    db
      .from("subjects")
      .select("id,name,name_en,code")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("code")
      .order("id")
      .range(from, to),
  );
}

/** Student display names only — never national id or birth date on mobile. */
export async function fetchStudentNames(orgId: string): Promise<Map<string, string>> {
  const students = await fetchAllPages<{ id: string; person_id: string }>((from, to) =>
    db
      .from("students")
      .select("id,person_id")
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to),
  );
  const persons = await fetchAllPages<{ id: string; full_name: string }>((from, to) =>
    db
      .from("persons")
      .select("id,full_name")
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to),
  );
  const byPerson = new Map(persons.map((p) => [p.id, p.full_name]));
  return new Map(students.map((s) => [s.id, byPerson.get(s.person_id) ?? s.id.slice(0, 8)]));
}

// --- Attendance (phase 08 RPCs) ---

export type AttendanceSession = {
  id: string;
  class_section_id: string;
  session_date: string;
  status: string;
};

export type AttendanceRecord = {
  id: string;
  student_id: string;
  status: Mark["status"];
  minutes_late: number | null;
};

export async function openRegister(orgId: string, sectionId: string, date: string) {
  const sessionId = unwrap(
    await db.rpc("open_attendance_session", {
      _org: orgId,
      _section: sectionId,
      _date: date,
      _type: "daily",
      // _period/_subject/_teacher default to null in SQL; omitting them
      // is the same call the generated types describe.
    }),
  ) as string;
  const rawRecords = await fetchAllPages<
    Omit<AttendanceRecord, "status"> & { status: string | null }
  >((from, to) =>
    db
      .from("attendance_records")
      .select("id,student_id,status,minutes_late")
      .eq("organization_id", orgId)
      .eq("session_id", sessionId)
      .order("id")
      .range(from, to),
  );
  // The generated row type is string; narrow to the mark union, treating
  // anything unexpected as unmarked rather than inventing a status.
  const records: AttendanceRecord[] = rawRecords.map((record) => ({
    ...record,
    status:
      record.status === "present" ||
      record.status === "absent" ||
      record.status === "late" ||
      record.status === "excused"
        ? record.status
        : null,
  }));
  const sessions = unwrap(
    await db
      .from("attendance_sessions")
      .select("id,class_section_id,session_date,status")
      .eq("id", sessionId),
  ) as AttendanceSession[];
  return { session: sessions[0] ?? null, records };
}

export async function saveRegister(sessionId: string, marks: readonly Mark[]): Promise<number> {
  return unwrap(
    await db.rpc("save_attendance", {
      _session: sessionId,
      _marks: marks
        .filter((m) => m.status !== null)
        .map((m) => ({
          student_id: m.studentId,
          status: m.status,
          minutes_late: m.status === "late" ? Number(m.minutesLate) : null,
          note: null,
        })),
    }),
  ) as number;
}

export async function closeRegister(sessionId: string): Promise<void> {
  unwrap(await db.rpc("close_attendance_session", { _session: sessionId }));
}

// --- Timetable (phase 10) ---

export type TimetableEntry = {
  id: string;
  class_section_id: string;
  teacher_staff_id: string | null;
  subject_id: string;
  day_of_week: number;
  period: number;
  starts_at: string | null;
  ends_at: string | null;
};

export async function fetchTimetable(orgId: string, termId: string): Promise<TimetableEntry[]> {
  return fetchAllPages<TimetableEntry>((from, to) =>
    db
      .from("timetable_entries")
      .select(
        "id,class_section_id,teacher_staff_id,subject_id,day_of_week,period,starts_at,ends_at",
      )
      .eq("organization_id", orgId)
      .eq("academic_term_id", termId)
      .eq("status", "active")
      .order("day_of_week")
      .order("period")
      .order("id")
      .range(from, to),
  );
}

// --- Published results (phase 09 RPC) ---

export type GradeResultRow = {
  student_id: string;
  subject_id: string;
  percent: number | null;
};

export async function fetchResults(
  orgId: string,
  sectionId: string,
  termId: string,
): Promise<GradeResultRow[]> {
  // Set-returning RPC: page past the PostgREST 1000-row cap over the
  // group-by key (student_id, subject_id), same contract as the web app.
  const rows = await fetchAllPages<GradeResultRow>((from, to) =>
    db
      .rpc("grade_results", { _org: orgId, _section: sectionId, _term: termId })
      .order("student_id", { ascending: true })
      .order("subject_id", { ascending: true })
      .range(from, to),
  );
  return rows.map((r) => ({ ...r, percent: r.percent === null ? null : Number(r.percent) }));
}

// --- Notifications & search (phase 12 RPCs) ---

export type AppNotification = {
  id: string;
  kind: string;
  severity: string;
  title_ar: string;
  title_en: string;
  body_ar: string | null;
  body_en: string | null;
  read_at: string | null;
  archived_at: string | null;
  created_at: string;
};

export async function fetchNotifications(orgId: string): Promise<AppNotification[]> {
  return unwrap(
    await db.rpc("my_notifications", { _org: orgId, _filter: "all", _limit: 100, _offset: 0 }),
  ) as AppNotification[];
}

export async function fetchUnreadCount(orgId: string): Promise<number> {
  return Number(unwrap(await db.rpc("my_unread_notifications", { _org: orgId })) ?? 0);
}

export async function setNotificationState(
  id: string,
  read: boolean | null,
  archived: boolean | null,
): Promise<void> {
  // _read/_archived are nullable in SQL (null = leave unchanged); the
  // generated Args mark them required booleans. Honest shape here, one
  // cast at the rpc boundary for that generator gap.
  type GeneratedArgs = Database["public"]["Functions"]["set_notification_state"]["Args"];
  const args: Omit<GeneratedArgs, "_read" | "_archived"> & {
    _read: boolean | null;
    _archived: boolean | null;
  } = { _notification: id, _read: read, _archived: archived };
  unwrap(await db.rpc("set_notification_state", args as GeneratedArgs));
}

export async function markAllRead(orgId: string): Promise<number> {
  return Number(unwrap(await db.rpc("mark_all_notifications_read", { _org: orgId })) ?? 0);
}

export type SearchHit = {
  kind: string;
  id: string;
  title: string;
  subtitle: string;
  link_path: string;
};

export async function globalSearch(orgId: string, query: string): Promise<SearchHit[]> {
  return unwrap(
    await db.rpc("global_search", { _org: orgId, _q: query, _limit: 30 }),
  ) as SearchHit[];
}

// --- Finance (phase 11, permission-gated by RLS) ---

export type Invoice = {
  id: string;
  student_id: string;
  invoice_number: string;
  status: string;
  currency_code: string;
  total: number;
  paid_total: number;
  balance: number;
  due_date: string | null;
};

export async function fetchInvoices(orgId: string): Promise<Invoice[]> {
  const rows = await fetchAllPages<Invoice>((from, to) =>
    db
      .from("student_invoices")
      .select("id,student_id,invoice_number,status,currency_code,total,paid_total,balance,due_date")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  return rows.map((r) => ({
    ...r,
    total: Number(r.total),
    paid_total: Number(r.paid_total),
    balance: Number(r.balance),
  }));
}

export type Teacher = {
  id: string;
  name: string;
  status: string;
  staffType: string;
  branchId: string | null;
};

export type Branch = { id: string; name: string };

/** Branch names for picker labels (same-name teachers told apart). */
export async function fetchBranches(orgId: string): Promise<Branch[]> {
  return fetchAllPages<Branch>((from, to) =>
    db
      .from("branches")
      .select("id,name")
      .eq("organization_id", orgId)
      .order("name")
      .order("id")
      .range(from, to),
  );
}

/**
 * Teachers for the teacher timetable picker (the web TeacherGrid contract:
 * staff_members + person names). RLS requires staff.view; callers must
 * check the permission first and show an honest unavailable state without
 * it. Name, staff type and branch only — no phone/email/identifiers
 * on mobile; type/branch tell same-name teachers apart in the picker.
 */
export async function fetchTeachers(orgId: string): Promise<Teacher[]> {
  const staff = await fetchAllPages<{
    id: string;
    person_id: string;
    status: string;
    staff_type: string;
    branch_id: string | null;
  }>((from, to) =>
    db
      .from("staff_members")
      .select("id,person_id,status,staff_type,branch_id")
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to),
  );
  const persons = await fetchAllPages<{ id: string; full_name: string }>((from, to) =>
    db
      .from("persons")
      .select("id,full_name")
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to),
  );
  const byPerson = new Map(persons.map((p) => [p.id, p.full_name]));
  return staff
    .map((row) => ({
      id: row.id,
      name: byPerson.get(row.person_id) ?? row.id.slice(0, 8),
      status: row.status,
      staffType: row.staff_type,
      branchId: row.branch_id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

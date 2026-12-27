import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { stripBidiControls } from "@/lib/notifications";
import { fetchAllRows } from "@/lib/pagination";
import { db } from "@/lib/phase-db";
import {
  latestPublishedResults,
  localIsoDate,
  todayAttendanceStatus,
  summarizeAttendance,
  summarizeFees,
  todayLessons,
  type AttendanceSummary,
  type FeesSummary,
  type PublishedScore,
  type SelfIdentity,
  type TodayAttendance,
  type TodayLesson,
} from "@/lib/self-record";
import { offlineRead, peekOfflineCache, READ_TTL_MS } from "@/lib/offline";
import { unwrap } from "@/lib/session";

// Reads for «لي/أبنائي» through the existing tables only, always
// filtered to the member's own student id (or their linked
// children's ids). RLS remains the authority: a pure student or
// guardian account holds no staff view permission today, so these
// reads return no rows and the interface says so honestly instead
// of inventing a record (see self-record.ts for the full boundary).
// Explicit minimal columns: no notes, addresses, phones or national
// ids ever reach this surface.

type StudentRow = { id: string; person_id: string; branch_id: string; status: string };
type GuardianRow = { id: string; person_id: string; status: string };
type StaffRow = { id: string; person_id: string; staff_type: string; status: string };
type LinkRow = { student_id: string; guardian_id: string; relationship: string };
type PersonRow = { id: string; full_name: string; full_name_en: string | null };

/** Minimal filter surface this module uses; the phase-db bridge
 *  builder is untyped by design and RLS stays the authority. */
type FilterBuilder = {
  eq: (column: string, value: string) => FilterBuilder;
  in: (column: string, values: string[]) => FilterBuilder;
  order: (column: string, options?: { ascending?: boolean }) => FilterBuilder;
  limit: (count: number) => FilterBuilder;
};

async function rows<T>(
  table: Parameters<typeof db.from>[0],
  columns: string,
  orgId: string,
  filter: (q: FilterBuilder) => unknown,
): Promise<T[]> {
  const base = db.from(table).select(columns).eq("organization_id", orgId);
  const filterable: FilterBuilder = base;
  const query = filter(filterable);
  return unwrap(await (query as PromiseLike<{ data: T[] | null; error: unknown }>)) as T[];
}

/**
 * Who this member is in the organization: own person (always
 * readable) plus own student/guardian/staff record and linked
 * children when the member's permissions let those rows be read.
 */
export function selfIdentityOptions(orgId: string, membershipId: string) {
  const saved = orgId
    ? peekOfflineCache<SelfIdentity>(orgId, `self-identity:${membershipId}`, READ_TTL_MS.identity)
    : undefined;
  return queryOptions({
    queryKey: ["org", orgId, "self", "identity", membershipId],
    // Cached on-device (ids only, user+org keyed, purged on sign-out)
    // and seeded instantly on reopen while it refreshes behind.
    ...(saved
      ? // placeholder, not initialData: painting the saved copy
        // must not write the cache (and wake subscribers) mid-render.
        { placeholderData: saved.data }
      : {}),
    queryFn: (): Promise<SelfIdentity> =>
      offlineRead(orgId, `self-identity:${membershipId}`, READ_TTL_MS.identity, async () => {
        const { data, error } = await supabase
          .from("organization_memberships")
          .select("person_id")
          .eq("organization_id", orgId)
          .eq("id", membershipId)
          .maybeSingle();
        if (error) throw error;
        const personId = data?.person_id ?? null;
        if (!personId) {
          return {
            personId: null,
            studentId: null,
            guardianId: null,
            staffId: null,
            childStudentIds: [],
          };
        }
        const [students, guardians, staff] = await Promise.all([
          rows<StudentRow>("students", "id,person_id,branch_id,status", orgId, (q) =>
            q.eq("person_id", personId),
          ),
          rows<GuardianRow>("guardians", "id,person_id,status", orgId, (q) =>
            q.eq("person_id", personId),
          ),
          rows<StaffRow>("staff_members", "id,person_id,staff_type,status", orgId, (q) =>
            q.eq("person_id", personId),
          ),
        ]);
        const guardian = guardians.find((g) => g.status === "active") ?? guardians[0] ?? null;
        let childStudentIds: string[] = [];
        if (guardian) {
          // Explicit .from: the FE↔table contract test reads the nearest
          // preceding table, and guardian_id only exists on this one.
          const links = unwrap(
            await db
              .from("student_guardians")
              .select("student_id,guardian_id,relationship")
              .eq("organization_id", orgId)
              .eq("guardian_id", guardian.id),
          ) as LinkRow[];
          childStudentIds = [...new Set(links.map((l) => l.student_id))];
        }
        return {
          personId,
          studentId: students[0]?.id ?? null,
          guardianId: guardian?.id ?? null,
          staffId: staff[0]?.id ?? null,
          childStudentIds,
        };
      }),
    enabled: Boolean(orgId && membershipId),
    staleTime: 60_000,
  });
}

export type SelfStudentCard = {
  studentId: string;
  name: string;
  nameEn: string | null;
  sectionName: string | null;
  lessonsToday: (TodayLesson & { subjectName: string | null })[];
  attendance: AttendanceSummary;
  attendanceToday: TodayAttendance;
  results: PublishedScore[];
  fees: FeesSummary;
};

type EnrollmentRow = {
  student_id: string;
  class_section_id: string | null;
  status: string;
  created_at: string;
};
type SectionRow = { id: string; name: string; code: string };
type SubjectRow = { id: string; name: string; name_en: string | null };
type EntryRow = {
  id: string;
  class_section_id: string;
  day_of_week: number;
  period: number;
  subject_id: string;
  starts_at: string | null;
  ends_at: string | null;
  status: string;
};
type MarkRow = { student_id: string; session_id: string; status: string | null };
type SessionRow = { id: string; session_date: string; session_type: string };
type ScoreRow = {
  student_id: string;
  assessment_id: string;
  score: number | null;
  status: string;
};
type AssessmentRow = {
  id: string;
  title: string;
  max_score: number;
  assessment_date: string;
  status: string;
};
type InvoiceRow = {
  student_id: string;
  status: string;
  balance: number;
  currency_code: string;
  due_date: string | null;
};

/**
 * One card per linked student (self or child): section, today's
 * lessons, attendance counts, latest published results and fees.
 * Every read is filtered to these student ids; a card only exists
 * for a student row the member could actually read.
 */
export function selfStudentCardsOptions(orgId: string, studentIds: readonly string[]) {
  const ids = [...studentIds].sort();
  return queryOptions({
    queryKey: ["org", orgId, "self", "cards", ids.join(",")],
    queryFn: async (): Promise<SelfStudentCard[]> => {
      if (ids.length === 0) return [];
      const students = await rows<StudentRow>(
        "students",
        "id,person_id,branch_id,status",
        orgId,
        (q) => q.in("id", ids),
      );
      if (students.length === 0) return [];
      const readableIds = students.map((s) => s.id);
      const [persons, enrollments, marks, scores, invoices, subjects] = await Promise.all([
        rows<PersonRow>("persons", "id,full_name,full_name_en", orgId, (q) =>
          q.in(
            "id",
            students.map((s) => s.person_id),
          ),
        ),
        rows<EnrollmentRow>(
          "enrollments",
          "student_id,class_section_id,status,created_at",
          orgId,
          (q) => q.in("student_id", readableIds).order("created_at", { ascending: false }),
        ),
        fetchAllRows<MarkRow>((from, to) =>
          db
            .from("attendance_records")
            .select("student_id,session_id,status")
            .eq("organization_id", orgId)
            .in("student_id", readableIds)
            .not("status", "is", null)
            .order("id")
            .range(from, to),
        ),
        rows<ScoreRow>("grade_scores", "student_id,assessment_id,score,status", orgId, (q) =>
          q.in("student_id", readableIds),
        ),
        rows<InvoiceRow>(
          "student_invoices",
          "student_id,status,balance,currency_code,due_date",
          orgId,
          (q) => q.in("student_id", readableIds),
        ),
        rows<SubjectRow>("subjects", "id,name,name_en", orgId, (q) => q.limit(500)),
      ]);
      const sectionIds = [
        ...new Set(
          enrollments.map((e) => e.class_section_id).filter((id): id is string => Boolean(id)),
        ),
      ];
      const today = localIsoDate();
      const [sections, entries, assessments, todaySessions] = await Promise.all([
        sectionIds.length
          ? rows<SectionRow>("class_sections", "id,name,code", orgId, (q) => q.in("id", sectionIds))
          : Promise.resolve([] as SectionRow[]),
        sectionIds.length
          ? // Explicit .from for the same contract-test reason as above:
            // class_section_id only exists on timetable_entries here.
            (async () =>
              unwrap(
                await db
                  .from("timetable_entries")
                  .select(
                    "id,class_section_id,day_of_week,period,subject_id,starts_at,ends_at,status",
                  )
                  .eq("organization_id", orgId)
                  .in("class_section_id", sectionIds)
                  .eq("status", "active"),
              ) as EntryRow[])()
          : Promise.resolve([] as EntryRow[]),
        scores.length
          ? rows<AssessmentRow>(
              "grade_assessments",
              "id,title,max_score,assessment_date,status",
              orgId,
              (q) => q.in("id", [...new Set(scores.map((s) => s.assessment_id))]),
            )
          : Promise.resolve([] as AssessmentRow[]),
        // Explicit .from for the same contract-test reason as above:
        // session_date only exists on attendance_sessions here.
        (async () =>
          unwrap(
            await db
              .from("attendance_sessions")
              .select("id,session_date,session_type")
              .eq("organization_id", orgId)
              .eq("session_date", today),
          ) as SessionRow[])(),
      ]);
      const personById = new Map(persons.map((p) => [p.id, p]));
      const sectionById = new Map(sections.map((s) => [s.id, s]));
      const subjectById = new Map(subjects.map((s) => [s.id, s]));
      const weekday = new Date().getDay();
      // Keep the caller's order (self first, then children as linked).
      return ids
        .map((id) => students.find((s) => s.id === id))
        .filter((s): s is StudentRow => Boolean(s))
        .map((student) => {
          const person = personById.get(student.person_id);
          const enrollment =
            enrollments.find(
              (e) =>
                e.student_id === student.id &&
                e.class_section_id &&
                (e.status === "enrolled" || e.status === "accepted"),
            ) ?? enrollments.find((e) => e.student_id === student.id && e.class_section_id);
          const section = enrollment?.class_section_id
            ? sectionById.get(enrollment.class_section_id)
            : undefined;
          const lessons = section
            ? todayLessons(
                entries.filter((e) => e.class_section_id === section.id),
                weekday,
              ).map((lesson) => ({
                ...lesson,
                subjectName: subjectById.get(lesson.subjectId)?.name ?? null,
              }))
            : [];
          return {
            studentId: student.id,
            name: stripBidiControls(person?.full_name ?? ""),
            nameEn: person?.full_name_en ?? null,
            sectionName: section ? stripBidiControls(section.name) : null,
            lessonsToday: lessons,
            attendance: summarizeAttendance(marks.filter((m) => m.student_id === student.id)),
            attendanceToday: todayAttendanceStatus(
              marks.filter((m) => m.student_id === student.id),
              todaySessions,
              today,
            ),
            results: latestPublishedResults(
              scores
                .filter((s) => s.student_id === student.id)
                .map((s) => ({
                  ...s,
                  score: s.score === null ? null : Number(s.score),
                })),
              assessments,
            ),
            fees: summarizeFees(
              invoices
                .filter((i) => i.student_id === student.id)
                .map((i) => ({ ...i, balance: Number(i.balance) })),
            ),
          };
        });
    },
    enabled: Boolean(orgId && ids.length > 0),
    staleTime: 30_000,
  });
}

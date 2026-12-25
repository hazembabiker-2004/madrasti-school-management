import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/phase-db";
import type {
  AssessmentKind,
  GradeAssessment,
  GradeResultRow,
  GradeScore,
  ScoreDraft,
  ScoreStatus,
} from "@/lib/grades";
import { offlineRead, READ_TTL_MS } from "@/lib/offline";
import { fetchAllRows } from "@/lib/pagination";
import { unwrap } from "@/lib/session";

export function assessmentsOptions(orgId: string, sectionId: string, termId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "assessments", sectionId, termId],
    queryFn: () =>
      offlineRead(
        orgId,
        `grades:assessments:${sectionId}:${termId}`,
        READ_TTL_MS.grades,
        async () => {
          const rows = await fetchAllRows<GradeAssessment>((from, to) => {
            let query = db
              .from("grade_assessments")
              .select(
                "id,organization_id,branch_id,class_section_id,subject_id,academic_year_id,academic_term_id,teacher_staff_id,title,kind,max_score,weight,assessment_date,status,created_at",
              )
              .eq("organization_id", orgId)
              .order("assessment_date", { ascending: false })
              .order("id", { ascending: false });
            if (sectionId) query = query.eq("class_section_id", sectionId);
            if (termId) query = query.eq("academic_term_id", termId);
            return query.range(from, to);
          });
          // numeric columns may arrive as strings from PostgREST.
          return rows.map((row) => ({
            ...row,
            max_score: Number(row.max_score),
            weight: Number(row.weight),
          }));
        },
      ),
    enabled: Boolean(sectionId),
    staleTime: 10_000,
  });
}

export function scoresOptions(orgId: string, assessmentId: string | null) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "scores", assessmentId],
    queryFn: () =>
      offlineRead(
        orgId,
        `grades:scores:${assessmentId ?? ""}`,
        READ_TTL_MS.grades,
        async () => {
          const rows = await fetchAllRows<GradeScore>((from, to) =>
            db
              .from("grade_scores")
              .select(
                "id,organization_id,assessment_id,student_id,enrollment_id,status,score,note,marked_by,marked_at",
              )
              .eq("organization_id", orgId)
              .eq("assessment_id", assessmentId ?? "")
              .order("id")
              .range(from, to),
          );
          return rows.map((row) => ({
            ...row,
            score: row.score === null ? null : Number(row.score),
          }));
        },
        // Free-text score notes do not rest on the device.
        (rows) => rows.map((row) => ({ ...row, note: null })),
      ),
    enabled: Boolean(assessmentId),
    staleTime: 10_000,
  });
}

export function resultsOptions(orgId: string, sectionId: string, termId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "results", sectionId, termId],
    queryFn: () =>
      offlineRead(orgId, `grades:results:${sectionId}:${termId}`, READ_TTL_MS.grades, async () => {
        // Set-returning RPC: page past the PostgREST 1000-row cap over the
        // group-by key (student_id, subject_id), or results silently
        // truncate in a large section (SUPA-G4-06).
        const rows = await fetchAllRows<GradeResultRow>((from, to) =>
          db
            .rpc<GradeResultRow[]>("grade_results", {
              _org: orgId,
              _section: sectionId,
              _term: termId,
            })
            .order("student_id", { ascending: true })
            .order("subject_id", { ascending: true })
            .range(from, to),
        );
        return rows.map((row) => ({
          ...row,
          percent: row.percent === null ? null : Number(row.percent),
          total_weight: Number(row.total_weight),
        }));
      }),
    enabled: Boolean(sectionId && termId),
    staleTime: 30_000,
  });
}

export async function createAssessment(input: {
  orgId: string;
  sectionId: string;
  subjectId: string;
  termId: string;
  title: string;
  kind: AssessmentKind;
  maxScore: number;
  weight: number;
  date: string;
  teacherId: string;
}): Promise<string> {
  return unwrap(
    await db.rpc("create_grade_assessment", {
      _org: input.orgId,
      _section: input.sectionId,
      _subject: input.subjectId,
      _term: input.termId,
      _title: input.title.trim(),
      _kind: input.kind,
      _max_score: input.maxScore,
      _weight: input.weight,
      _date: input.date,
      _teacher: input.teacherId || null,
    }),
  ) as string;
}

export async function saveScores(
  assessmentId: string,
  drafts: readonly ScoreDraft[],
): Promise<number> {
  return unwrap(
    await db.rpc("save_grade_scores", {
      _assessment: assessmentId,
      _scores: drafts.map((draft) => ({
        student_id: draft.studentId,
        status: draft.status,
        score: draft.status === "scored" ? Number(draft.score) : null,
        note: draft.note.trim() || null,
      })),
    }),
  ) as number;
}

export async function closeAssessment(assessmentId: string): Promise<void> {
  unwrap(await db.rpc("close_grade_assessment", { _assessment: assessmentId }));
}

export async function approveAssessment(assessmentId: string): Promise<void> {
  unwrap(await db.rpc("approve_grade_assessment", { _assessment: assessmentId }));
}

export async function publishAssessment(assessmentId: string): Promise<void> {
  unwrap(await db.rpc("publish_grade_assessment", { _assessment: assessmentId }));
}

export async function reopenAssessment(assessmentId: string, reason: string): Promise<void> {
  unwrap(
    await db.rpc("reopen_grade_assessment", {
      _assessment: assessmentId,
      _reason: reason.trim(),
    }),
  );
}

export async function archiveAssessment(assessmentId: string, reason: string): Promise<void> {
  unwrap(
    await db.rpc("archive_grade_assessment", {
      _assessment: assessmentId,
      _reason: reason.trim(),
    }),
  );
}

export async function correctScore(input: {
  scoreId: string;
  status: ScoreStatus;
  reason: string;
  score: string;
  note: string;
}): Promise<string> {
  return unwrap(
    await db.rpc("correct_grade_score", {
      _score_row: input.scoreId,
      _status: input.status,
      _reason: input.reason.trim(),
      _score: input.status === "scored" ? Number(input.score) : null,
      _note: input.note.trim() || null,
    }),
  ) as string;
}

/** Server truth for the assessment-teacher path of can_grades. */
export function assessmentTeacherOptions(orgId: string, assessmentId: string | null) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "assessment-teacher", assessmentId],
    queryFn: async () =>
      Boolean(
        unwrap(
          await supabase.rpc("is_assessment_teacher", {
            _org: orgId,
            _assessment: assessmentId ?? "",
          }),
        ),
      ),
    enabled: Boolean(assessmentId),
    staleTime: 30_000,
  });
}

/** grades.record held somewhere and not denied in this branch. */
export function recordNotDeniedOptions(orgId: string, branchId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "record-not-denied", branchId],
    queryFn: async () =>
      Boolean(
        unwrap(
          await supabase.rpc("has_permission_any_not_denied", {
            _org: orgId,
            _perm: "grades.record",
            _branch: branchId,
          }),
        ),
      ),
    enabled: Boolean(branchId),
    staleTime: 30_000,
  });
}

/** The caller's own person id in this organization (own row is readable). */
export function ownPersonOptions(orgId: string, membershipId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "own-person", membershipId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("organization_memberships")
        .select("person_id")
        .eq("organization_id", orgId)
        .eq("id", membershipId)
        .maybeSingle();
      if (error) throw error;
      return data?.person_id ?? null;
    },
    enabled: Boolean(membershipId),
    staleTime: 60_000,
  });
}

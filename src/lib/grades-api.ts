import { queryOptions } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";
import type {
  AssessmentKind,
  GradeAssessment,
  GradeResultRow,
  GradeScore,
  ScoreDraft,
  ScoreStatus,
} from "@/lib/grades";
import { unwrap } from "@/lib/session";

// Generated Database types predate phase 09; shapes live in lib/grades.ts
// and the database (RLS + RPC guards) stays the authority.
const db = supabase as unknown as SupabaseClient;

export function assessmentsOptions(orgId: string, sectionId: string, termId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "assessments", sectionId, termId],
    queryFn: async () => {
      let query = db
        .from("grade_assessments")
        .select(
          "id,organization_id,branch_id,class_section_id,subject_id,academic_year_id,academic_term_id,teacher_staff_id,title,kind,max_score,weight,assessment_date,status,created_at",
        )
        .eq("organization_id", orgId)
        .order("assessment_date", { ascending: false })
        .limit(500);
      if (sectionId) query = query.eq("class_section_id", sectionId);
      if (termId) query = query.eq("academic_term_id", termId);
      const rows = unwrap(await query) as GradeAssessment[];
      // numeric columns may arrive as strings from PostgREST.
      return rows.map((row) => ({
        ...row,
        max_score: Number(row.max_score),
        weight: Number(row.weight),
      }));
    },
    enabled: Boolean(sectionId),
    staleTime: 10_000,
  });
}

export function scoresOptions(orgId: string, assessmentId: string | null) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "scores", assessmentId],
    queryFn: async () => {
      const rows = unwrap(
        await db
          .from("grade_scores")
          .select(
            "id,organization_id,assessment_id,student_id,enrollment_id,status,score,note,marked_by,marked_at",
          )
          .eq("organization_id", orgId)
          .eq("assessment_id", assessmentId ?? ""),
      ) as GradeScore[];
      return rows.map((row) => ({
        ...row,
        score: row.score === null ? null : Number(row.score),
      }));
    },
    enabled: Boolean(assessmentId),
    staleTime: 10_000,
  });
}

export function resultsOptions(orgId: string, sectionId: string, termId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "grades", "results", sectionId, termId],
    queryFn: async () => {
      const rows = unwrap(
        await db.rpc("grade_results", { _org: orgId, _section: sectionId, _term: termId }),
      ) as GradeResultRow[];
      return rows.map((row) => ({
        ...row,
        percent: row.percent === null ? null : Number(row.percent),
        total_weight: Number(row.total_weight),
      }));
    },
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

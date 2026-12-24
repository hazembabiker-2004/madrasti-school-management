import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";

/**
 * Single bridge over the frozen generated types.
 *
 * `src/integrations/supabase/types.ts` was generated at phase 01 and does not
 * know the phase 07-11 tables or RPCs, so the typed client rejects them.
 * Each API module used to cast the whole client to an untyped
 * `SupabaseClient`, which also accepted any misspelled table or RPC name.
 *
 * This module is the only cast site. It keeps the query builder untyped
 * (row shapes stay declared in `lib/school.ts`, `lib/attendance.ts`, … and
 * the database — RLS, grants and RPC guards — stays the authority), but it
 * restricts `from()` / `rpc()` to the names that actually exist in
 * `supabase/migrations/`. `src/test/frontend-clean.test.ts` fails if a
 * migration adds a table this list does not know, or if a listed RPC is not
 * defined by a migration.
 *
 * Merge gate: once the stack is applied to a real database, regenerate
 * `types.ts` from that schema, delete this bridge, and let the generated
 * `Database` type check columns and RPC arguments too. Do not generate from
 * the live project before then, and never hand-edit `types.ts`.
 */
export const PHASE_TABLES = [
  // Phase 01 tables read through the school API.
  "persons",
  "issued_identifiers",
  // Phase 07 — school core.
  "academic_years",
  "academic_terms",
  "education_stages",
  "grade_levels",
  "subjects",
  "class_sections",
  "guardians",
  "students",
  "student_guardians",
  "staff_members",
  "enrollments",
  // Phase 08 — attendance.
  "attendance_sessions",
  "attendance_records",
  "attendance_corrections",
  // Phase 09 — grades.
  "grade_assessments",
  "grade_scores",
  "grade_corrections",
  // Phase 10 — timetable.
  "timetable_rooms",
  "timetable_entries",
  // Phase 11 — fees.
  "fee_items",
  "student_discounts",
  "student_invoices",
  "invoice_lines",
  "invoice_installments",
  "student_payments",
  "payment_allocations",
  "finance_corrections",
] as const;

export type PhaseTable = (typeof PHASE_TABLES)[number];

export const PHASE_RPCS = [
  // Phase 01, used when issuing a registration number.
  "generate_identifier",
  // Phase 07.
  "create_student",
  "create_staff_member",
  // Phase 08.
  "open_attendance_session",
  "save_attendance",
  "close_attendance_session",
  "approve_attendance_session",
  "reopen_attendance_session",
  "correct_attendance_record",
  "attendance_summary",
  "delete_attendance_session",
  // Phase 09.
  "create_grade_assessment",
  "save_grade_scores",
  "close_grade_assessment",
  "approve_grade_assessment",
  "publish_grade_assessment",
  "reopen_grade_assessment",
  "archive_grade_assessment",
  "correct_grade_score",
  "grade_results",
  // Phase 10.
  "save_timetable_room",
  "set_timetable_room_status",
  "save_timetable_entry",
  "move_timetable_entry",
  "remove_timetable_entry",
  "timetable_entry_note",
  // Phase 11.
  "save_fee_item",
  "set_fee_item_status",
  "save_student_discount",
  "set_discount_status",
  "create_student_invoice",
  "issue_student_invoice",
  "cancel_student_invoice",
  "record_student_payment",
  "void_student_payment",
  "finance_summary",
] as const;

export type PhaseRpc = (typeof PHASE_RPCS)[number];

type UntypedClient = SupabaseClient;

export interface PhaseDb {
  from(table: PhaseTable): ReturnType<UntypedClient["from"]>;
  rpc(fn: PhaseRpc, args?: Record<string, unknown>): ReturnType<UntypedClient["rpc"]>;
}

export const db = supabase as unknown as PhaseDb;

import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";

/**
 * Single bridge over the frozen generated types.
 *
 * The generated `types.ts` now covers the full schema (60 tables / 133
 * non-trigger functions), but the phase API modules declare their own row shapes in
 * `lib/school.ts`, `lib/attendance.ts`, … and select explicit column lists,
 * so they keep this bridge instead of the fully typed client. Each module
 * used to cast the whole client to an untyped `SupabaseClient`, which also
 * accepted any misspelled table or RPC name.
 *
 * This module is the only cast site. It keeps the query builder untyped
 * (the database — RLS, grants and RPC guards — stays the authority), but it
 * restricts `from()` / `rpc()` to the phase 07-12 names the APIs actually
 * use, plus the two phase 01 tables the school API reads. Phase 01 platform
 * tables stay unreachable through the bridge on purpose.
 * `src/test/frontend-clean.test.ts` fails if a phase 07-12 migration adds a
 * table this list does not know, or if a listed RPC is not defined by a
 * migration.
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
  // Phase 12 — notifications/reports/search.
  "notifications",
  "notification_reads",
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
  // Phase 12.
  "my_notifications",
  "my_unread_notifications",
  "set_notification_state",
  "mark_all_notifications_read",
  "generate_due_invoice_notifications",
  "send_notification",
  "global_search",
  "advanced_report",
  // 140000 (g31-05): export path enforcing reports.export server-side.
  "export_advanced_report",
] as const;

export type PhaseRpc = (typeof PHASE_RPCS)[number];

type UntypedClient = SupabaseClient;

export interface PhaseRpcResult<T = unknown> extends PromiseLike<{
  data: T;
  error: unknown;
}> {
  order(column: string, options?: { ascending?: boolean }): PhaseRpcResult<T>;
  range(from: number, to: number): PhaseRpcResult<T>;
}

export interface PhaseDb {
  from(table: PhaseTable): ReturnType<UntypedClient["from"]>;
  // Callers await the result and unwrap it, paging set-returning RPCs
  // with order/range; the row shape is each module's declared contract,
  // so data is unknown here, never any.
  rpc<T = unknown>(fn: PhaseRpc, args?: Record<string, unknown>): PhaseRpcResult<T>;
}

// Delegating wrapper, not a cast of the whole client: only the two bridge
// methods are reachable, each restricted to the phase names above. The
// builder itself stays untyped by design (see the module comment), which is
// the single boundary cast in from() and the erased args in rpc().
export const db: PhaseDb = {
  from: (table) => supabase.from(table) as ReturnType<UntypedClient["from"]>,
  rpc: ((fn: PhaseRpc, args?: Record<string, unknown>) =>
    supabase.rpc(fn, args as never)) as PhaseDb["rpc"],
};

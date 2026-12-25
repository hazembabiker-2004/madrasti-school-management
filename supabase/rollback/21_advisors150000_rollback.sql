-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · advisors150000 · wave307 A
-- Reverts migration 20261224150000 by dropping the 65 FK covering
-- indexes and the explicit deny-all policy on
-- finance_number_sequences (RLS stays enabled with no policy and
-- no anon/authenticated grants, exactly the pre-150000 state).
-- The duplicate migration-history row removed by 150000 is NOT
-- recreated: it was byte-identical bookkeeping duplication, and
-- recreating it would reintroduce the defect; history stays
-- 1 row per canonical migration. Strict reverse order: roll back
-- any later migration first.
-- NOT a casual down-migration: after real data exists, recovery is
-- a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md).
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'advisors150000';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_ADVISORS_FK_INDEX_FINDINGS';
-- This rollback reopens the wave307 Advisors findings (65
-- unindexed FKs + rls_enabled_no_policy INFO); it does not grant
-- any table access (grants were and stay revoked).
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224150000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'advisors150000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''advisors150000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_ADVISORS_FK_INDEX_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224150000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
end $$;

drop index if exists public.attendance_corrections_corrected_by_fk_idx;
drop index if exists public.attendance_corrections_record_id_fk_idx;
drop index if exists public.attendance_corrections_student_id_fk_idx;
drop index if exists public.attendance_records_enrollment_id_fk_idx;
drop index if exists public.attendance_records_marked_by_fk_idx;
drop index if exists public.attendance_sessions_academic_term_id_fk_idx;
drop index if exists public.attendance_sessions_academic_year_id_fk_idx;
drop index if exists public.attendance_sessions_approved_by_fk_idx;
drop index if exists public.attendance_sessions_branch_id_fk_idx;
drop index if exists public.attendance_sessions_closed_by_fk_idx;
drop index if exists public.attendance_sessions_opened_by_fk_idx;
drop index if exists public.attendance_sessions_reopened_by_fk_idx;
drop index if exists public.attendance_sessions_subject_id_fk_idx;
drop index if exists public.attendance_sessions_teacher_staff_id_fk_idx;
drop index if exists public.class_sections_branch_id_fk_idx;
drop index if exists public.class_sections_grade_level_id_fk_idx;
drop index if exists public.class_sections_homeroom_staff_id_fk_idx;
drop index if exists public.enrollments_academic_term_id_fk_idx;
drop index if exists public.enrollments_branch_id_fk_idx;
drop index if exists public.fee_items_academic_year_id_fk_idx;
drop index if exists public.fee_items_branch_id_fk_idx;
drop index if exists public.fee_items_created_by_fk_idx;
drop index if exists public.fee_items_grade_level_id_fk_idx;
drop index if exists public.finance_corrections_actor_id_fk_idx;
drop index if exists public.finance_corrections_branch_id_fk_idx;
drop index if exists public.grade_assessments_academic_term_id_fk_idx;
drop index if exists public.grade_assessments_academic_year_id_fk_idx;
drop index if exists public.grade_assessments_approved_by_fk_idx;
drop index if exists public.grade_assessments_archived_by_fk_idx;
drop index if exists public.grade_assessments_branch_id_fk_idx;
drop index if exists public.grade_assessments_closed_by_fk_idx;
drop index if exists public.grade_assessments_created_by_fk_idx;
drop index if exists public.grade_assessments_published_by_fk_idx;
drop index if exists public.grade_assessments_reopened_by_fk_idx;
drop index if exists public.grade_assessments_subject_id_fk_idx;
drop index if exists public.grade_assessments_teacher_staff_id_fk_idx;
drop index if exists public.grade_corrections_corrected_by_fk_idx;
drop index if exists public.grade_corrections_score_id_fk_idx;
drop index if exists public.grade_corrections_student_id_fk_idx;
drop index if exists public.grade_scores_enrollment_id_fk_idx;
drop index if exists public.grade_scores_marked_by_fk_idx;
drop index if exists public.invoice_lines_fee_item_id_fk_idx;
drop index if exists public.notifications_created_by_fk_idx;
drop index if exists public.notifications_recipient_role_id_fk_idx;
drop index if exists public.notifications_required_permission_fk_idx;
drop index if exists public.payment_allocations_installment_id_fk_idx;
drop index if exists public.staff_members_department_id_fk_idx;
drop index if exists public.staff_members_position_id_fk_idx;
drop index if exists public.student_discounts_academic_year_id_fk_idx;
drop index if exists public.student_discounts_branch_id_fk_idx;
drop index if exists public.student_discounts_created_by_fk_idx;
drop index if exists public.student_invoices_academic_term_id_fk_idx;
drop index if exists public.student_invoices_academic_year_id_fk_idx;
drop index if exists public.student_invoices_branch_id_fk_idx;
drop index if exists public.student_invoices_created_by_fk_idx;
drop index if exists public.student_payments_branch_id_fk_idx;
drop index if exists public.student_payments_received_by_fk_idx;
drop index if exists public.subjects_stage_id_fk_idx;
drop index if exists public.timetable_entries_academic_year_id_fk_idx;
drop index if exists public.timetable_entries_branch_id_fk_idx;
drop index if exists public.timetable_entries_created_by_fk_idx;
drop index if exists public.timetable_entries_subject_id_fk_idx;
drop index if exists public.timetable_rooms_created_by_fk_idx;
drop index if exists public.user_roles_membership_id_fk_idx;
drop index if exists public.user_roles_role_id_fk_idx;

drop policy if exists finance_number_sequences_deny_all
  on public.finance_number_sequences;

do $$
begin
  if exists (select 1 from pg_policies
             where schemaname = 'public'
               and tablename = 'finance_number_sequences') then
    raise exception 'ROLLBACK_VERIFY_FAILED: finance_number_sequences policy still exists';
  end if;
end $$;

commit;

select 'ROLLBACK_ADVISORS150000_OK' as rollback_marker;

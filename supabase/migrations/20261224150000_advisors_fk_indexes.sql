-- =====================================================================
-- MADRASTI · wave307 team A · Advisors corrective (2026-12-24)
-- Live Advisors re-measure after the 20 canonical migrations:
--   security    113 = 112 WARN authenticated_security_definer_
--               function_executable (by design: guarded RPC surface,
--               anon execute = 0; documented exception, not closed
--               here) + 1 INFO rls_enabled_no_policy
--               (finance_number_sequences).
--   performance 143 INFO = 65 unindexed_foreign_keys + 78
--               unused_index (zero-traffic artifact pre-launch;
--               designed indexes are NOT dropped).
-- This migration closes the two structural classes:
--   1. one covering index per unindexed FK (65). All but one are
--      composite tenant FKs (organization_id, <ref>); the index
--      column order matches the FK order so parent deletes/updates
--      and tenant-scoped joins use an index instead of a seq scan.
--   2. an explicit deny-all RLS policy on the internal counter
--      table finance_number_sequences (no grants to anon/
--      authenticated already; the policy keeps deny-all true even
--      if a grant is ever added by mistake). Access stays through
--      SECURITY DEFINER finance functions / service_role only.
--   3. migration-history hygiene: the live history holds the
--      20261224100000_f345_corrective entry twice (versions
--      20261224110649 and 20261224110703, byte-identical statement
--      md5 873ff3633efd85e152d56d1443ceda31, 26746 chars). The
--      canonical file exists once; deleting the second identical
--      history row (only when the first is present) restores
--      21 canonical migrations = 21 history entries after this
--      migration. No schema/data effect; guarded no-op on a fresh
--      project where supabase_migrations or the row is absent.
-- Idempotent: create index if not exists, drop policy if exists
-- before create, history delete matches the exact duplicate only.
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

create index if not exists attendance_corrections_corrected_by_fk_idx
  on public.attendance_corrections (organization_id, corrected_by);  -- FK attendance_corrections_organization_id_corrected_by_fkey
create index if not exists attendance_corrections_record_id_fk_idx
  on public.attendance_corrections (organization_id, record_id);  -- FK attendance_corrections_organization_id_record_id_fkey
create index if not exists attendance_corrections_student_id_fk_idx
  on public.attendance_corrections (organization_id, student_id);  -- FK attendance_corrections_organization_id_student_id_fkey
create index if not exists attendance_records_enrollment_id_fk_idx
  on public.attendance_records (organization_id, enrollment_id);  -- FK attendance_records_organization_id_enrollment_id_fkey
create index if not exists attendance_records_marked_by_fk_idx
  on public.attendance_records (organization_id, marked_by);  -- FK attendance_records_organization_id_marked_by_fkey
create index if not exists attendance_sessions_academic_term_id_fk_idx
  on public.attendance_sessions (organization_id, academic_term_id);  -- FK attendance_sessions_organization_id_academic_term_id_fkey
create index if not exists attendance_sessions_academic_year_id_fk_idx
  on public.attendance_sessions (organization_id, academic_year_id);  -- FK attendance_sessions_organization_id_academic_year_id_fkey
create index if not exists attendance_sessions_approved_by_fk_idx
  on public.attendance_sessions (organization_id, approved_by);  -- FK attendance_sessions_organization_id_approved_by_fkey
create index if not exists attendance_sessions_branch_id_fk_idx
  on public.attendance_sessions (organization_id, branch_id);  -- FK attendance_sessions_organization_id_branch_id_fkey
create index if not exists attendance_sessions_closed_by_fk_idx
  on public.attendance_sessions (organization_id, closed_by);  -- FK attendance_sessions_organization_id_closed_by_fkey
create index if not exists attendance_sessions_opened_by_fk_idx
  on public.attendance_sessions (organization_id, opened_by);  -- FK attendance_sessions_organization_id_opened_by_fkey
create index if not exists attendance_sessions_reopened_by_fk_idx
  on public.attendance_sessions (organization_id, reopened_by);  -- FK attendance_sessions_organization_id_reopened_by_fkey
create index if not exists attendance_sessions_subject_id_fk_idx
  on public.attendance_sessions (organization_id, subject_id);  -- FK attendance_sessions_organization_id_subject_id_fkey
create index if not exists attendance_sessions_teacher_staff_id_fk_idx
  on public.attendance_sessions (organization_id, teacher_staff_id);  -- FK attendance_sessions_organization_id_teacher_staff_id_fkey
create index if not exists class_sections_branch_id_fk_idx
  on public.class_sections (organization_id, branch_id);  -- FK class_sections_organization_id_branch_id_fkey
create index if not exists class_sections_grade_level_id_fk_idx
  on public.class_sections (organization_id, grade_level_id);  -- FK class_sections_organization_id_grade_level_id_fkey
create index if not exists class_sections_homeroom_staff_id_fk_idx
  on public.class_sections (organization_id, homeroom_staff_id);  -- FK class_sections_organization_id_homeroom_staff_id_fkey
create index if not exists enrollments_academic_term_id_fk_idx
  on public.enrollments (organization_id, academic_term_id);  -- FK enrollments_organization_id_academic_term_id_fkey
create index if not exists enrollments_branch_id_fk_idx
  on public.enrollments (organization_id, branch_id);  -- FK enrollments_organization_id_branch_id_fkey
create index if not exists fee_items_academic_year_id_fk_idx
  on public.fee_items (organization_id, academic_year_id);  -- FK fee_items_organization_id_academic_year_id_fkey
create index if not exists fee_items_branch_id_fk_idx
  on public.fee_items (organization_id, branch_id);  -- FK fee_items_organization_id_branch_id_fkey
create index if not exists fee_items_created_by_fk_idx
  on public.fee_items (organization_id, created_by);  -- FK fee_items_organization_id_created_by_fkey
create index if not exists fee_items_grade_level_id_fk_idx
  on public.fee_items (organization_id, grade_level_id);  -- FK fee_items_organization_id_grade_level_id_fkey
create index if not exists finance_corrections_actor_id_fk_idx
  on public.finance_corrections (organization_id, actor_id);  -- FK finance_corrections_organization_id_actor_id_fkey
create index if not exists finance_corrections_branch_id_fk_idx
  on public.finance_corrections (organization_id, branch_id);  -- FK finance_corrections_organization_id_branch_id_fkey
create index if not exists grade_assessments_academic_term_id_fk_idx
  on public.grade_assessments (organization_id, academic_term_id);  -- FK grade_assessments_organization_id_academic_term_id_fkey
create index if not exists grade_assessments_academic_year_id_fk_idx
  on public.grade_assessments (organization_id, academic_year_id);  -- FK grade_assessments_organization_id_academic_year_id_fkey
create index if not exists grade_assessments_approved_by_fk_idx
  on public.grade_assessments (organization_id, approved_by);  -- FK grade_assessments_organization_id_approved_by_fkey
create index if not exists grade_assessments_archived_by_fk_idx
  on public.grade_assessments (organization_id, archived_by);  -- FK grade_assessments_organization_id_archived_by_fkey
create index if not exists grade_assessments_branch_id_fk_idx
  on public.grade_assessments (organization_id, branch_id);  -- FK grade_assessments_organization_id_branch_id_fkey
create index if not exists grade_assessments_closed_by_fk_idx
  on public.grade_assessments (organization_id, closed_by);  -- FK grade_assessments_organization_id_closed_by_fkey
create index if not exists grade_assessments_created_by_fk_idx
  on public.grade_assessments (organization_id, created_by);  -- FK grade_assessments_organization_id_created_by_fkey
create index if not exists grade_assessments_published_by_fk_idx
  on public.grade_assessments (organization_id, published_by);  -- FK grade_assessments_organization_id_published_by_fkey
create index if not exists grade_assessments_reopened_by_fk_idx
  on public.grade_assessments (organization_id, reopened_by);  -- FK grade_assessments_organization_id_reopened_by_fkey
create index if not exists grade_assessments_subject_id_fk_idx
  on public.grade_assessments (organization_id, subject_id);  -- FK grade_assessments_organization_id_subject_id_fkey
create index if not exists grade_assessments_teacher_staff_id_fk_idx
  on public.grade_assessments (organization_id, teacher_staff_id);  -- FK grade_assessments_organization_id_teacher_staff_id_fkey
create index if not exists grade_corrections_corrected_by_fk_idx
  on public.grade_corrections (organization_id, corrected_by);  -- FK grade_corrections_organization_id_corrected_by_fkey
create index if not exists grade_corrections_score_id_fk_idx
  on public.grade_corrections (organization_id, score_id);  -- FK grade_corrections_organization_id_score_id_fkey
create index if not exists grade_corrections_student_id_fk_idx
  on public.grade_corrections (organization_id, student_id);  -- FK grade_corrections_organization_id_student_id_fkey
create index if not exists grade_scores_enrollment_id_fk_idx
  on public.grade_scores (organization_id, enrollment_id);  -- FK grade_scores_organization_id_enrollment_id_fkey
create index if not exists grade_scores_marked_by_fk_idx
  on public.grade_scores (organization_id, marked_by);  -- FK grade_scores_organization_id_marked_by_fkey
create index if not exists invoice_lines_fee_item_id_fk_idx
  on public.invoice_lines (organization_id, fee_item_id);  -- FK invoice_lines_organization_id_fee_item_id_fkey
create index if not exists notifications_created_by_fk_idx
  on public.notifications (organization_id, created_by);  -- FK notifications_organization_id_created_by_fkey
create index if not exists notifications_recipient_role_id_fk_idx
  on public.notifications (organization_id, recipient_role_id);  -- FK notifications_organization_id_recipient_role_id_fkey
create index if not exists notifications_required_permission_fk_idx
  on public.notifications (required_permission);  -- FK notifications_required_permission_fkey
create index if not exists payment_allocations_installment_id_fk_idx
  on public.payment_allocations (organization_id, installment_id);  -- FK payment_allocations_organization_id_installment_id_fkey
create index if not exists staff_members_department_id_fk_idx
  on public.staff_members (organization_id, department_id);  -- FK staff_members_organization_id_department_id_fkey
create index if not exists staff_members_position_id_fk_idx
  on public.staff_members (organization_id, position_id);  -- FK staff_members_organization_id_position_id_fkey
create index if not exists student_discounts_academic_year_id_fk_idx
  on public.student_discounts (organization_id, academic_year_id);  -- FK student_discounts_organization_id_academic_year_id_fkey
create index if not exists student_discounts_branch_id_fk_idx
  on public.student_discounts (organization_id, branch_id);  -- FK student_discounts_organization_id_branch_id_fkey
create index if not exists student_discounts_created_by_fk_idx
  on public.student_discounts (organization_id, created_by);  -- FK student_discounts_organization_id_created_by_fkey
create index if not exists student_invoices_academic_term_id_fk_idx
  on public.student_invoices (organization_id, academic_term_id);  -- FK student_invoices_organization_id_academic_term_id_fkey
create index if not exists student_invoices_academic_year_id_fk_idx
  on public.student_invoices (organization_id, academic_year_id);  -- FK student_invoices_organization_id_academic_year_id_fkey
create index if not exists student_invoices_branch_id_fk_idx
  on public.student_invoices (organization_id, branch_id);  -- FK student_invoices_organization_id_branch_id_fkey
create index if not exists student_invoices_created_by_fk_idx
  on public.student_invoices (organization_id, created_by);  -- FK student_invoices_organization_id_created_by_fkey
create index if not exists student_payments_branch_id_fk_idx
  on public.student_payments (organization_id, branch_id);  -- FK student_payments_organization_id_branch_id_fkey
create index if not exists student_payments_received_by_fk_idx
  on public.student_payments (organization_id, received_by);  -- FK student_payments_organization_id_received_by_fkey
create index if not exists subjects_stage_id_fk_idx
  on public.subjects (organization_id, stage_id);  -- FK subjects_organization_id_stage_id_fkey
create index if not exists timetable_entries_academic_year_id_fk_idx
  on public.timetable_entries (organization_id, academic_year_id);  -- FK timetable_entries_organization_id_academic_year_id_fkey
create index if not exists timetable_entries_branch_id_fk_idx
  on public.timetable_entries (organization_id, branch_id);  -- FK timetable_entries_organization_id_branch_id_fkey
create index if not exists timetable_entries_created_by_fk_idx
  on public.timetable_entries (organization_id, created_by);  -- FK timetable_entries_organization_id_created_by_fkey
create index if not exists timetable_entries_subject_id_fk_idx
  on public.timetable_entries (organization_id, subject_id);  -- FK timetable_entries_organization_id_subject_id_fkey
create index if not exists timetable_rooms_created_by_fk_idx
  on public.timetable_rooms (organization_id, created_by);  -- FK timetable_rooms_organization_id_created_by_fkey
create index if not exists user_roles_membership_id_fk_idx
  on public.user_roles (organization_id, membership_id);  -- FK user_roles_organization_id_membership_id_fkey
create index if not exists user_roles_role_id_fk_idx
  on public.user_roles (organization_id, role_id);  -- FK user_roles_organization_id_role_id_fkey

drop policy if exists finance_number_sequences_deny_all
  on public.finance_number_sequences;
create policy finance_number_sequences_deny_all
  on public.finance_number_sequences
  for all to anon, authenticated
  using (false)
  with check (false);

do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null
     and exists (select 1 from information_schema.columns
                 where table_schema = 'supabase_migrations'
                   and table_name = 'schema_migrations'
                   and column_name = 'name') then
    execute $q$
      delete from supabase_migrations.schema_migrations dup
      where dup.version = '20261224110703'
        and dup.name = '20261224100000_f345_corrective'
        and exists (
          select 1 from supabase_migrations.schema_migrations keep
          where keep.version = '20261224110649'
            and keep.name = '20261224100000_f345_corrective'
        )
    $q$;
  end if;
end $$;

commit;

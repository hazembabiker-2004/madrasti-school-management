-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · reports140000 · g31-05
-- Reverts migration 20261224140000 by dropping
-- export_advanced_report and restoring the exact pre-140000
-- advanced_report definition (the 090000 body, without the
-- 5-distinct-scored-students privacy threshold (A-D1) on
-- average/lowest/highest and without the branch-deny
-- fail-closed all-branches export guard (A-D2)).
-- Numbered 20 anticipating the 130000 digit-scripts corrective as
-- rollback 19; strict reverse order: roll back any later migration
-- first. Clients calling export_advanced_report (the reports CSV
-- button) must be rolled back with this script.
-- NOT a casual down-migration: after real data exists, recovery is
-- a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md).
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'reports140000';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_REPORTS_PRIVACY_EXPORT_FINDINGS';
-- This rollback reopens g31-05 (incl. A-D1/A-D2): small-cohort
-- grade aggregates are exposed again (repeated students count
-- toward any cohort) and reports.export returns to client-only
-- enforcement (a branch deny no longer stops an all-branches
-- export); never expose the result to users.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224140000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'reports140000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''reports140000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_REPORTS_PRIVACY_EXPORT_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224140000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
end $$;

drop function if exists public.export_advanced_report(uuid, text, date, date, uuid);

-- Exact pre-140000 definition (090000), restored verbatim.
create or replace function public.advanced_report(
  _org uuid, _kind text, _from date, _to date, _branch uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _rows jsonb;
begin
  if _kind is null
     or _kind not in ('attendance','grades','finance','admissions') then
    raise exception 'INVALID_REPORT';
  end if;
  if _from is null or _to is null or _to < _from or _to - _from > 1830 then
    raise exception 'INVALID_REPORT_RANGE';
  end if;
  -- Permission before branch existence (F-fix in 080000): no branch
  -- existence oracle for callers without reports.view on that branch.
  if (_branch is not null
        and not public.has_permission(_org, 'reports.view', _branch))
     or (_branch is null
        and not public.has_permission_any(_org, 'reports.view')) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _branch is not null and not exists (
    select 1 from public.branches where id = _branch and organization_id = _org) then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if not public.reports_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  -- The source module must be on too: disabling finance/attendance/
  -- grades/academics must not leave its numbers extractable here.
  if (_kind = 'attendance' and not public.attendance_feature_enabled(_org))
     or (_kind = 'grades' and not public.grades_feature_enabled(_org))
     or (_kind = 'finance' and not public.finance_feature_enabled(_org))
     or (_kind = 'admissions' and not public.academics_feature_enabled(_org)) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;

  if _kind = 'attendance' then
    if not public.has_permission_any(_org, 'attendance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb
                     order by r.branch_name, r.section_name, r.section_id), '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name,
               cs.id as section_id, cs.name as section_name,
               count(*) filter (where ar.status is not null) as marked,
               count(*) filter (where ar.status = 'present') as present,
               count(*) filter (where ar.status = 'absent') as absent,
               count(*) filter (where ar.status = 'late') as late,
               count(*) filter (where ar.status = 'excused') as excused,
               case when count(*) filter (where ar.status is not null) = 0 then null
                    else round(100.0 * count(*) filter (where ar.status in ('present','late'))
                               / count(*) filter (where ar.status is not null), 1)
               end as attendance_pct
          from public.attendance_sessions s
          join public.attendance_records ar
            on ar.session_id = s.id and ar.organization_id = s.organization_id
          join public.class_sections cs
            on cs.id = s.class_section_id and cs.organization_id = s.organization_id
          join public.branches b
            on b.id = s.branch_id and b.organization_id = s.organization_id
         where s.organization_id = _org and s.status in ('closed','approved')
           and s.session_date between _from and _to
           and (_branch is null or s.branch_id = _branch)
           and public.has_permission(_org, 'attendance.view', s.branch_id)
           and public.has_permission(_org, 'reports.view', s.branch_id)
         group by b.id, b.name, cs.id, cs.name
      ) r;
  elsif _kind = 'grades' then
    if not public.has_permission_any(_org, 'grades.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb
                     order by r.branch_name, r.section_name, r.subject_name, r.subject_id),
                    '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name,
               cs.id as section_id, cs.name as section_name,
               sub.id as subject_id, sub.name as subject_name,
               count(distinct a.id) as assessments,
               count(gs.id) filter (where gs.status = 'scored') as scored,
               count(gs.id) filter (where gs.status = 'absent') as absent,
               count(gs.id) filter (where gs.status = 'excused') as excused,
               round(avg(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as average_pct,
               round(min(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as lowest_pct,
               round(max(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as highest_pct
          from public.grade_assessments a
          join public.grade_scores gs
            on gs.assessment_id = a.id and gs.organization_id = a.organization_id
          join public.class_sections cs
            on cs.id = a.class_section_id and cs.organization_id = a.organization_id
          join public.subjects sub
            on sub.id = a.subject_id and sub.organization_id = a.organization_id
          join public.branches b
            on b.id = a.branch_id and b.organization_id = a.organization_id
         where a.organization_id = _org and a.status = 'published'
           and a.assessment_date between _from and _to
           and (_branch is null or a.branch_id = _branch)
           and public.has_permission(_org, 'grades.view', a.branch_id)
           and public.has_permission(_org, 'reports.view', a.branch_id)
         group by b.id, b.name, cs.id, cs.name, sub.id, sub.name
      ) r;
  elsif _kind = 'finance' then
    if not public.has_permission_any(_org, 'finance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.branch_id),
                    '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name,
               (select currency_code from public.organizations where id = _org) as currency_code,
               coalesce(sum(i.total) filter (where i.status in ('issued','partially_paid','paid')), 0) as invoiced_total,
               coalesce(sum(i.discount_total) filter (where i.status in ('issued','partially_paid','paid')), 0) as discount_total,
               coalesce(sum(i.balance) filter (where i.status in ('issued','partially_paid')), 0) as outstanding_total,
               count(*) filter (where i.status in ('issued','partially_paid','paid')) as invoice_count,
               count(*) filter (where i.status = 'paid') as paid_count,
               coalesce((select sum(p.amount) from public.student_payments p
                          where p.organization_id = _org and p.branch_id = b.id
                            and p.status = 'completed'
                            and p.received_on between _from and _to), 0) as collected_total,
               coalesce((select sum(x.amount - x.paid_amount)
                           from public.invoice_installments x
                           join public.student_invoices y
                             on y.id = x.invoice_id and y.organization_id = x.organization_id
                          where x.organization_id = _org and y.branch_id = b.id
                            and x.status in ('pending','partial')
                            and x.due_date < current_date
                            and y.status in ('issued','partially_paid')), 0) as overdue_total
          from public.branches b
          left join public.student_invoices i
            on i.branch_id = b.id and i.organization_id = _org
           and coalesce(i.issued_on, i.created_at::date) between _from and _to
         where b.organization_id = _org and b.status <> 'archived'
           and (_branch is null or b.id = _branch)
           and public.has_permission(_org, 'finance.view', b.id)
           and public.has_permission(_org, 'reports.view', b.id)
         group by b.id, b.name
      ) r;
  else
    if not public.has_permission_any(_org, 'enrollments.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb
                     order by r.branch_name, r.status, r.branch_id), '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name, e.status,
               count(*) as applications,
               count(*) filter (where e.status = 'enrolled') as enrolled
          from public.enrollments e
          join public.branches b
            on b.id = e.branch_id and b.organization_id = e.organization_id
         where e.organization_id = _org
           and e.applied_at::date between _from and _to
           and (_branch is null or e.branch_id = _branch)
           and public.has_permission(_org, 'enrollments.view', e.branch_id)
           and public.has_permission(_org, 'reports.view', e.branch_id)
         group by b.id, b.name, e.status
      ) r;
  end if;
  return jsonb_build_object('kind', _kind, 'from', _from, 'to', _to, 'rows', _rows);
end $$;
revoke execute on function public.advanced_report(uuid, text, date, date, uuid)
  from public, anon;
grant execute on function public.advanced_report(uuid, text, date, date, uuid)
  to authenticated, service_role;

do $$
begin
  if to_regprocedure('public.export_advanced_report(uuid,text,date,date,uuid)') is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: function export_advanced_report still exists';
  end if;
end $$;

commit;

select 'ROLLBACK_REPORTS140000_OK' as rollback_marker;

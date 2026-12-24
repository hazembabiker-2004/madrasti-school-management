-- Reports privacy + export corrective (2026-12-24, g31-05).
-- Closes two findings re-proved on the current tree:
--   1. advanced_report grades rows exposed lowest_pct/highest_pct
--      (and average_pct, which is the same leak) for a section x
--      subject cohort of any size: at scored = 1 those numbers are
--      one identifiable student's result for anyone holding
--      grades.view + reports.view. The three aggregates are now
--      null below a privacy threshold of 5 DISTINCT scored
--      students (count(distinct student_id), not scored rows: one
--      student repeated across assessments must not reach the
--      threshold alone), enforced in SQL because the RPC itself
--      is the surface (a UI-only hide would leave direct RPC
--      callers untouched). Threshold 5 is
--      the Tech Lead decision recorded for g31-05 (g23
--      recommendation, adopted 2026-12-24): small enough that
--      ordinary sections still report, large enough that no single
--      student's score is the min, max or mean. Counts (scored /
--      absent / excused / assessments) stay visible at any size.
--      The client already renders null as an em dash and CSV is
--      built from the same rows, so both inherit the protection.
--   2. reports.export was seeded and granted to roles but enforced
--      only in the client (the CSV button's disabled state):
--      advanced_report required reports.view alone, so a view-only
--      holder could call the RPC directly and build the CSV
--      themselves. export_advanced_report is the export path: it
--      requires reports.export on the requested branch (or
--      organization-wide when no branch is named, i.e. exporting
--      every branch is an organization-wide act; a branch-scoped
--      exporter names their branch). An all-branches export also
--      fails closed when the caller carries an explicit
--      reports.export deny on any branch: the org-wide check
--      alone ignores branch denies, so without this a denied
--      branch would ride along in the all-branches CSV (and a
--      silently filtered CSV would mislabel a partial export as
--      complete); the caller exports branch by branch instead.
--      Only then does it delegate to
--      advanced_report, whose reports.view / source-module /
--      feature gates still apply unchanged. The wrapper is a new
--      function instead of a changed signature so the existing
--      view contract cannot break or turn ambiguous in PostgREST.
--      Execute is granted to authenticated only (revoked from
--      public, anon and service_role): exporting is a signed-in
--      user's act, never an anonymous or server-key shortcut.
-- The advanced_report body below is the 090000 definition verbatim
-- except the three distinct-student-thresholded aggregates. Local only: applying
-- this migration live stays behind the actual-backup gate, like
-- 110000/120000 (docs/launch-checklist.md). No live write here.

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
               -- Privacy threshold (g31-05, Tech Lead decision;
               -- A-D1): below 5 DISTINCT scored students the
               -- mean/min/max would identify individual students
               -- (repeated assessments of fewer students must not
               -- reach the threshold), so all three are null; the
               -- row counts above stay visible as they are.
               case when count(distinct gs.student_id)
                           filter (where gs.status = 'scored') >= 5
                    then round(avg(gs.score / a.max_score * 100)
                               filter (where gs.status = 'scored'), 1)
               end as average_pct,
               case when count(distinct gs.student_id)
                           filter (where gs.status = 'scored') >= 5
                    then round(min(gs.score / a.max_score * 100)
                               filter (where gs.status = 'scored'), 1)
               end as lowest_pct,
               case when count(distinct gs.student_id)
                           filter (where gs.status = 'scored') >= 5
                    then round(max(gs.score / a.max_score * 100)
                               filter (where gs.status = 'scored'), 1)
               end as highest_pct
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

-- Export path for advanced reports (g31-05): reports.export is
-- enforced here, server-side, before delegating to advanced_report.
-- A named branch requires reports.export on that branch; naming no
-- branch exports every branch the caller can view, so it requires
-- organization-wide reports.export (a branch-scoped exporter names
-- their branch instead) AND no explicit reports.export deny on any
-- branch of the organization (A-D2, fail-closed: has_permission
-- with a null branch ignores branch denies by design, so an
-- org-wide holder denied on branch B could otherwise export B
-- inside an all-branches CSV while naming B is refused; refusing
-- the whole all-branches export, rather than silently filtering
-- B's rows out, keeps a partial export from masquerading as a
-- complete one -- the caller exports each allowed branch by name,
-- which still works). Permission is checked before branch
-- existence, mirroring advanced_report: a caller without export on
-- a branch learns nothing about whether that branch exists. All
-- advanced_report gates (reports.view per row, source-module
-- permission and feature, range/kind validation) still apply.
create or replace function public.export_advanced_report(
  _org uuid, _kind text, _from date, _to date, _branch uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if (_branch is not null
        and not public.has_permission(_org, 'reports.export', _branch))
     or (_branch is null
        and (not public.has_permission(_org, 'reports.export')
             or exists (select 1 from public.branches b
                         where b.organization_id = _org
                           and public.permission_denied_for_caller(
                                 _org, 'reports.export', b.id)
                           and not public.has_permission(
                                 _org, 'reports.export', b.id)))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return public.advanced_report(_org, _kind, _from, _to, _branch);
end $$;
revoke execute on function public.export_advanced_report(uuid, text, date, date, uuid)
  from public, anon, service_role;
grant execute on function public.export_advanced_report(uuid, text, date, date, uuid)
  to authenticated;

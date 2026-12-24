-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · serverp1080000 · server P1 corrective
-- Reverts migration 20261224080000. NOT a casual down-migration: after real
-- data exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order: 080000 first.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'serverp1080000';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_SERVER_P1_FINDINGS';
-- This rollback reopens the feature-flag oracle and corrections mutability;
-- never expose the result to users. The four validated constraints stay
-- validated (validation is not undone; phase-06 rollback drops them).
-- send_notification intentionally keeps the 080000 permission-before-feature
-- ordering (strictly safer than the pre-080000 feature-first order); it is
-- the one function not restored to its earlier body.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224080000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'serverp1080000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''serverp1080000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_SERVER_P1_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224080000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
end $$;

drop trigger if exists attendance_corrections_immutable on public.attendance_corrections;
drop trigger if exists grade_corrections_immutable on public.grade_corrections;
drop trigger if exists finance_corrections_immutable on public.finance_corrections;
drop function if exists public.guard_corrections_immutable();


create or replace function public.attendance_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'attendance' and f.enabled)
$$;

create or replace function public.grades_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'grades' and f.enabled)
$$;

create or replace function public.timetable_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'timetable' and f.enabled)
$$;

create or replace function public.finance_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'finance' and f.enabled)
$$;

create or replace function public.notifications_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'notifications' and f.enabled)
$$;

create or replace function public.reports_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'reports' and f.enabled)
$$;

drop function if exists public.feature_enabled_for_caller(uuid, text);

create or replace function public.global_search(
  _org uuid, _q text, _limit integer default 30
) returns table (
  kind text, id uuid, organization_id uuid, branch_id uuid,
  title text, subtitle text, link_path text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _term text; _like text; _cap integer;
begin
  _term := btrim(coalesce(_q, ''));
  if char_length(_term) < 2 then return; end if;
  _like := '%' || replace(replace(replace(_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  _cap := least(greatest(coalesce(_limit, 30), 1), 50);
  return query
    select * from (
      select 'student'::text, s.id, s.organization_id, s.branch_id,
             p.full_name,
             coalesce(b.name, '') || ' · ' || s.status,
             '/org/students'::text
        from public.students s
        join public.persons p
          on p.id = s.person_id and p.organization_id = s.organization_id
        left join public.branches b
          on b.id = s.branch_id and b.organization_id = s.organization_id
       where s.organization_id = _org and s.status <> 'archived'
         and (p.full_name ilike _like or coalesce(p.full_name_en, '') ilike _like)
         and public.has_permission(_org, 'students.view', s.branch_id)
       order by p.full_name limit 10
    ) students
    union all
    select * from (
      select 'staff'::text, st.id, st.organization_id, st.branch_id,
             p.full_name,
             coalesce(st.specialization, st.staff_type) || ' · ' || st.status,
             '/org/staff'::text
        from public.staff_members st
        join public.persons p
          on p.id = st.person_id and p.organization_id = st.organization_id
       where st.organization_id = _org and st.status <> 'archived'
         and (p.full_name ilike _like or coalesce(p.full_name_en, '') ilike _like)
         and (public.has_permission(_org, 'staff.view', st.branch_id)
              or (st.branch_id is null
                  and public.has_permission_any(_org, 'staff.view')))
       order by p.full_name limit 10
    ) staff
    union all
    select * from (
      select 'section'::text, cs.id, cs.organization_id, cs.branch_id,
             cs.name,
             coalesce(g.name, '') || ' · ' || cs.code,
             '/org/academics'::text
        from public.class_sections cs
        left join public.grade_levels g
          on g.id = cs.grade_level_id and g.organization_id = cs.organization_id
       where cs.organization_id = _org and cs.status = 'active'
         and (cs.name ilike _like or cs.code ilike _like)
         and public.has_permission(_org, 'academics.view', cs.branch_id)
       order by cs.name limit 10
    ) sections
    union all
    select * from (
      select 'branch'::text, b.id, b.organization_id, b.id,
             b.name, b.code || ' · ' || b.status, '/org/branches'::text
        from public.branches b
       where b.organization_id = _org and b.status <> 'archived'
         and (b.name ilike _like or b.code ilike _like)
         and public.has_permission(_org, 'branches.view', b.id)
       order by b.name limit 10
    ) branches
    union all
    select * from (
      select 'organization'::text, o.id, o.id, null::uuid,
             o.name, coalesce(o.name_en, o.slug), '/org'::text
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = auth.uid()
         and m.status = 'active'
       where o.status = 'active'
         and (o.name ilike _like or coalesce(o.name_en, '') ilike _like
              or o.slug ilike _like)
       order by o.name limit 10
    ) organizations
    limit _cap;
end $$;

drop function if exists public.normalize_arabic_search(text);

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
  if not public.reports_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _from is null or _to is null or _to < _from or _to - _from > 1830 then
    raise exception 'INVALID_REPORT_RANGE';
  end if;
  if _branch is not null and not exists (
    select 1 from public.branches where id = _branch and organization_id = _org) then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if (_branch is not null
        and not public.has_permission(_org, 'reports.view', _branch))
     or (_branch is null
        and not public.has_permission_any(_org, 'reports.view')) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if _kind = 'attendance' then
    if not public.has_permission_any(_org, 'attendance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.section_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, cs.name as section_name,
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
         group by b.name, cs.name
      ) r;
  elsif _kind = 'grades' then
    if not public.has_permission_any(_org, 'grades.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.section_name, r.subject_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, cs.name as section_name,
               sub.name as subject_name,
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
         group by b.name, cs.name, sub.name
      ) r;
  elsif _kind = 'finance' then
    if not public.has_permission_any(_org, 'finance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name,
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
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.status), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, e.status, count(*) as applications,
               count(*) filter (where e.status = 'enrolled') as enrolled
          from public.enrollments e
          join public.branches b
            on b.id = e.branch_id and b.organization_id = e.organization_id
         where e.organization_id = _org
           and e.applied_at::date between _from and _to
           and (_branch is null or e.branch_id = _branch)
           and public.has_permission(_org, 'enrollments.view', e.branch_id)
           and public.has_permission(_org, 'reports.view', e.branch_id)
         group by b.name, e.status
      ) r;
  end if;
  return jsonb_build_object('kind', _kind, 'from', _from, 'to', _to, 'rows', _rows);
end $$;

create or replace function public.my_notifications(
  _org uuid, _filter text default 'all',
  _limit integer default 50, _offset integer default 0
) returns table (
  id uuid, organization_id uuid, branch_id uuid, audience text, kind text,
  severity text, title_ar text, title_en text, body_ar text, body_en text,
  entity_type text, entity_id uuid, link_path text,
  read_at timestamptz, archived_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _me uuid;
begin
  _me := public.current_membership(_org);
  if _me is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _filter is null or _filter not in ('all','unread','read','archived') then
    raise exception 'INVALID_NOTIFICATION_FILTER';
  end if;
  return query
    select n.id, n.organization_id, n.branch_id, n.audience, n.kind,
           n.severity, n.title_ar, n.title_en, n.body_ar, n.body_en,
           n.entity_type, n.entity_id, n.link_path,
           r.read_at, r.archived_at, n.created_at
      from public.notifications n
      left join public.notification_reads r
        on r.notification_id = n.id and r.membership_id = _me
     where n.organization_id = _org
       and public.notification_visible(n)
       and case _filter
             when 'unread' then r.read_at is null and r.archived_at is null
             when 'read' then r.read_at is not null and r.archived_at is null
             when 'archived' then r.archived_at is not null
             else r.archived_at is null
           end
     order by n.created_at desc
     limit least(greatest(coalesce(_limit, 50), 1), 200)
     offset greatest(coalesce(_offset, 0), 0);
end $$;

commit;

select 'ROLLBACK_SERVERP1080000_OK' as rollback_marker;

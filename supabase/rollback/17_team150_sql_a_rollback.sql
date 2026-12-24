-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · team150sqla110000
-- Reverts migration 20261224110000 by restoring the exact pre-110000
-- definitions of enforce_plan_limits, platform_dashboard_stats,
-- sanitize_metadata, open_attendance_session and guard_enrollment,
-- the phase-07 student_guardians insert/update policies, and by
-- dropping the year/term transition guards, the sanitize helper and
-- the named enrolled-section constraint. NOT a casual down-migration:
-- after real data exists, recovery is a FORWARD FIX or restore from
-- a verified backup (supabase/rollback/README.md). Strict reverse
-- order. One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'team150sqla110000';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_TEAM150_SQL_A_FINDINGS';
-- This rollback reopens BE-G2-01/05/07/09, BE-G3-08/09, V-02 (the
-- metadata allowlist), V-06/V-07 (lifecycle locks, archived-term
-- shadowing, frozen closed dates) and the DB halves of
-- FE-G3-10/FE-G2-02; never expose the result to users.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224110000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'team150sqla110000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''team150sqla110000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_TEAM150_SQL_A_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224110000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
end $$;

create or replace function public.enforce_plan_limits() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _max integer; _count integer; _found boolean;
begin
  perform 1 from public.organizations where id = new.organization_id for update;
  if tg_table_name = 'branches' then
    if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
    select coalesce(s.max_branches_override, p.max_branches), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id and s.status in ('trialing','active','past_due');
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.branches where organization_id = new.organization_id and status = 'active' and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_BRANCHES_REACHED'; end if;
  else
    if new.status not in ('invited','active') or (tg_op = 'UPDATE' and old.status in ('invited','active')) then return new; end if;
    select coalesce(s.max_users_override, p.max_users), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id and s.status in ('trialing','active','past_due');
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.organization_memberships
     where organization_id = new.organization_id and status in ('invited','active') and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_USERS_REACHED'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.enforce_plan_limits() from public, anon, authenticated;

create or replace function public.platform_dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.has_platform_permission('platform.organizations.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'total_organizations', (select count(*) from public.organizations),
    'active_organizations', (select count(*) from public.organizations where status = 'active'),
    'suspended_organizations', (select count(*) from public.organizations where status = 'suspended'),
    'archived_organizations', (select count(*) from public.organizations where status = 'archived'),
    'active_subscriptions', (select count(*) from public.subscriptions where status in ('active','trialing')),
    'expiring_subscriptions', (select count(*) from public.subscriptions
        where status in ('active','trialing') and period_end <= current_date + 30),
    'total_users', (select count(*) from public.user_accounts),
    'growth', (
      select jsonb_agg(jsonb_build_object('month', to_char(g.m, 'YYYY-MM'), 'count',
               (select count(*) from public.organizations o where date_trunc('month', o.created_at) = g.m)) order by g.m)
      from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') as g(m))
  );
end $$;

create or replace function public.sanitize_metadata(_v jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select case jsonb_typeof(_v)
    when 'object' then coalesce((
      select jsonb_object_agg(k, public.sanitize_metadata(v))
      from jsonb_each(_v) as e(k, v)
      where k !~* '(password|passwd|token|secret|otp|pin|email|phone|national|iban|card)'),
      '{}'::jsonb)
    when 'array' then coalesce((
      select jsonb_agg(public.sanitize_metadata(e))
      from jsonb_array_elements(_v) as e), '[]'::jsonb)
    when 'string' then
      case when (_v #>> '{}') ~* '[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+'
             or (_v #>> '{}') ~ '^\+?[0-9][0-9 ()-]{6,19}$'
           then to_jsonb('[redacted]'::text) else _v end
    else _v end
$$;
revoke execute on function public.sanitize_metadata(jsonb) from public, anon, authenticated;
drop function if exists public.sanitize_metadata_at(jsonb, text);

drop policy if exists student_guardians_insert on public.student_guardians;
create policy student_guardians_insert on public.student_guardians for insert to authenticated
  with check (exists (select 1 from public.students s
                       where s.id = student_id and s.organization_id = organization_id
                         and public.has_permission(organization_id, 'students.manage', s.branch_id)));
drop policy if exists student_guardians_update on public.student_guardians;
create policy student_guardians_update on public.student_guardians for update to authenticated
  using (exists (select 1 from public.students s
                  where s.id = student_id and s.organization_id = organization_id
                    and public.has_permission(organization_id, 'students.manage', s.branch_id)))
  with check (exists (select 1 from public.students s
                       where s.id = student_id and s.organization_id = organization_id
                         and public.has_permission(organization_id, 'students.manage', s.branch_id)));

do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'academic_years_guard_transition'
               and tgrelid = 'public.academic_years'::regclass and not tgisinternal) then
    execute 'drop trigger academic_years_guard_transition on public.academic_years';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'academic_terms_guard_transition'
               and tgrelid = 'public.academic_terms'::regclass and not tgisinternal) then
    execute 'drop trigger academic_terms_guard_transition on public.academic_terms';
  end if;
end $$;
drop function if exists public.guard_academic_year_transition();
drop function if exists public.guard_academic_term_transition();

create or replace function public.open_attendance_session(
  _org uuid, _section uuid, _date date,
  _type text default 'daily', _period integer default null,
  _subject uuid default null, _teacher uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _sec public.class_sections;
  _year public.academic_years;
  _term uuid;
  _session uuid;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into _sec from public.class_sections
   where id = _section and organization_id = _org;
  if not found then raise exception 'SECTION_NOT_FOUND'; end if;
  if not public.can_attendance(_org, _sec.branch_id, _section, 'attendance.record') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _sec.status <> 'active' then raise exception 'SECTION_INACTIVE'; end if;
  if _type not in ('daily','period')
     or (_type = 'daily') <> (_period is null)
     or (_period is not null and (_period < 1 or _period > 12))
     or (_type = 'period' and (_subject is null or _teacher is null)) then
    raise exception 'INVALID_SESSION';
  end if;
  if _date is null or _date > current_date + 1 then raise exception 'INVALID_SESSION_DATE'; end if;
  -- A8: backfill beyond 31 days needs the approve permission.
  if _date < current_date - 31
     and not public.has_permission(_org, 'attendance.approve', _sec.branch_id) then
    raise exception 'INVALID_SESSION_DATE';
  end if;
  if not exists (select 1 from public.branches b
                  where b.id = _sec.branch_id and b.organization_id = _org
                    and b.status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  select * into _year from public.academic_years
   where id = _sec.academic_year_id and organization_id = _org;
  if _year.status <> 'active' then raise exception 'ACADEMIC_YEAR_INACTIVE'; end if;
  if _date < _year.starts_on or _date > _year.ends_on then
    raise exception 'SESSION_OUTSIDE_YEAR';
  end if;
  select id into _term from public.academic_terms
   where organization_id = _org and academic_year_id = _year.id
     and _date between starts_on and ends_on
   order by sort_order limit 1;
  if _subject is not null and not exists (
    select 1 from public.subjects s
     where s.id = _subject and s.organization_id = _org and s.status = 'active'
       and (s.grade_level_id is null or s.grade_level_id = _sec.grade_level_id)) then
    raise exception 'SUBJECT_NOT_FOUND';
  end if;
  if _teacher is not null and not exists (
    select 1 from public.staff_members sm
     where sm.id = _teacher and sm.organization_id = _org and sm.status = 'active'
       and (sm.branch_id is null or sm.branch_id = _sec.branch_id)) then
    raise exception 'TEACHER_NOT_FOUND';
  end if;

  -- A2: lock the existing row so a concurrent close/approve cannot race
  -- the roster refresh below.
  select id into _session from public.attendance_sessions
   where organization_id = _org and class_section_id = _section
     and session_date = _date and session_type = _type
     and coalesce(period_number, 0) = coalesce(_period, 0)
   for update;
  if _session is not null then
    -- A9: refreshing an open sheet updates subject/teacher when provided.
    update public.attendance_sessions
       set subject_id = coalesce(_subject, subject_id),
           teacher_staff_id = coalesce(_teacher, teacher_staff_id)
     where id = _session and status = 'open';
    -- A4: fetching an open session refreshes the roster snapshot with
    -- students enrolled since it was opened.
    perform public.refresh_attendance_roster(_session);
    return _session;
  end if;

  -- A2: two concurrent opens: the loser gets the winner's session
  -- (idempotent) instead of a unique-violation error.
  insert into public.attendance_sessions
    (organization_id, branch_id, class_section_id, academic_year_id, academic_term_id,
     session_date, session_type, period_number, subject_id, teacher_staff_id, opened_by)
  values (_org, _sec.branch_id, _section, _year.id, _term,
          _date, _type, _period, _subject, _teacher, _membership)
  on conflict (organization_id, class_section_id, session_date, session_type,
               coalesce(period_number, 0)) do nothing
  returning id into _session;
  if _session is null then
    select id into _session from public.attendance_sessions
     where organization_id = _org and class_section_id = _section
       and session_date = _date and session_type = _type
       and coalesce(period_number, 0) = coalesce(_period, 0)
     for update;
  end if;

  perform public.refresh_attendance_roster(_session);
  return _session;
end $$;
revoke execute on function public.open_attendance_session(uuid, uuid, date, text, integer, uuid, uuid) from public, anon;
grant execute on function public.open_attendance_session(uuid, uuid, date, text, integer, uuid, uuid) to authenticated, service_role;

create or replace function public.guard_enrollment() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _section public.class_sections;
  _student public.students;
  _term public.academic_terms;
  _year_status text;
  _branch_status text;
  _max integer;
  _count integer;
  _found boolean;
  _becoming_enrolled boolean;
begin
  select * into _student from public.students
   where id = new.student_id and organization_id = new.organization_id;
  if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
  if new.branch_id <> _student.branch_id then raise exception 'ENROLLMENT_BRANCH_MISMATCH'; end if;

  if new.academic_term_id is not null then
    select * into _term from public.academic_terms
     where id = new.academic_term_id and organization_id = new.organization_id;
    if not found or _term.academic_year_id <> new.academic_year_id then
      raise exception 'TERM_YEAR_MISMATCH';
    end if;
  end if;

  if new.class_section_id is not null then
    select * into _section from public.class_sections
     where id = new.class_section_id and organization_id = new.organization_id
     for update;
    if not found then raise exception 'SECTION_NOT_FOUND'; end if;
    if _section.academic_year_id <> new.academic_year_id
       or _section.branch_id <> new.branch_id then
      raise exception 'SECTION_MISMATCH';
    end if;
    if new.status = 'enrolled' and _section.status <> 'active' then
      raise exception 'SECTION_INACTIVE';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status <> old.status then
    if not (
      (old.status = 'applied'    and new.status in ('accepted','waitlisted','rejected','withdrawn')) or
      (old.status = 'waitlisted' and new.status in ('accepted','rejected','withdrawn')) or
      (old.status = 'accepted'   and new.status in ('enrolled','waitlisted','rejected','withdrawn')) or
      (old.status = 'enrolled'   and new.status in ('withdrawn','completed'))
    ) then
      raise exception 'INVALID_ENROLLMENT_TRANSITION';
    end if;
    if new.status in ('accepted','waitlisted','rejected') then
      new.decided_at := coalesce(new.decided_at, now());
    end if;
    if new.status = 'enrolled' then
      new.enrolled_at := coalesce(new.enrolled_at, now());
    end if;
  end if;

  _becoming_enrolled := new.status = 'enrolled'
    and (tg_op = 'INSERT' or old.status <> 'enrolled');

  -- F5: a live enrollment needs a live year/term/branch and a student who
  -- can still enroll; graduated/archived students never re-enter silently.
  if new.status in ('applied','accepted','waitlisted','enrolled')
     and (tg_op = 'INSERT' or new.status is distinct from old.status
          or new.class_section_id is distinct from old.class_section_id) then
    select status into _year_status from public.academic_years
     where id = new.academic_year_id and organization_id = new.organization_id;
    if _year_status is null then raise exception 'ACADEMIC_YEAR_NOT_FOUND'; end if;
    if _year_status in ('closed','archived') then raise exception 'ACADEMIC_YEAR_CLOSED'; end if;
    if _term.id is not null and _term.status in ('closed','archived') then
      raise exception 'ACADEMIC_TERM_CLOSED';
    end if;
    select status into _branch_status from public.branches
     where id = new.branch_id and organization_id = new.organization_id;
    if _branch_status is distinct from 'active' then raise exception 'BRANCH_INACTIVE'; end if;
    if _student.status in ('graduated','archived') then raise exception 'STUDENT_NOT_ENROLLABLE'; end if;
  end if;

  -- F3: capacity is re-checked on section transfer too, not only on the
  -- transition into enrolled. The target section row is already locked.
  if new.status = 'enrolled'
     and (_becoming_enrolled
          or (tg_op = 'UPDATE' and new.class_section_id is distinct from old.class_section_id)) then
    select count(*) into _count from public.enrollments
     where class_section_id = new.class_section_id and status = 'enrolled' and id <> new.id;
    if _count >= _section.capacity then raise exception 'SECTION_FULL'; end if;
  end if;

  if _becoming_enrolled then
    perform 1 from public.organizations where id = new.organization_id for update;
    -- F5: the subscription period must be live (past_due: 30-day grace).
    select p.max_students, true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id
       and ((s.status in ('trialing','active') and s.period_end >= current_date)
         or (s.status = 'past_due' and s.period_end >= current_date - 30));
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(distinct student_id) into _count from public.enrollments
     where organization_id = new.organization_id and status = 'enrolled' and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_STUDENTS_REACHED'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_enrollment() from public, anon, authenticated;
alter table public.enrollments
  drop constraint if exists enrollments_enrolled_section_required;

do $$ begin
  if to_regprocedure('public.sanitize_metadata_at(jsonb,text)') is not null
     or to_regprocedure('public.guard_academic_year_transition()') is not null
     or to_regprocedure('public.guard_academic_term_transition()') is not null
     or exists (select 1 from pg_constraint
                 where conname = 'enrollments_enrolled_section_required'
                   and conrelid = 'public.enrollments'::regclass) then
    raise exception 'ROLLBACK_VERIFY_FAILED: team150 SQL A objects remain';
  end if;
end $$;

select 'ROLLBACK_TEAM150SQLA110000_OK' as rollback_marker;
commit;

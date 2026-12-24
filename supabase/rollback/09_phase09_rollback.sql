-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · phase09 · phase09
-- Reverts migration 20261224030000. NOT a casual down-migration: after real data
-- exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order:
-- 070000, 12, 11, 043100, 043000, 10, 09, 08, 07, 06.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'phase09';
-- and, when phase tables/related rows are non-empty, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224030000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _total bigint := 0; _n bigint; _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase09' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase09'' in this session first (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224030000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    null; -- no migration ledger: order guard below still applies
  end if;
  -- Hard order guard when the migration ledger is absent: a later
  -- phase's signature object must already be gone.
  if to_regclass('public.timetable_rooms') is not null or to_regprocedure('public.timetable_rooms') is not null then
    raise exception 'ROLLBACK_OUT_OF_ORDER: phase10 objects still present; roll back later phases first, in reverse order';
  end if;
  if to_regclass('public.grade_corrections') is not null then
    execute 'select count(*) from public.grade_corrections' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.grade_scores') is not null then
    execute 'select count(*) from public.grade_scores' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.grade_assessments') is not null then
    execute 'select count(*) from public.grade_assessments' into _n; _total := _total + _n;
    end if;
  execute $q$select count(*) from public.user_permission_overrides where permission_key in ('grades.view','grades.record','grades.approve','grades.publish','grades.correct')$q$ into _n; _total := _total + _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

-- Policies on phase tables first: some reference phase functions
-- (e.g. notifications_read -> notification_visible), and some phase
-- functions take a phase table's row type, so neither order alone works.
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies
            where schemaname = 'public' and tablename in ('grade_corrections','grade_scores','grade_assessments') loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

do $$ declare r record; begin
  for r in select t.tgname, c.relname from pg_trigger t
            join pg_class c on c.oid = t.tgrelid
            join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and not t.tgisinternal
              and c.relname in ('grade_corrections','grade_scores','grade_assessments') loop
    execute format('drop trigger %I on public.%I', r.tgname, r.relname);
  end loop;
end $$;

-- Drop phase functions by exact catalog signature (no CASCADE).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'approve_grade_assessment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'archive_grade_assessment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_grades' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_read_grades' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'close_grade_assessment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'correct_grade_score' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_grade_assessment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'grade_results' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'grades_feature_enabled' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'grades_other_holder' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_grade_score' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'is_assessment_teacher' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'publish_grade_assessment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'reopen_grade_assessment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_grade_scores' loop
    execute format('drop function %s', r.sig); end loop;
end $$;

-- Child tables first; plain DROP (no CASCADE): an unknown dependent
-- object fails the whole transaction instead of being destroyed.
drop table if exists public.grade_corrections;
drop table if exists public.grade_scores;
drop table if exists public.grade_assessments;

delete from public.role_permissions where permission_key in ('grades.view','grades.record','grades.approve','grades.publish','grades.correct');
delete from public.user_permission_overrides where permission_key in ('grades.view','grades.record','grades.approve','grades.publish','grades.correct');
delete from public.permissions where key in ('grades.view','grades.record','grades.approve','grades.publish','grades.correct');
delete from public.organization_features where feature_key = 'grades';
update public.platform_features set is_available = false where key = 'grades';
-- Plan-package cleanup: remove 'grades' from the seeded plans only;
-- custom plans are operator data and are left untouched.
update public.subscription_plans
   set features = coalesce((select jsonb_agg(v) from jsonb_array_elements_text(features) as v where v <> 'grades'), '[]'::jsonb)
 where code in ('starter', 'growth', 'enterprise') and features ? 'grades';

-- Restore create_organization exactly as the previous migration left it.
create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org uuid; _person uuid; _membership uuid; _owner_role uuid; _r record; _rid uuid;
begin
  if not public.has_platform_permission('platform.organizations.manage')
     or not public.has_platform_permission('platform.organizations.view')
     or not public.has_platform_permission('platform.subscriptions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if lower(btrim(coalesce(_slug, ''))) in
     ('admin','api','app','auth','dashboard','login','logout','org','platform','public','register','settings','setup','support','www') then
    raise exception 'RESERVED_SLUG';
  end if;
  if coalesce(_owner_email, '') !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'INVALID_EMAIL';
  end if;
  if _period_months is null or _period_months < 1 or _period_months > 60 then raise exception 'INVALID_PERIOD'; end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;

  insert into public.organizations (name, name_en, slug, country_code, currency_code, locale, timezone, contact_email, created_by)
  values (btrim(_name), nullif(btrim(coalesce(_name_en, '')), ''), lower(btrim(_slug)), upper(_country), upper(_currency), _locale, _timezone, lower(btrim(_owner_email)), auth.uid())
  returning id into _org;

  insert into public.organization_settings (organization_id) values (_org);
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, created_by)
  values (_org, _plan_id, 'active', current_date, (current_date + make_interval(months => _period_months))::date, auth.uid());
  -- Phase-06 guard: only core or in-plan features start enabled
  -- (attendance included only when the plan carries it).
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true
    from public.platform_features f
    join public.subscription_plans p on p.id = _plan_id
   where f.is_available and (f.is_core or p.features ? f.key);

  for _r in select * from (values
      ('owner', 'مالك المؤسسة', 'Organization owner', true),
      ('admin', 'مدير النظام', 'Administrator', false),
      ('academic_admin', 'مدير الشؤون الأكاديمية', 'Academic administrator', false),
      ('branch_manager', 'مدير فرع', 'Branch manager', false),
      ('registrar', 'مسؤول التسجيل', 'Registrar', false),
      ('teacher', 'معلم', 'Teacher', false),
      ('viewer', 'مطّلع', 'Viewer', false)) as t(key, name_ar, name_en, is_system)
  loop
    insert into public.roles (organization_id, scope, key, name_ar, name_en, is_system, created_by)
    values (_org, 'organization', _r.key, _r.name_ar, _r.name_en, _r.is_system, auth.uid()) returning id into _rid;
    if _r.key = 'owner' then _owner_role := _rid; end if;
    insert into public.role_permissions (role_id, permission_key, organization_id, granted_by)
    select _rid, p.key, _org, auth.uid() from public.permissions p
    where p.scope = 'organization' and (
      _r.key = 'owner'
      or (_r.key = 'admin' and p.key not in ('organizations.manage', 'subscriptions.manage'))
      or (_r.key = 'academic_admin' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','academics.view','academics.manage','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view')));
  end loop;

  insert into public.persons (organization_id, full_name, email, created_by)
  values (_org, btrim(_owner_name), lower(btrim(_owner_email)), auth.uid()) returning id into _person;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_by)
  values (_org, _person, lower(btrim(_owner_email)), 'invited', auth.uid()) returning id into _membership;
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type, assigned_by)
  values (_org, _membership, _owner_role, 'organization', auth.uid());

  insert into public.identifier_schemes (organization_id, name, entity_type, prefix, include_year, sequence_length, created_by)
  values (_org, 'أرقام تسجيل الطلاب', 'student', 'STD', true, 5, auth.uid()),
         (_org, 'أرقام تسجيل الموظفين', 'staff', 'EMP', true, 5, auth.uid());
  return _org;
end $$;
revoke execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) from public, anon;
grant execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) to authenticated, service_role;

do $$
begin
  if to_regclass('public.grade_corrections') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.grade_corrections still exists'; end if;
  if to_regclass('public.grade_scores') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.grade_scores still exists'; end if;
  if to_regclass('public.grade_assessments') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.grade_assessments still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='approve_grade_assessment') then raise exception 'ROLLBACK_VERIFY_FAILED: function approve_grade_assessment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='archive_grade_assessment') then raise exception 'ROLLBACK_VERIFY_FAILED: function archive_grade_assessment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='can_grades') then raise exception 'ROLLBACK_VERIFY_FAILED: function can_grades still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='can_read_grades') then raise exception 'ROLLBACK_VERIFY_FAILED: function can_read_grades still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='close_grade_assessment') then raise exception 'ROLLBACK_VERIFY_FAILED: function close_grade_assessment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='correct_grade_score') then raise exception 'ROLLBACK_VERIFY_FAILED: function correct_grade_score still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='create_grade_assessment') then raise exception 'ROLLBACK_VERIFY_FAILED: function create_grade_assessment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='grade_results') then raise exception 'ROLLBACK_VERIFY_FAILED: function grade_results still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='grades_feature_enabled') then raise exception 'ROLLBACK_VERIFY_FAILED: function grades_feature_enabled still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='grades_other_holder') then raise exception 'ROLLBACK_VERIFY_FAILED: function grades_other_holder still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_grade_score') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_grade_score still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='is_assessment_teacher') then raise exception 'ROLLBACK_VERIFY_FAILED: function is_assessment_teacher still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='publish_grade_assessment') then raise exception 'ROLLBACK_VERIFY_FAILED: function publish_grade_assessment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='reopen_grade_assessment') then raise exception 'ROLLBACK_VERIFY_FAILED: function reopen_grade_assessment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='save_grade_scores') then raise exception 'ROLLBACK_VERIFY_FAILED: function save_grade_scores still exists'; end if;
  null; -- marker selected after verification below
end $$;

commit;

select 'ROLLBACK_PHASE09_OK' as rollback_marker;

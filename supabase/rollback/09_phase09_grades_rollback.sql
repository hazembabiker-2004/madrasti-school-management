-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · Phase 09 · Grades
-- Reverts the schema objects of migration 20261224030000 back to the
-- phase 08 state. This is NOT a down-migration to run casually:
--
-- WARNINGS — READ BEFORE RUNNING
-- * Preferred recovery after real data exists is a FORWARD FIX (a new
--   migration) or restore from a verified backup. See supabase/rollback/
--   README.md. This script is for pre-live / staging / clone use, or a
--   consciously approved data-loss rollback.
-- * Run in strict REVERSE order (11, hardening 043000, 10, 09, 08, 07,
--   then 06). The preflight below refuses if a later migration is recorded
--   as applied, because create_organization is redefined by every phase and
--   reverting out of order silently regresses it.
-- * The script runs in ONE transaction: any failure rolls everything back.
-- * It refuses to delete real data unless the operator explicitly sets, in
--   the same session, BEFORE running this file:
--     set madrasti.rollback_confirm = 'phase09';
--     set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
--   The confirm flag is always required (accident guard). The data-loss
--   flag is required only when phase tables / related rows are non-empty.
-- * It does NOT touch supabase_migrations history. After a successful run,
--   mark the migration reverted (supabase migration repair) per README.
-- * Take a verified backup first. Test on a restored clone before live.
-- * Published results are real academic records: export assessments/scores/
--   corrections before any data-loss rollback; they cannot be recreated.
-- * audit_logs rows written while phase 09 was live are kept.
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

-- ---------------------------------------------------------------- preflight
do $$
declare
  _total bigint := 0;
  _n bigint;
  _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase09' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase09'' in this session first (see header)';
  end if;
  -- Refuse out-of-order rollback when migration history is available.
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224030000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    raise notice 'rollback phase09: no supabase_migrations history table; verify applied state manually';
  end if;
  if to_regclass('public.grade_corrections') is not null then
    execute 'select count(*) from public.grade_corrections' into _n;
    _total := _total + _n;
    raise notice 'rollback phase09: public.grade_corrections rows = %', _n;
  else
    raise notice 'rollback phase09: public.grade_corrections already absent';
  end if;
  if to_regclass('public.grade_scores') is not null then
    execute 'select count(*) from public.grade_scores' into _n;
    _total := _total + _n;
    raise notice 'rollback phase09: public.grade_scores rows = %', _n;
  else
    raise notice 'rollback phase09: public.grade_scores already absent';
  end if;
  if to_regclass('public.grade_assessments') is not null then
    execute 'select count(*) from public.grade_assessments' into _n;
    _total := _total + _n;
    raise notice 'rollback phase09: public.grade_assessments rows = %', _n;
  else
    raise notice 'rollback phase09: public.grade_assessments already absent';
  end if;
  execute $q$select count(*) from public.user_permission_overrides
    where permission_key in ('grades.view', 'grades.record', 'grades.approve', 'grades.publish', 'grades.correct')$q$ into _n;
  _total := _total + _n;
  raise notice 'rollback phase09: user_permission_overrides rows for phase-09 permissions = %', _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
  raise notice 'rollback phase09: preflight passed, rows to delete = %', _total;
end $$;

-- ---------------------------------------------------------------- tables
-- Child tables first; plain DROP (no CASCADE) so an unknown dependent object
-- fails the whole transaction instead of being silently destroyed. Policies,
-- indexes, triggers and grants on these tables drop with them.
drop table if exists public.grade_corrections;
drop table if exists public.grade_scores;
drop table if exists public.grade_assessments;


-- ---------------------------------------------------------------- functions
drop function if exists public.is_assessment_teacher(uuid,uuid);
drop function if exists public.can_grades(uuid,uuid,uuid,text);
drop function if exists public.create_grade_assessment(uuid,uuid,uuid,uuid,text,text,numeric,numeric,date,uuid);
drop function if exists public.save_grade_scores(uuid,jsonb);
drop function if exists public.close_grade_assessment(uuid);
drop function if exists public.approve_grade_assessment(uuid);
drop function if exists public.publish_grade_assessment(uuid);
drop function if exists public.reopen_grade_assessment(uuid);
drop function if exists public.correct_grade_score(uuid,text,text,numeric,text);
drop function if exists public.grade_results(uuid,uuid,uuid);
drop function if exists public.guard_grade_score();

-- ---------------------------------------------------------------- seeds
-- Permission/feature seeds of this phase. role_permissions and overrides are
-- removed first (explicitly, not by cascade, so the intent is auditable).
delete from public.role_permissions where permission_key in ('grades.view', 'grades.record', 'grades.approve', 'grades.publish', 'grades.correct');
delete from public.user_permission_overrides where permission_key in ('grades.view', 'grades.record', 'grades.approve', 'grades.publish', 'grades.correct');
delete from public.permissions where key in ('grades.view', 'grades.record', 'grades.approve', 'grades.publish', 'grades.correct');
delete from public.organization_features where feature_key = 'grades';
-- The platform_features row itself is retained but made unavailable: for
-- phases 08-10 it was inserted by the phase, for phase 07 (academics) it
-- predates it; either way disabling is the reversible, FK-safe compensation.
-- Re-applying the phase migration re-enables it.
update public.platform_features set is_available = false where key = 'grades';

-- ---------------------------------------------------------------- create_organization
-- Restore the exact phase 08 definition (verbatim from its migration,
-- including the #27 plan-features gate `p.features ? f.key`), so
-- new tenants get the starter roles/permissions of phase 08, not this phase.
create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public as $$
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

-- ---------------------------------------------------------------- verification
do $$
declare _bad text;
begin
  select string_agg(tablename, ', ') into _bad from pg_tables
   where schemaname = 'public' and tablename in ('grade_corrections', 'grade_scores', 'grade_assessments');
  if _bad is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: tables still present: %', _bad;
  end if;
  select string_agg(proname, ', ') into _bad from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('is_assessment_teacher', 'can_grades', 'create_grade_assessment', 'save_grade_scores', 'close_grade_assessment', 'approve_grade_assessment', 'publish_grade_assessment', 'reopen_grade_assessment', 'correct_grade_score', 'grade_results', 'guard_grade_score');
  if _bad is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: functions still present: %', _bad;
  end if;
  if exists (select 1 from public.permissions where key in ('grades.view', 'grades.record', 'grades.approve', 'grades.publish', 'grades.correct')) then
    raise exception 'ROLLBACK_VERIFY_FAILED: phase-09 permissions still present';
  end if;
  if exists (select 1 from public.organization_features where feature_key = 'grades') then
    raise exception 'ROLLBACK_VERIFY_FAILED: organization_features for grades still present';
  end if;
  if to_regprocedure('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)') is null then
    raise exception 'ROLLBACK_VERIFY_FAILED: create_organization missing after restore';
  end if;

  if pg_get_functiondef('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)'::regprocedure)
       not like '%p.features ? f.key%' then
    raise exception 'ROLLBACK_VERIFY_FAILED: restored create_organization lost the plan-features gate (#27)';
  end if;
  raise notice 'ROLLBACK_PHASE09_OK';
end $$;

commit;

-- Post-run manual checks (read-only): see README.md "فحوص التحقق".
--   select version from supabase_migrations.schema_migrations order by version;
-- Then mark 20261224030000 reverted via supabase migration repair.

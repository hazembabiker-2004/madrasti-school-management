-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · Phase 07 · School core
-- Reverts the schema objects of migration 20261224010000 back to the
-- phase 06 state. This is NOT a down-migration to run casually:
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
--     set madrasti.rollback_confirm = 'phase07';
--     set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
--   The confirm flag is always required (accident guard). The data-loss
--   flag is required only when phase tables / related rows are non-empty.
-- * It does NOT touch supabase_migrations history. After a successful run,
--   mark the migration reverted (supabase migration repair) per README.
-- * Take a verified backup first. Test on a restored clone before live.
-- * persons rows created for students/staff/guardians survive (not deleted);
--   without students/staff_members they are unlinked and need manual review.
-- * issued_identifiers for students survive; staff-scheme identifiers cascade
--   away with their scheme only under the data-loss flag.
-- * audit_logs/activity_logs rows written while phase 07 was live are kept.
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
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase07' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase07'' in this session first (see header)';
  end if;
  -- Refuse out-of-order rollback when migration history is available.
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224010000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    raise notice 'rollback phase07: no supabase_migrations history table; verify applied state manually';
  end if;
  if to_regclass('public.enrollments') is not null then
    execute 'select count(*) from public.enrollments' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.enrollments rows = %', _n;
  else
    raise notice 'rollback phase07: public.enrollments already absent';
  end if;
  if to_regclass('public.student_guardians') is not null then
    execute 'select count(*) from public.student_guardians' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.student_guardians rows = %', _n;
  else
    raise notice 'rollback phase07: public.student_guardians already absent';
  end if;
  if to_regclass('public.class_sections') is not null then
    execute 'select count(*) from public.class_sections' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.class_sections rows = %', _n;
  else
    raise notice 'rollback phase07: public.class_sections already absent';
  end if;
  if to_regclass('public.staff_members') is not null then
    execute 'select count(*) from public.staff_members' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.staff_members rows = %', _n;
  else
    raise notice 'rollback phase07: public.staff_members already absent';
  end if;
  if to_regclass('public.students') is not null then
    execute 'select count(*) from public.students' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.students rows = %', _n;
  else
    raise notice 'rollback phase07: public.students already absent';
  end if;
  if to_regclass('public.guardians') is not null then
    execute 'select count(*) from public.guardians' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.guardians rows = %', _n;
  else
    raise notice 'rollback phase07: public.guardians already absent';
  end if;
  if to_regclass('public.subjects') is not null then
    execute 'select count(*) from public.subjects' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.subjects rows = %', _n;
  else
    raise notice 'rollback phase07: public.subjects already absent';
  end if;
  if to_regclass('public.grade_levels') is not null then
    execute 'select count(*) from public.grade_levels' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.grade_levels rows = %', _n;
  else
    raise notice 'rollback phase07: public.grade_levels already absent';
  end if;
  if to_regclass('public.education_stages') is not null then
    execute 'select count(*) from public.education_stages' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.education_stages rows = %', _n;
  else
    raise notice 'rollback phase07: public.education_stages already absent';
  end if;
  if to_regclass('public.academic_terms') is not null then
    execute 'select count(*) from public.academic_terms' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.academic_terms rows = %', _n;
  else
    raise notice 'rollback phase07: public.academic_terms already absent';
  end if;
  if to_regclass('public.academic_years') is not null then
    execute 'select count(*) from public.academic_years' into _n;
    _total := _total + _n;
    raise notice 'rollback phase07: public.academic_years rows = %', _n;
  else
    raise notice 'rollback phase07: public.academic_years already absent';
  end if;
  execute $q$select count(*) from public.user_permission_overrides where permission_key in ('academics.view', 'academics.manage', 'students.view', 'students.manage', 'staff.view', 'staff.manage', 'enrollments.view', 'enrollments.manage')$q$ into _n;
  _total := _total + _n;
  raise notice 'rollback phase07: user_permission_overrides rows for phase-07 permissions = %', _n;
  execute $q$select count(*) from public.user_roles ur join public.roles r on r.id = ur.role_id where r.scope = 'organization' and r.key in ('academic_admin','teacher')$q$ into _n;
  _total := _total + _n;
  raise notice 'rollback phase07: user_roles assignments to academic_admin/teacher roles = %', _n;
  execute $q$select count(*) from public.issued_identifiers ii join public.identifier_schemes s on s.id = ii.scheme_id where s.entity_type = 'staff'$q$ into _n;
  _total := _total + _n;
  raise notice 'rollback phase07: issued_identifiers under staff identifier schemes = %', _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
  raise notice 'rollback phase07: preflight passed, rows to delete = %', _total;
end $$;

-- ---------------------------------------------------------------- tables
-- Child tables first; plain DROP (no CASCADE) so an unknown dependent object
-- fails the whole transaction instead of being silently destroyed. Policies,
-- indexes, triggers and grants on these tables drop with them.
drop table if exists public.enrollments;
drop table if exists public.student_guardians;
drop table if exists public.class_sections;
drop table if exists public.staff_members;
drop table if exists public.students;
drop table if exists public.guardians;
drop table if exists public.subjects;
drop table if exists public.grade_levels;
drop table if exists public.education_stages;
drop table if exists public.academic_terms;
drop table if exists public.academic_years;

-- Restore the phase-01 persons policies that phase 07 replaced.
drop policy if exists persons_read on public.persons;
drop policy if exists persons_update on public.persons;
create policy persons_read on public.persons for select to authenticated
  using ((organization_id in (select public.my_org_ids()) and (public.has_permission_any(organization_id, 'users.view')
            or id in (select m.person_id from public.organization_memberships m where m.user_id = (select auth.uid()))))
      or public.has_support_access(organization_id));
create policy persons_update on public.persons for update to authenticated
  using (public.has_permission(organization_id, 'users.update'))
  with check (public.has_permission(organization_id, 'users.update'));
-- ---------------------------------------------------------------- functions
drop function if exists public.create_student(uuid,uuid,text,text,text,date,text,text,text,text,text,text,text,uuid);
drop function if exists public.create_staff_member(uuid,uuid,text,text,text,uuid,uuid,text,text,text,date,text,text,uuid);
drop function if exists public.can_view_school_person(uuid);
drop function if exists public.can_manage_school_person(uuid);
drop function if exists public.guard_term_dates();
drop function if exists public.guard_enrollment();
drop function if exists public.sync_student_status();

-- Starter roles added by phase 07 (assignments were counted in preflight;
-- reaching here with assignments means the data-loss flag was set).
delete from public.user_roles ur
 using public.roles r
 where r.id = ur.role_id and r.scope = 'organization'
   and r.key in ('academic_admin', 'teacher');
delete from public.roles
 where scope = 'organization' and key in ('academic_admin', 'teacher');
-- Staff identifier schemes added by phase 07. Deleting a scheme cascades to
-- its sequences/issued identifiers (counted in preflight). Student schemes
-- predate phase 07 and are kept. Persons created through create_student /
-- create_staff_member are NOT deleted: they remain in public.persons and must
-- be reviewed manually (see README).
delete from public.identifier_schemes where entity_type = 'staff';


-- ---------------------------------------------------------------- seeds
-- Permission/feature seeds of this phase. role_permissions and overrides are
-- removed first (explicitly, not by cascade, so the intent is auditable).
delete from public.role_permissions where permission_key in ('academics.view', 'academics.manage', 'students.view', 'students.manage', 'staff.view', 'staff.manage', 'enrollments.view', 'enrollments.manage');
delete from public.user_permission_overrides where permission_key in ('academics.view', 'academics.manage', 'students.view', 'students.manage', 'staff.view', 'staff.manage', 'enrollments.view', 'enrollments.manage');
delete from public.permissions where key in ('academics.view', 'academics.manage', 'students.view', 'students.manage', 'staff.view', 'staff.manage', 'enrollments.view', 'enrollments.manage');
delete from public.organization_features where feature_key = 'academics';
-- The platform_features row itself is retained but made unavailable: for
-- phases 08-10 it was inserted by the phase, for phase 07 (academics) it
-- predates it; either way disabling is the reversible, FK-safe compensation.
-- Re-applying the phase migration re-enables it.
update public.platform_features set is_available = false where key = 'academics';

-- ---------------------------------------------------------------- create_organization
-- Restore the exact phase 06 definition (verbatim from its migration,
-- including the #27 plan-features gate `p.features ? f.key`), so
-- new tenants get the starter roles/permissions of phase 06, not this phase.
create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public as $$
declare _org uuid; _person uuid; _membership uuid; _owner_role uuid; _r record; _rid uuid;
begin
  -- Creating a tenant also creates its first subscription and owner, so a
  -- partial grant of organizations.manage alone must not be enough.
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

  -- Starter roles, copied into the organization so each tenant can reshape them.
  for _r in select * from (values
      ('owner', 'مالك المؤسسة', 'Organization owner', true),
      ('admin', 'مدير النظام', 'Administrator', false),
      ('branch_manager', 'مدير فرع', 'Branch manager', false),
      ('registrar', 'مسؤول التسجيل', 'Registrar', false),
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
      or (_r.key = 'branch_manager' and p.key in ('organizations.view','branches.view','branches.update','departments.view','users.view','registration.view','registration.generate'))
      or (_r.key = 'registrar' and p.key in ('organizations.view','branches.view','departments.view','users.view','registration.view','registration.generate','registration.import'))
      or (_r.key = 'viewer' and p.key in ('organizations.view','branches.view','departments.view','users.view','roles.view','registration.view','subscriptions.view')));
  end loop;

  insert into public.persons (organization_id, full_name, email, created_by)
  values (_org, btrim(_owner_name), lower(btrim(_owner_email)), auth.uid()) returning id into _person;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_by)
  values (_org, _person, lower(btrim(_owner_email)), 'invited', auth.uid()) returning id into _membership;
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type, assigned_by)
  values (_org, _membership, _owner_role, 'organization', auth.uid());

  insert into public.identifier_schemes (organization_id, name, entity_type, prefix, include_year, sequence_length, created_by)
  values (_org, 'أرقام تسجيل الطلاب', 'student', 'STD', true, 5, auth.uid());
  return _org;
end $$;
revoke execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) from public, anon;
grant execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) to authenticated, service_role;

-- ---------------------------------------------------------------- verification
do $$
declare _bad text;
begin
  select string_agg(tablename, ', ') into _bad from pg_tables
   where schemaname = 'public' and tablename in ('enrollments', 'student_guardians', 'class_sections', 'staff_members', 'students', 'guardians', 'subjects', 'grade_levels', 'education_stages', 'academic_terms', 'academic_years');
  if _bad is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: tables still present: %', _bad;
  end if;
  select string_agg(proname, ', ') into _bad from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('create_student', 'create_staff_member', 'can_view_school_person', 'can_manage_school_person', 'guard_term_dates', 'guard_enrollment', 'sync_student_status');
  if _bad is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: functions still present: %', _bad;
  end if;
  if exists (select 1 from public.permissions where key in ('academics.view', 'academics.manage', 'students.view', 'students.manage', 'staff.view', 'staff.manage', 'enrollments.view', 'enrollments.manage')) then
    raise exception 'ROLLBACK_VERIFY_FAILED: phase-07 permissions still present';
  end if;
  if exists (select 1 from public.organization_features where feature_key = 'academics') then
    raise exception 'ROLLBACK_VERIFY_FAILED: organization_features for academics still present';
  end if;
  if to_regprocedure('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)') is null then
    raise exception 'ROLLBACK_VERIFY_FAILED: create_organization missing after restore';
  end if;

  if pg_get_functiondef('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)'::regprocedure)
       not like '%p.features ? f.key%' then
    raise exception 'ROLLBACK_VERIFY_FAILED: restored create_organization lost the plan-features gate (#27)';
  end if;
  raise notice 'ROLLBACK_PHASE07_OK';
end $$;

commit;

-- Post-run manual checks (read-only): see README.md "فحوص التحقق".
--   select version from supabase_migrations.schema_migrations order by version;
-- Then mark 20261224010000 reverted via supabase migration repair.

-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · phase07 · phase07
-- Reverts migration 20261224010000. NOT a casual down-migration: after real data
-- exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order:
-- 070000, 12, 11, 043100, 043000, 10, 09, 08, 07, 06.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'phase07';
-- and, when phase tables/related rows are non-empty, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224010000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _total bigint := 0; _n bigint; _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase07' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase07'' in this session first (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224010000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    null; -- no migration ledger: order guard below still applies
  end if;
  -- Hard order guard when the migration ledger is absent: a later
  -- phase's signature object must already be gone.
  if to_regclass('public.attendance_sessions') is not null or to_regprocedure('public.attendance_sessions') is not null then
    raise exception 'ROLLBACK_OUT_OF_ORDER: phase08 objects still present; roll back later phases first, in reverse order';
  end if;
  if to_regclass('public.enrollments') is not null then
    execute 'select count(*) from public.enrollments' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.student_guardians') is not null then
    execute 'select count(*) from public.student_guardians' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.class_sections') is not null then
    execute 'select count(*) from public.class_sections' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.staff_members') is not null then
    execute 'select count(*) from public.staff_members' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.students') is not null then
    execute 'select count(*) from public.students' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.guardians') is not null then
    execute 'select count(*) from public.guardians' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.subjects') is not null then
    execute 'select count(*) from public.subjects' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.grade_levels') is not null then
    execute 'select count(*) from public.grade_levels' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.education_stages') is not null then
    execute 'select count(*) from public.education_stages' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.academic_terms') is not null then
    execute 'select count(*) from public.academic_terms' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.academic_years') is not null then
    execute 'select count(*) from public.academic_years' into _n; _total := _total + _n;
    end if;
  execute $q$select count(*) from public.user_permission_overrides where permission_key in ('academics.view','academics.manage','students.view','students.manage','staff.view','staff.manage','enrollments.view','enrollments.manage')$q$ into _n; _total := _total + _n;
  execute $q$select count(*) from public.user_roles ur join public.roles r on r.id = ur.role_id where r.scope='organization' and r.key in ('academic_admin','teacher')$q$ into _n; _total := _total + _n;
  execute $q$select count(*) from public.issued_identifiers ii join public.identifier_schemes s on s.id = ii.scheme_id where s.entity_type = 'staff'$q$ into _n; _total := _total + _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

-- Restore the phase-06 persons policies phase 07 replaced.
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'persons' and policyname = 'persons_read') then
    execute 'drop policy persons_read on public.persons';
  end if;
end $$;
create policy persons_read on public.persons for select to authenticated
  using (public.person_in_caller_scope(organization_id, id, 'users.view')
      or public.has_support_access(organization_id));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'persons' and policyname = 'persons_update') then
    execute 'drop policy persons_update on public.persons';
  end if;
end $$;
create policy persons_update on public.persons for update to authenticated
  using (public.person_in_caller_scope(organization_id, id, 'users.update'))
  with check (public.person_in_caller_scope(organization_id, id, 'users.update'));

-- Policies on phase tables first: some reference phase functions
-- (e.g. notifications_read -> notification_visible), and some phase
-- functions take a phase table's row type, so neither order alone works.
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies
            where schemaname = 'public' and tablename in ('enrollments','student_guardians','class_sections','staff_members','students','guardians','subjects','grade_levels','education_stages','academic_terms','academic_years') loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

do $$ declare r record; begin
  for r in select t.tgname, c.relname from pg_trigger t
            join pg_class c on c.oid = t.tgrelid
            join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and not t.tgisinternal
              and c.relname in ('enrollments','student_guardians','class_sections','staff_members','students','guardians','subjects','grade_levels','education_stages','academic_terms','academic_years') loop
    execute format('drop trigger %I on public.%I', r.tgname, r.relname);
  end loop;
end $$;

-- Drop phase functions by exact catalog signature (no CASCADE).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_manage_school_person' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_view_school_person' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_staff_member' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_student' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_enrollment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_term_dates' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sync_student_status' loop
    execute format('drop function %s', r.sig); end loop;
end $$;

-- Child tables first; plain DROP (no CASCADE): an unknown dependent
-- object fails the whole transaction instead of being destroyed.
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

-- Starter roles added by phase 07 (assignments counted in preflight).
delete from public.user_roles ur using public.roles r
 where r.id = ur.role_id and r.scope = 'organization' and r.key in ('academic_admin', 'teacher');
delete from public.roles where scope = 'organization' and key in ('academic_admin', 'teacher');
-- Staff identifier schemes added by phase 07 (cascades to their issued
-- identifiers, counted in preflight). Persons created through
-- create_student/create_staff_member remain and need manual review.
delete from public.identifier_schemes where entity_type = 'staff';
delete from public.role_permissions where permission_key in ('academics.view','academics.manage','students.view','students.manage','staff.view','staff.manage','enrollments.view','enrollments.manage');
delete from public.user_permission_overrides where permission_key in ('academics.view','academics.manage','students.view','students.manage','staff.view','staff.manage','enrollments.view','enrollments.manage');
delete from public.permissions where key in ('academics.view','academics.manage','students.view','students.manage','staff.view','staff.manage','enrollments.view','enrollments.manage');
delete from public.organization_features where feature_key = 'academics';
update public.platform_features set is_available = false where key = 'academics';
-- Plan-package cleanup: remove 'academics' from the seeded plans only;
-- custom plans are operator data and are left untouched.
update public.subscription_plans
   set features = coalesce((select jsonb_agg(v) from jsonb_array_elements_text(features) as v where v <> 'academics'), '[]'::jsonb)
 where code in ('starter', 'growth', 'enterprise') and features ? 'academics';

-- Restore create_organization exactly as the previous migration left it.
create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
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

do $$
begin
  if to_regclass('public.enrollments') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.enrollments still exists'; end if;
  if to_regclass('public.student_guardians') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.student_guardians still exists'; end if;
  if to_regclass('public.class_sections') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.class_sections still exists'; end if;
  if to_regclass('public.staff_members') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.staff_members still exists'; end if;
  if to_regclass('public.students') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.students still exists'; end if;
  if to_regclass('public.guardians') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.guardians still exists'; end if;
  if to_regclass('public.subjects') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.subjects still exists'; end if;
  if to_regclass('public.grade_levels') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.grade_levels still exists'; end if;
  if to_regclass('public.education_stages') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.education_stages still exists'; end if;
  if to_regclass('public.academic_terms') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.academic_terms still exists'; end if;
  if to_regclass('public.academic_years') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.academic_years still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='can_manage_school_person') then raise exception 'ROLLBACK_VERIFY_FAILED: function can_manage_school_person still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='can_view_school_person') then raise exception 'ROLLBACK_VERIFY_FAILED: function can_view_school_person still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='create_staff_member') then raise exception 'ROLLBACK_VERIFY_FAILED: function create_staff_member still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='create_student') then raise exception 'ROLLBACK_VERIFY_FAILED: function create_student still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_enrollment') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_enrollment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_term_dates') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_term_dates still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='sync_student_status') then raise exception 'ROLLBACK_VERIFY_FAILED: function sync_student_status still exists'; end if;
  null; -- marker selected after verification below
end $$;

commit;

select 'ROLLBACK_PHASE07_OK' as rollback_marker;

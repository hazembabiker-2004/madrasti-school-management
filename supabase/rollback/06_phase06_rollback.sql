-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · phase06 · database security closure
-- Reverts migration 20261223233800. NOT a casual down-migration: after real data
-- exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order:
-- 070000, 12, 11, 043100, 043000, 10, 09, 08, 07, 06.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'phase06';
-- and, when phase tables/related rows are non-empty, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_PHASE06_VULNERABILITIES';
-- This rollback reopens closed findings; never expose the result to users.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261223233800
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _total bigint := 0; _n bigint; _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase06' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase06'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_PHASE06_VULNERABILITIES' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261223233800'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    null; -- no migration ledger: order guard below still applies
  end if;
  -- Hard order guard when the migration ledger is absent: a later
  -- phase's signature object must already be gone.
  if to_regclass('public.academic_years') is not null or to_regprocedure('public.academic_years') is not null then
    raise exception 'ROLLBACK_OUT_OF_ORDER: phase07 objects still present; roll back later phases first, in reverse order';
  end if;

  execute $q$select count(*) from storage.objects where bucket_id = 'org-assets'$q$ into _n; _total := _total + _n;
  execute $q$select count(*) from public.platform_settings where bootstrap_admin_email is not null or setup_completed_at is not null$q$ into _n; _total := _total + _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

-- Restore the phase-01 core functions phase 06 overwrote.
create or replace function public.claim_platform_admin() returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare _uid uuid := auth.uid(); _role uuid;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  lock table public.user_roles in share row exclusive mode;
  if exists (select 1 from public.user_roles where organization_id is null) then
    raise exception 'ALREADY_CLAIMED' using errcode = '42501';
  end if;
  insert into public.user_accounts (id, email) values (_uid, lower(auth.jwt()->>'email')) on conflict (id) do nothing;
  select id into _role from public.roles where scope = 'platform' and key = 'platform_super_admin';
  insert into public.user_roles (user_id, role_id, scope_type, assigned_by) values (_uid, _role, 'platform', _uid);
  return true;
end $$;

create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _uid uuid := auth.uid(); _email text := lower(nullif(auth.jwt()->>'email', '')); _n integer := 0;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(coalesce(_email, ''), '@', 1))
  on conflict (id) do update set last_seen_at = now();
  if _email is null then return 0; end if;
  update public.organization_memberships m
     set user_id = _uid, status = 'active', activated_at = now()
   where m.status = 'invited' and m.user_id is null and lower(m.invite_email) = _email
     and not exists (select 1 from public.organization_memberships x
                     where x.organization_id = m.organization_id and x.user_id = _uid);
  get diagnostics _n = row_count;
  return _n;
end $$;

create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org uuid; _person uuid; _membership uuid; _owner_role uuid; _r record; _rid uuid;
begin
  if not public.has_platform_permission('platform.organizations.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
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
  select _org, f.key, true from public.platform_features f where f.is_available;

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

create or replace function public.platform_set_organization_status(_org uuid, _status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.has_platform_permission('platform.organizations.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _status not in ('active','suspended','archived') then raise exception 'INVALID_STATUS'; end if;
  update public.organizations
     set status = _status, archived_at = case when _status = 'archived' then now() else null end
   where id = _org;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;

create or replace function public.platform_assign_subscription(
  _org uuid, _plan_id uuid, _status text, _period_end date,
  _max_branches integer default null, _max_users integer default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if not public.has_platform_permission('platform.subscriptions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _status not in ('trialing','active','past_due') then raise exception 'INVALID_STATUS'; end if;
  if _period_end < current_date then raise exception 'INVALID_PERIOD'; end if;
  if not exists (select 1 from public.organizations where id = _org) then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;
  update public.subscriptions set status = 'canceled'
   where organization_id = _org and status in ('trialing','active','past_due');
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, max_branches_override, max_users_override, created_by)
  values (_org, _plan_id, _status, current_date, _period_end, _max_branches, _max_users, auth.uid())
  returning id into _id;
  return _id;
end $$;

create or replace function public.assign_manual_identifier(
  _scheme uuid, _identifier text, _branch uuid default null, _person uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.identifier_schemes; _id uuid;
begin
  select * into s from public.identifier_schemes where id = _scheme;
  if not found then raise exception 'SCHEME_NOT_FOUND'; end if;
  if not public.has_permission(s.organization_id, 'registration.generate', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not s.allow_manual then raise exception 'MANUAL_NOT_ALLOWED'; end if;
  if btrim(coalesce(_identifier, '')) !~ '^[A-Za-z0-9./_-]{1,60}$' then raise exception 'INVALID_IDENTIFIER'; end if;
  if _branch is not null and not exists (select 1 from public.branches where id = _branch and organization_id = s.organization_id) then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _person is not null and not exists (select 1 from public.persons where id = _person and organization_id = s.organization_id) then
    raise exception 'PERSON_NOT_FOUND';
  end if;
  begin
    insert into public.issued_identifiers (organization_id, scheme_id, identifier, person_id, branch_id, is_manual, issued_by)
    values (s.organization_id, s.id, btrim(_identifier), _person, _branch, true, auth.uid()) returning id into _id;
  exception when unique_violation then
    raise exception 'IDENTIFIER_TAKEN';
  end;
  return _id;
end $$;


-- Restore policies phase 06 replaced, from the phase-01 core.
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'activity_logs' and policyname = 'activity_insert') then
    execute 'drop policy activity_insert on public.activity_logs';
  end if;
end $$;
create policy activity_insert on public.activity_logs for insert to authenticated
  with check (user_id = (select auth.uid()) and (organization_id is null or organization_id in (select public.my_org_ids())));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'activity_logs' and policyname = 'activity_read') then
    execute 'drop policy activity_read on public.activity_logs';
  end if;
end $$;
create policy activity_read on public.activity_logs for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'audit_logs.view')));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'audit_logs' and policyname = 'audit_read') then
    execute 'drop policy audit_read on public.audit_logs';
  end if;
end $$;
create policy audit_read on public.audit_logs for select to authenticated
  using ((organization_id is not null and organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'audit_logs.view'))
      or ((select public.has_platform_permission('platform.audit_logs.view'))
          and (organization_id is null or entity_type in ('organizations','subscriptions','support_access_grants'))));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_branch_access' and policyname = 'branch_access_delete') then
    execute 'drop policy branch_access_delete on public.user_branch_access';
  end if;
end $$;
create policy branch_access_delete on public.user_branch_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_branch_access' and policyname = 'branch_access_insert') then
    execute 'drop policy branch_access_insert on public.user_branch_access';
  end if;
end $$;
create policy branch_access_insert on public.user_branch_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'branches' and policyname = 'branches_update') then
    execute 'drop policy branches_update on public.branches';
  end if;
end $$;
create policy branches_update on public.branches for update to authenticated
  using (public.has_permission(organization_id, 'branches.update', id) or public.has_permission(organization_id, 'branches.archive', id))
  with check ((public.has_permission(organization_id, 'branches.update', id) and status <> 'archived')
           or public.has_permission(organization_id, 'branches.archive', id));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_department_access' and policyname = 'department_access_delete') then
    execute 'drop policy department_access_delete on public.user_department_access';
  end if;
end $$;
create policy department_access_delete on public.user_department_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_department_access' and policyname = 'department_access_insert') then
    execute 'drop policy department_access_insert on public.user_department_access';
  end if;
end $$;
create policy department_access_insert on public.user_department_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'organization_memberships' and policyname = 'memberships_read') then
    execute 'drop policy memberships_read on public.organization_memberships';
  end if;
end $$;
create policy memberships_read on public.organization_memberships for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'users.view'))
      or public.has_support_access(organization_id));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_delete') then
    execute 'drop policy org_assets_delete on storage.objects';
  end if;
end $$;
create policy org_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_insert') then
    execute 'drop policy org_assets_insert on storage.objects';
  end if;
end $$;
create policy org_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_read') then
    execute 'drop policy org_assets_read on storage.objects';
  end if;
end $$;
create policy org_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'org-assets' and (public.try_uuid((storage.foldername(name))[1]) in (select public.my_org_ids())
         or (select public.has_platform_permission('platform.organizations.view'))));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_update') then
    execute 'drop policy org_assets_update on storage.objects';
  end if;
end $$;
create policy org_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'))
  with check (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_permission_overrides' and policyname = 'overrides_delete') then
    execute 'drop policy overrides_delete on public.user_permission_overrides';
  end if;
end $$;
create policy overrides_delete on public.user_permission_overrides for delete to authenticated
  using (public.has_permission(organization_id, 'permissions.manage')
         and membership_id <> public.current_membership(organization_id));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_permission_overrides' and policyname = 'overrides_insert') then
    execute 'drop policy overrides_insert on public.user_permission_overrides';
  end if;
end $$;
create policy overrides_insert on public.user_permission_overrides for insert to authenticated
  with check (public.has_permission(organization_id, 'permissions.manage')
              and membership_id <> public.current_membership(organization_id)
              and (effect = 'deny' or public.has_permission(organization_id, permission_key, branch_id)));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'persons' and policyname = 'persons_read') then
    execute 'drop policy persons_read on public.persons';
  end if;
end $$;
create policy persons_read on public.persons for select to authenticated
  using ((organization_id in (select public.my_org_ids()) and (public.has_permission_any(organization_id, 'users.view')
            or id in (select m.person_id from public.organization_memberships m where m.user_id = (select auth.uid()))))
      or public.has_support_access(organization_id));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'persons' and policyname = 'persons_update') then
    execute 'drop policy persons_update on public.persons';
  end if;
end $$;
create policy persons_update on public.persons for update to authenticated
  using (public.has_permission(organization_id, 'users.update'))
  with check (public.has_permission(organization_id, 'users.update'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'subscription_plans' and policyname = 'plans_read') then
    execute 'drop policy plans_read on public.subscription_plans';
  end if;
end $$;
create policy plans_read on public.subscription_plans for select to authenticated using (true);
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'registration_codes' and policyname = 'registration_codes_insert') then
    execute 'drop policy registration_codes_insert on public.registration_codes';
  end if;
end $$;
create policy registration_codes_insert on public.registration_codes for insert to authenticated
  with check (public.has_permission(organization_id, 'registration.generate'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'registration_codes' and policyname = 'registration_codes_read') then
    execute 'drop policy registration_codes_read on public.registration_codes';
  end if;
end $$;
create policy registration_codes_read on public.registration_codes for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'registration.view'));
-- Drop policies phase 06 introduced on older tables.
-- Restore table-level grants phase 06 narrowed to column grants.
grant select on public.platform_settings, public.persons,
  public.organization_memberships, public.registration_codes,
  public.audit_logs, public.activity_logs to authenticated;
grant update on public.persons to authenticated;
-- Drop phase-06 triggers, functions, constraints and columns.
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'roles_delete_guard'
             and tgrelid = 'public.roles'::regclass and not tgisinternal) then
    execute 'drop trigger roles_delete_guard on public.roles';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'organization_features_guard'
             and tgrelid = 'public.organization_features'::regclass and not tgisinternal) then
    execute 'drop trigger organization_features_guard on public.organization_features';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'registration_codes_guard'
             and tgrelid = 'public.registration_codes'::regclass and not tgisinternal) then
    execute 'drop trigger registration_codes_guard on public.registration_codes';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'audit_logs_sanitize'
             and tgrelid = 'public.audit_logs'::regclass and not tgisinternal) then
    execute 'drop trigger audit_logs_sanitize on public.audit_logs';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'activity_logs_sanitize'
             and tgrelid = 'public.activity_logs'::regclass and not tgisinternal) then
    execute 'drop trigger activity_logs_sanitize on public.activity_logs';
  end if;
end $$;
-- Drop phase functions by exact catalog signature (no CASCADE).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'caller_email_confirmed' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'has_permission_in_department' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'membership_in_caller_scope' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'membership_is_owner' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'organization_feature_guard' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'person_in_caller_scope' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'registration_code_guard' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'role_delete_guard' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sanitize_metadata' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sanitize_metadata_guard' loop
    execute format('drop function %s', r.sig); end loop;
end $$;
alter table public.subscriptions drop constraint if exists subscriptions_override_caps;
alter table public.subscriptions drop constraint if exists subscriptions_period_cap;
alter table public.registration_codes drop constraint if exists registration_codes_expiry_window;
alter table public.registration_codes drop constraint if exists registration_codes_used_window;
alter table public.registration_codes drop constraint if exists registration_codes_purpose_len;
alter table public.organizations drop constraint if exists organizations_logo_path_scope;
alter table public.platform_settings
  drop column if exists bootstrap_admin_email,
  drop column if exists setup_completed_at;
-- The org-assets bucket row is removed only when empty; objects are
-- never deleted by SQL (preflight counted them under data loss).
delete from storage.buckets where id = 'org-assets'
  and not exists (select 1 from storage.objects where bucket_id = 'org-assets');

do $$
begin

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='caller_email_confirmed') then raise exception 'ROLLBACK_VERIFY_FAILED: function caller_email_confirmed still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='has_permission_in_department') then raise exception 'ROLLBACK_VERIFY_FAILED: function has_permission_in_department still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='membership_in_caller_scope') then raise exception 'ROLLBACK_VERIFY_FAILED: function membership_in_caller_scope still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='membership_is_owner') then raise exception 'ROLLBACK_VERIFY_FAILED: function membership_is_owner still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='organization_feature_guard') then raise exception 'ROLLBACK_VERIFY_FAILED: function organization_feature_guard still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='person_in_caller_scope') then raise exception 'ROLLBACK_VERIFY_FAILED: function person_in_caller_scope still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='registration_code_guard') then raise exception 'ROLLBACK_VERIFY_FAILED: function registration_code_guard still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='role_delete_guard') then raise exception 'ROLLBACK_VERIFY_FAILED: function role_delete_guard still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='sanitize_metadata') then raise exception 'ROLLBACK_VERIFY_FAILED: function sanitize_metadata still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='sanitize_metadata_guard') then raise exception 'ROLLBACK_VERIFY_FAILED: function sanitize_metadata_guard still exists'; end if;
  null; -- marker selected after verification below
end $$;

commit;

select 'ROLLBACK_PHASE06_OK' as rollback_marker;

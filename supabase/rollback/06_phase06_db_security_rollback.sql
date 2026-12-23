-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · Phase 06 · Database security closure
-- Reverts migration 20261223233800 back to the phase-01 state.
--
-- !!! SECURITY WARNING — THIS SCRIPT REOPENS KNOWN VULNERABILITIES !!!
-- Phase 06 closed: first-signed-in-user platform-admin claim, invitation
-- acceptance without confirmed email, partial platform grants, reserved
-- slugs, inactive-plan visibility, bootstrap-email readability, uncapped
-- subscriptions, and the public/unbounded logo bucket. Restoring phase-01
-- definitions reopens ALL of them. The strongly preferred recovery is a
-- FORWARD FIX, never this rollback, on any environment reachable by users.
-- This script therefore requires an EXTRA explicit flag (below) and is
-- intended for pre-live/staging/clone teardown only.
--
-- * Run LAST, after phases 10/09/08/07 are rolled back. Preflight refuses
--   while a later migration is recorded as applied.
-- * One transaction: any failure rolls everything back.
-- * Required in the same session BEFORE running this file:
--     set madrasti.rollback_confirm = 'phase06';
--     set madrasti.rollback_allow_security_regression =
--       'I_UNDERSTAND_THIS_REOPENS_PHASE06_VULNERABILITIES';
--   And, only if bootstrap/setup state or bucket objects would be lost:
--     set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
-- * Storage objects are NEVER deleted by SQL here: empty the org-assets
--   bucket through the Storage API first; preflight refuses while objects
--   remain. Deleting the bucket row alone would orphan files.
-- * Data created while phase 06 was live (organizations, subscriptions,
--   memberships, claimed platform admin in user_roles) is NOT undone.
-- * Does NOT touch supabase_migrations history; mark reverted per README.
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

-- ---------------------------------------------------------------- preflight
do $$
declare
  _later text;
  _bootstrap boolean := false;
  _objects bigint := 0;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase06' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase06'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_PHASE06_VULNERABILITIES' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: restoring phase 01 reopens the claim/invitation/grant vulnerabilities phase 06 closed. Prefer a forward fix. See header.';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261223233800'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    raise notice 'rollback phase06: no supabase_migrations history table; verify applied state manually';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'platform_settings'
                and column_name in ('bootstrap_admin_email', 'setup_completed_at')) then
    execute $q$select exists (select 1 from public.platform_settings
      where bootstrap_admin_email is not null or setup_completed_at is not null)$q$
      into _bootstrap;
  end if;
  if _bootstrap
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: bootstrap/setup state would be dropped with the phase-06 columns. See header.';
  end if;
  if to_regclass('storage.objects') is not null then
    execute $q$select count(*) from storage.objects where bucket_id = 'org-assets'$q$
      into _objects;
  end if;
  if _objects > 0 then
    raise exception 'ROLLBACK_REFUSED_STORAGE_OBJECTS: % object(s) remain in org-assets. Export and empty the bucket via the Storage API first; SQL must not orphan files.', _objects;
  end if;
  raise notice 'rollback phase06: preflight passed (bootstrap state present: %)', _bootstrap;
end $$;

-- ---------------------------------------------------------------- functions
-- Verbatim phase-01 definitions (docs/sql/phase01_core.sql). See the security
-- warning in the header: these are the vulnerable originals.
create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public as $$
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

create or replace function public.claim_platform_admin() returns boolean
language plpgsql security definer set search_path = public as $$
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

create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
revoke execute on function public.claim_platform_admin() from public, anon;
grant execute on function public.claim_platform_admin() to authenticated, service_role;
revoke execute on function public.accept_invitations() from public, anon;
grant execute on function public.accept_invitations() to authenticated, service_role;
revoke execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) from public, anon;
grant execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) to authenticated, service_role;
revoke execute on function public.platform_set_organization_status(uuid,text) from public, anon;
grant execute on function public.platform_set_organization_status(uuid,text) to authenticated, service_role;
revoke execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) from public, anon;
grant execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) to authenticated, service_role;
drop function if exists public.caller_email_confirmed();
-- Plan-gated feature policies/helpers (phase 06) revert to phase 01: owners
-- could again enable any feature — part of the documented security regression.
drop policy if exists organization_features_insert on public.organization_features;
create policy organization_features_insert on public.organization_features for insert to authenticated
  with check (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')));
drop policy if exists organization_features_update on public.organization_features;
create policy organization_features_update on public.organization_features for update to authenticated
  using (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')))
  with check (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')));
drop function if exists public.feature_in_current_plan(uuid, text);
drop function if exists public.sync_organization_features(uuid, uuid);

-- ---------------------------------------------------------------- constraints & policy
alter table public.subscriptions drop constraint if exists subscriptions_override_caps;
alter table public.subscriptions drop constraint if exists subscriptions_period_cap;
drop policy if exists plans_read on public.subscription_plans;
create policy plans_read on public.subscription_plans for select to authenticated using (true);

-- ---------------------------------------------------------------- platform_settings
-- Restore the phase-01 table-level select grant, then drop phase-06 columns.
revoke select (id, platform_name_ar, platform_name_en, logo_path, default_language,
              default_timezone, supported_countries, supported_currencies,
              registration_defaults, setup_completed_at, updated_at)
  on public.platform_settings from authenticated;
grant select on public.platform_settings to authenticated;
alter table public.platform_settings
  drop column if exists bootstrap_admin_email,
  drop column if exists setup_completed_at;

-- ---------------------------------------------------------------- bucket
-- Bucket row only (preflight proved it empty). Phase-01 object policies on
-- storage.objects are untouched, exactly as phase 06 left them.
delete from storage.buckets where id = 'org-assets';

-- ---------------------------------------------------------------- verification
do $$
begin
  if to_regprocedure('public.sync_organization_features(uuid,uuid)') is not null
     or to_regprocedure('public.feature_in_current_plan(uuid,text)') is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: plan-gate helpers still present';
  end if;
  if to_regprocedure('public.caller_email_confirmed()') is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: caller_email_confirmed still present';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'platform_settings'
                and column_name in ('bootstrap_admin_email', 'setup_completed_at')) then
    raise exception 'ROLLBACK_VERIFY_FAILED: phase-06 columns still present';
  end if;
  if exists (select 1 from storage.buckets where id = 'org-assets') then
    raise exception 'ROLLBACK_VERIFY_FAILED: org-assets bucket still present';
  end if;
  raise notice 'ROLLBACK_PHASE06_OK — WARNING: phase-01 security posture restored; do not expose to users';
end $$;

commit;

-- Post-run manual checks (read-only): see README.md "فحوص التحقق".
-- Then mark 20261223233800 reverted via supabase migration repair.

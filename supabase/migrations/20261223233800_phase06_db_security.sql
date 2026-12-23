-- =====================================================================
-- MADRASTI · Phase 06 · Database security closure
-- Canonical migration source: supabase/migrations/ (see docs/database-security.md).
-- Legacy docs/sql + drizzle copies are frozen and checked for drift in CI.
-- =====================================================================

-- ---------------------------------------------------------------- bootstrap lock
-- The first platform admin may only be claimed by the confirmed-email account
-- the operator allowlisted beforehand through a privileged channel
-- (Supabase SQL editor / service role):
--   update public.platform_settings set bootstrap_admin_email = 'owner@example.com';
-- With no allowlist entry the claim fails closed. After a successful claim the
-- allowlist entry is cleared and setup_completed_at is stamped, so the
-- bootstrap path can never be replayed.
alter table public.platform_settings
  add column if not exists bootstrap_admin_email text
    check (bootstrap_admin_email is null or bootstrap_admin_email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  add column if not exists setup_completed_at timestamptz;

-- The allowlisted email must never be readable through the app API.
revoke select on public.platform_settings from authenticated;
grant select (id, platform_name_ar, platform_name_en, logo_path, default_language,
              default_timezone, supported_countries, supported_currencies,
              registration_defaults, setup_completed_at, updated_at)
  on public.platform_settings to authenticated;

-- Confirmed-email check against auth.users, not the JWT alone: a JWT can be
-- issued for an unconfirmed address when email confirmation is disabled.
create or replace function public.caller_email_confirmed() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from auth.users u
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null
      and lower(u.email) = lower(nullif(auth.jwt()->>'email', ''))
  )
$$;
revoke execute on function public.caller_email_confirmed() from public, anon, authenticated;

create or replace function public.claim_platform_admin() returns boolean
language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _role uuid; _allowed text;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  lock table public.user_roles in share row exclusive mode;
  lock table public.platform_settings in share row exclusive mode;
  if exists (select 1 from public.user_roles where organization_id is null) then
    raise exception 'ALREADY_CLAIMED' using errcode = '42501';
  end if;
  select lower(bootstrap_admin_email) into _allowed from public.platform_settings where id;
  if _allowed is null then
    raise exception 'SETUP_NOT_CONFIGURED' using errcode = '42501';
  end if;
  if not public.caller_email_confirmed() then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  if lower(nullif(auth.jwt()->>'email', '')) <> _allowed then
    raise exception 'SETUP_EMAIL_MISMATCH' using errcode = '42501';
  end if;
  insert into public.user_accounts (id, email) values (_uid, _allowed) on conflict (id) do nothing;
  select id into _role from public.roles where scope = 'platform' and key = 'platform_super_admin';
  if _role is null then raise exception 'SETUP_NOT_CONFIGURED' using errcode = '42501'; end if;
  insert into public.user_roles (user_id, role_id, scope_type, assigned_by) values (_uid, _role, 'platform', _uid);
  update public.platform_settings
     set bootstrap_admin_email = null, setup_completed_at = now(), updated_at = now()
   where id;
  return true;
end $$;
revoke execute on function public.claim_platform_admin() from public, anon;
grant execute on function public.claim_platform_admin() to authenticated, service_role;

-- ---------------------------------------------------------------- invitations
-- Invitations are accepted only by the confirmed owner of the invited email.
create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _email text := lower(nullif(auth.jwt()->>'email', '')); _n integer := 0;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if _email is null or not public.caller_email_confirmed() then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(_email, '@', 1))
  on conflict (id) do update set last_seen_at = now();
  update public.organization_memberships m
     set user_id = _uid, status = 'active', activated_at = now()
   where m.status = 'invited' and m.user_id is null and lower(m.invite_email) = _email
     and not exists (select 1 from public.organization_memberships x
                     where x.organization_id = m.organization_id and x.user_id = _uid);
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.accept_invitations() from public, anon;
grant execute on function public.accept_invitations() to authenticated, service_role;


-- ---------------------------------------------------------------- plan-gated features
-- One definition of "which modules a plan unlocks", shared by every later
-- create_organization redefinition and by platform_assign_subscription, so
-- the gate cannot be silently dropped when a phase copies create_organization
-- forward (the pre-live review found exactly that in phases 06 and 11).
-- Core features are always on; non-core features require the plan to list
-- them. Sync inserts missing in-plan features enabled, disables enabled
-- out-of-plan features, and preserves owner toggles inside the plan.
create or replace function public.sync_organization_features(_org uuid, _plan_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true
    from public.platform_features f
    join public.subscription_plans p on p.id = _plan_id
   where f.is_available and (f.is_core or p.features ? f.key)
  on conflict (organization_id, feature_key) do nothing;
  update public.organization_features ofeat
     set enabled = false, updated_at = now()
    from public.platform_features f, public.subscription_plans p
   where ofeat.organization_id = _org and ofeat.feature_key = f.key
     and p.id = _plan_id and ofeat.enabled
     and not f.is_core and not (p.features ? f.key);
end $$;
revoke execute on function public.sync_organization_features(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.sync_organization_features(uuid, uuid) to service_role;

-- Policy helper: may this organization enable this feature under its current
-- (trialing/active/past_due, latest period_end) subscription? Core features
-- always may; with no current subscription only core features may.
create or replace function public.feature_in_current_plan(_org uuid, _feature_key text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.platform_features f
     where f.key = _feature_key and f.is_available
       and (f.is_core or exists (
         select 1 from (
           select p.features as plan_features
             from public.subscriptions s
             join public.subscription_plans p on p.id = s.plan_id
            where s.organization_id = _org
              and s.status in ('trialing', 'active', 'past_due')
            order by s.period_end desc, s.created_at desc
            limit 1) current_plan
          where current_plan.plan_features ? f.key)))
$$;
revoke execute on function public.feature_in_current_plan(uuid, text) from public, anon;
grant execute on function public.feature_in_current_plan(uuid, text)
  to authenticated, service_role;

-- Owners may toggle modules inside their plan, never unlock outside it:
-- enabling requires the feature to be core or in the current plan (platform
-- organization managers keep an explicit override). Disabling always works.
drop policy if exists organization_features_insert on public.organization_features;
create policy organization_features_insert on public.organization_features
  for insert to authenticated
  with check (
    (public.has_permission(organization_id, 'organizations.manage')
     and (not enabled or public.feature_in_current_plan(organization_id, feature_key)))
    or (select public.has_platform_permission('platform.organizations.manage')));
drop policy if exists organization_features_update on public.organization_features;
create policy organization_features_update on public.organization_features
  for update to authenticated
  using (public.has_permission(organization_id, 'organizations.manage')
         or (select public.has_platform_permission('platform.organizations.manage')))
  with check (
    (public.has_permission(organization_id, 'organizations.manage')
     and (not enabled or public.feature_in_current_plan(organization_id, feature_key)))
    or (select public.has_platform_permission('platform.organizations.manage')));

-- ---------------------------------------------------------------- platform RPC coherence
-- Partial platform grants must compose safely: acting on organizations
-- requires seeing them, creating a tenant (which also creates a subscription
-- and an owner) requires subscription authority too, and assigning a
-- subscription requires organization visibility so it cannot cancel blindly.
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
  perform public.sync_organization_features(_org, _plan_id);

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

create or replace function public.platform_set_organization_status(_org uuid, _status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_platform_permission('platform.organizations.manage')
     or not public.has_platform_permission('platform.organizations.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _status is null or _status not in ('active','suspended','archived') then raise exception 'INVALID_STATUS'; end if;
  update public.organizations
     set status = _status, archived_at = case when _status = 'archived' then now() else null end
   where id = _org;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;
revoke execute on function public.platform_set_organization_status(uuid,text) from public, anon;
grant execute on function public.platform_set_organization_status(uuid,text) to authenticated, service_role;

create or replace function public.platform_assign_subscription(
  _org uuid, _plan_id uuid, _status text, _period_end date,
  _max_branches integer default null, _max_users integer default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.has_platform_permission('platform.subscriptions.manage')
     or not public.has_platform_permission('platform.organizations.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _status is null or _status not in ('trialing','active','past_due') then raise exception 'INVALID_STATUS'; end if;
  if _period_end is null or _period_end < current_date
     or _period_end > (current_date + interval '5 years')::date then
    raise exception 'INVALID_PERIOD';
  end if;
  if (_max_branches is not null and (_max_branches < 1 or _max_branches > 100000))
     or (_max_users is not null and (_max_users < 1 or _max_users > 100000)) then
    raise exception 'INVALID_LIMIT';
  end if;
  if not exists (select 1 from public.organizations where id = _org and status <> 'archived') then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;
  update public.subscriptions set status = 'canceled'
   where organization_id = _org and status in ('trialing','active','past_due');
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, max_branches_override, max_users_override, created_by)
  values (_org, _plan_id, _status, current_date, _period_end, _max_branches, _max_users, auth.uid())
  returning id into _id;
  -- Plan change re-gates modules immediately: out-of-plan features disable,
  -- newly included features appear enabled, in-plan toggles are preserved.
  perform public.sync_organization_features(_org, _plan_id);
  return _id;
end $$;
revoke execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) from public, anon;
grant execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) to authenticated, service_role;

-- Database-level caps for every future writer, not only the RPC above.
-- NOT VALID keeps the migration applicable if legacy rows predate the caps;
-- the RPC enforces them for all new assignments immediately.
alter table public.subscriptions
  add constraint subscriptions_override_caps check (
    (max_branches_override is null or max_branches_override <= 100000)
    and (max_users_override is null or max_users_override <= 100000)
  ) not valid,
  add constraint subscriptions_period_cap check (
    period_end <= (period_start + interval '5 years')::date
  ) not valid;

-- Inactive plans are platform-internal; tenants only see sellable plans.
drop policy if exists plans_read on public.subscription_plans;
create policy plans_read on public.subscription_plans for select to authenticated
  using (is_active
         or (select public.has_platform_permission('platform.plans.manage'))
         or (select public.has_platform_permission('platform.organizations.view')));

-- ---------------------------------------------------------------- private logo bucket
-- Private bucket with the same limits the branding UI enforces (2 MiB,
-- raster images only, no SVG). Existing object policies from phase 01 keep
-- reads/writes scoped to <organization id>/<file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('org-assets', 'org-assets', false, 2097152,
        array['image/png','image/jpeg','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

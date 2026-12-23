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


-- ---------------------------------------------------------------- plan feature gate
-- A feature may be enabled for an organization only when it is available
-- and either core or included in the organization's current subscription
-- plan (trialing/active/past_due, period not ended). This is the single
-- entitlement rule: create_organization (every phase definition from 06
-- on), the module backfills in phases 07-11, the guard trigger and the
-- organization_features policies below all enforce exactly it, so an
-- organization owner holding organizations.manage cannot switch on a
-- module outside the plan they pay for. Disabling an in-plan non-core
-- feature stays allowed (owner choice); core features cannot be disabled.
-- Platform staff get no bypass either: an exception is granted by adding
-- the key to the plan's features, which then syncs (see trigger below).
create or replace function public.feature_entitled(_org uuid, _key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.platform_features f
    where f.key = _key and f.is_available
      and (f.is_core or exists (
        select 1 from public.subscriptions s
        join public.subscription_plans p on p.id = s.plan_id
        where s.organization_id = _org
          and s.status in ('trialing', 'active', 'past_due')
          and s.period_end >= current_date
          and p.features ? f.key))
  )
$$;
revoke execute on function public.feature_entitled(uuid, text) from public, anon, authenticated;
grant execute on function public.feature_entitled(uuid, text) to service_role;

-- Reconcile one organization with its current plan: insert missing
-- entitled features enabled, disable enabled features that left the plan
-- (or became unavailable), and force core features on. An existing
-- disabled in-plan row is left disabled: that is the owner's toggle, and
-- a plan change must not silently undo it (the owner can re-enable it,
-- now that it is in plan). Called by platform_assign_subscription, by
-- the plan-features trigger below, and by the pre-live hardening sync.
create or replace function public.sync_organization_features(_org uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true from public.platform_features f
   where public.feature_entitled(_org, f.key)
  on conflict (organization_id, feature_key) do nothing;
  update public.organization_features ofeat
     set enabled = false, updated_at = now()
    from public.platform_features f
   where ofeat.organization_id = _org and ofeat.enabled
     and f.key = ofeat.feature_key and not f.is_core
     and not public.feature_entitled(_org, ofeat.feature_key);
  update public.organization_features ofeat
     set enabled = true, updated_at = now()
    from public.platform_features f
   where ofeat.organization_id = _org and not ofeat.enabled
     and f.key = ofeat.feature_key and f.is_core and f.is_available;
end $$;
revoke execute on function public.sync_organization_features(uuid) from public, anon, authenticated;
grant execute on function public.sync_organization_features(uuid) to service_role;

-- Database-level guard for every writer (app policies, RPCs, service
-- role): enabling requires entitlement, disabling a core feature is
-- refused. The policies below mirror this for the app API so the common
-- case fails as RLS, but the trigger is the authority.
create or replace function public.organization_feature_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare _core boolean; _available boolean;
begin
  select is_core, is_available into _core, _available
    from public.platform_features where key = new.feature_key;
  if new.enabled then
    if _available is not true then
      raise exception 'FEATURE_UNAVAILABLE' using errcode = '42501';
    end if;
    if not _core and not public.feature_entitled(new.organization_id, new.feature_key) then
      raise exception 'FEATURE_NOT_IN_PLAN' using errcode = '42501';
    end if;
  elsif _core then
    raise exception 'FEATURE_CORE_LOCKED' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.organization_feature_guard() from public, anon, authenticated;
create trigger organization_features_guard
  before insert or update of enabled, feature_key, organization_id
  on public.organization_features
  for each row execute function public.organization_feature_guard();

-- Tightened write policies: organizations.manage (or platform
-- organizations.manage) may toggle only entitled features, may not
-- disable a core feature, and may not forge updated_by. The entitlement
-- subquery is inlined (not feature_entitled) so the helper stays
-- unexecutable by authenticated; it reads subscriptions/plans/features
-- under the caller's RLS, which owners and platform viewers satisfy and
-- everyone else fails closed.
drop policy if exists organization_features_insert on public.organization_features;
create policy organization_features_insert on public.organization_features for insert to authenticated
  with check (
    (public.has_permission(organization_id, 'organizations.manage')
     or (select public.has_platform_permission('platform.organizations.manage')))
    and (updated_by is null or updated_by = (select auth.uid()))
    and (case when enabled then exists (
           select 1 from public.platform_features f
           where f.key = feature_key and f.is_available
             and (f.is_core or exists (
               select 1 from public.subscriptions s
               join public.subscription_plans p on p.id = s.plan_id
               where s.organization_id = organization_features.organization_id
                 and s.status in ('trialing', 'active', 'past_due')
                 and s.period_end >= current_date
                 and p.features ? f.key)))
         else not exists (
           select 1 from public.platform_features f
           where f.key = feature_key and f.is_core)
         end));
drop policy if exists organization_features_update on public.organization_features;
create policy organization_features_update on public.organization_features for update to authenticated
  using (public.has_permission(organization_id, 'organizations.manage')
         or (select public.has_platform_permission('platform.organizations.manage')))
  with check (
    (public.has_permission(organization_id, 'organizations.manage')
     or (select public.has_platform_permission('platform.organizations.manage')))
    and (updated_by is null or updated_by = (select auth.uid()))
    and (case when enabled then exists (
           select 1 from public.platform_features f
           where f.key = feature_key and f.is_available
             and (f.is_core or exists (
               select 1 from public.subscriptions s
               join public.subscription_plans p on p.id = s.plan_id
               where s.organization_id = organization_features.organization_id
                 and s.status in ('trialing', 'active', 'past_due')
                 and s.period_end >= current_date
                 and p.features ? f.key)))
         else not exists (
           select 1 from public.platform_features f
           where f.key = feature_key and f.is_core)
         end));

-- Editing a plan's feature list syncs every organization currently on
-- that plan (upgrade enables newly included modules that have no row
-- yet, downgrade disables modules that left the plan).
create or replace function public.subscription_plan_features_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare _org uuid;
begin
  if new.features is distinct from old.features then
    for _org in
      select s.organization_id from public.subscriptions s
       where s.plan_id = new.id
         and s.status in ('trialing', 'active', 'past_due')
         and s.period_end >= current_date
    loop
      perform public.sync_organization_features(_org);
    end loop;
  end if;
  return new;
end $$;
revoke execute on function public.subscription_plan_features_sync() from public, anon, authenticated;
create trigger subscription_plans_features_sync
  after update of features on public.subscription_plans
  for each row execute function public.subscription_plan_features_sync();

-- Seeded plans carry the school modules, so a new organization is not
-- created without academics/attendance (the phase-01 seeds listed no
-- school module and the plan gate would have stripped them all).
-- Decision (2026-12-24, Tech Lead to confirm pricing): starter =
-- academics + attendance; growth/enterprise add grades, timetable,
-- finance and audit (enterprise differentiates on limits, not modules);
-- hr stays out of every plan until the module exists. Keys for modules
-- that are not available yet are inert: entitlement also requires
-- is_available, and each phase backfill enables its module only for
-- entitled organizations. Custom plans are untouched. Running this after
-- the sync trigger reconciles organizations created before phase 06.
update public.subscription_plans set features =
  '["core","branches","identity","registration","academics","attendance"]'::jsonb
 where code = 'starter';
update public.subscription_plans set features =
  '["core","branches","identity","registration","audit","academics","attendance","grades","timetable","finance"]'::jsonb
 where code in ('growth', 'enterprise');

-- Supabase platform event-trigger function: executable by
-- anon/authenticated/PUBLIC on a fresh project (security advisors WARN
-- x2). The ensure_rls event trigger runs as its owner, not the caller,
-- so revoking execute closes the RPC surface without disabling it.
-- Guarded: CI stand-ins and projects without the function still apply.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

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
  -- Plan gate: only core or in-plan available features start enabled.
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true from public.platform_features f
   where public.feature_entitled(_org, f.key);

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
  -- Plan change sync: newly included modules switch on, modules that
  -- left the plan switch off (owner-disabled in-plan rows stay off).
  perform public.sync_organization_features(_org);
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

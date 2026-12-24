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
  -- Serialize concurrent assignments for one organization so the
  -- cancel-then-insert below cannot race into the one-current index.
  perform pg_advisory_xact_lock(hashtext('subscription:' || _org::text));
  update public.subscriptions set status = 'canceled'
   where organization_id = _org and status in ('trialing','active','past_due');
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, max_branches_override, max_users_override, created_by)
  values (_org, _plan_id, _status, current_date, _period_end, _max_branches, _max_users, auth.uid())
  returning id into _id;
  -- A downgrade must not leave features running outside the new plan.
  update public.organization_features ofeat
     set enabled = false, updated_at = now()
    from public.platform_features f, public.subscription_plans p
   where ofeat.organization_id = _org and ofeat.enabled
     and f.key = ofeat.feature_key and not f.is_core
     and p.id = _plan_id and not (p.features ? ofeat.feature_key);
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

-- =====================================================================
-- Phase 06 (continued): interface rules enforced in the database itself.
-- Every guard below mirrors a rule the merged UI already applies
-- (canSaveBranch, canManageOverride, canManageAccess, canDeleteRole,
-- canToggleOrganizationFeature, canCreateRegistrationCode,
-- canIssueManualIdentifier); RLS, column grants, constraints and
-- triggers now refuse the same actions for direct API callers too.
-- =====================================================================

-- ---------------------------------------------------------------- scope helpers
create or replace function public.membership_is_owner(_org uuid, _membership uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.organization_id = _org and ur.membership_id = _membership and r.key = 'owner')
$$;
revoke execute on function public.membership_is_owner(uuid, uuid) from public, anon;
grant execute on function public.membership_is_owner(uuid, uuid) to authenticated, service_role;

-- Permission held for one department: organization/branch scope via
-- has_permission, plus a role scoped to that exact department (which
-- has_permission cannot see when the department has no branch).
create or replace function public.has_permission_in_department(_org uuid, _perm text, _dept uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  with m as (select public.current_membership(_org) as id),
       d as (select branch_id from public.departments where id = _dept and organization_id = _org)
  select coalesce((
    select m.id is not null and exists (select 1 from d)
      and not exists (
        select 1 from public.user_permission_overrides o, d
        where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'deny'
          and (o.expires_at is null or o.expires_at > now())
          and (o.branch_id is null or o.branch_id = d.branch_id))
      and (public.has_permission(_org, _perm, (select branch_id from d))
        or exists (
          select 1 from public.user_roles ur
          join public.role_permissions rp on rp.role_id = ur.role_id
          where ur.membership_id = m.id and rp.permission_key = _perm
            and ur.scope_type = 'department' and ur.department_id = _dept))
    from m), false)
$$;
revoke execute on function public.has_permission_in_department(uuid, text, uuid) from public, anon;
grant execute on function public.has_permission_in_department(uuid, text, uuid) to authenticated, service_role;

-- Is a target membership inside the caller's scope for _perm? The caller
-- themselves, anyone when the permission is organization-wide, or a member
-- whose role/access rows reach a branch/department the caller holds _perm in.
create or replace function public.membership_in_caller_scope(_org uuid, _membership uuid, _perm text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.current_membership(_org) is not null and (
    _membership = public.current_membership(_org)
    or public.has_permission(_org, _perm)
    or exists (
      select 1 from public.user_roles ur
      where ur.organization_id = _org and ur.membership_id = _membership and (
        (ur.scope_type = 'branch' and public.has_permission(_org, _perm, ur.branch_id))
        or (ur.scope_type = 'department'
            and public.has_permission_in_department(_org, _perm, ur.department_id))))
    or exists (
      select 1 from public.user_branch_access a
      where a.organization_id = _org and a.membership_id = _membership
        and public.has_permission(_org, _perm, a.branch_id))
    or exists (
      select 1 from public.user_department_access a
      where a.organization_id = _org and a.membership_id = _membership
        and public.has_permission_in_department(_org, _perm, a.department_id)))
$$;
revoke execute on function public.membership_in_caller_scope(uuid, uuid, text) from public, anon;
grant execute on function public.membership_in_caller_scope(uuid, uuid, text) to authenticated, service_role;

create or replace function public.person_in_caller_scope(_org uuid, _person uuid, _perm text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
      select 1 from public.organization_memberships m
      where m.organization_id = _org and m.person_id = _person
        and m.user_id = (select auth.uid()))
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = _org and m.person_id = _person
        and public.membership_in_caller_scope(_org, m.id, _perm))
    or public.has_permission(_org, _perm)
$$;
revoke execute on function public.person_in_caller_scope(uuid, uuid, text) from public, anon;
grant execute on function public.person_in_caller_scope(uuid, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------- branches
-- An archived branch may only be touched (edited, kept archived, or
-- reactivated) with branches.archive; archiving a live branch also needs
-- branches.archive; editing a live branch needs update or archive.
-- The USING clause sees the stored status, so reactivation by an
-- update-only caller matches no row.
drop policy if exists branches_update on public.branches;
create policy branches_update on public.branches for update to authenticated
  using ((status <> 'archived'
          and (public.has_permission(organization_id, 'branches.update', id)
               or public.has_permission(organization_id, 'branches.archive', id)))
      or (status = 'archived'
          and public.has_permission(organization_id, 'branches.archive', id)))
  with check ((status <> 'archived'
               and (public.has_permission(organization_id, 'branches.update', id)
                    or public.has_permission(organization_id, 'branches.archive', id)))
           or (status = 'archived'
               and public.has_permission(organization_id, 'branches.archive', id)));

-- ---------------------------------------------------------------- overrides & access
-- A deny override can never trim an owner (so the last owner cannot be
-- locked out person-by-person), and no override on an owner can be
-- removed through the API; overrides never target oneself.
drop policy if exists overrides_insert on public.user_permission_overrides;
create policy overrides_insert on public.user_permission_overrides for insert to authenticated
  with check (public.has_permission(organization_id, 'permissions.manage')
              and membership_id <> public.current_membership(organization_id)
              and (effect = 'grant'
                   or not public.membership_is_owner(organization_id, membership_id))
              and (effect = 'deny' or public.has_permission(organization_id, permission_key, branch_id)));
drop policy if exists overrides_delete on public.user_permission_overrides;
create policy overrides_delete on public.user_permission_overrides for delete to authenticated
  using (public.has_permission(organization_id, 'permissions.manage')
         and membership_id <> public.current_membership(organization_id)
         and not public.membership_is_owner(organization_id, membership_id));

-- Branch/department access is never granted to oneself or to an owner,
-- and never into a branch/department the caller cannot themselves see.
drop policy if exists branch_access_insert on public.user_branch_access;
create policy branch_access_insert on public.user_branch_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles')
              and membership_id <> public.current_membership(organization_id)
              and not public.membership_is_owner(organization_id, membership_id)
              and public.can_see_branch(organization_id, branch_id));
drop policy if exists branch_access_delete on public.user_branch_access;
create policy branch_access_delete on public.user_branch_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles')
         and membership_id <> public.current_membership(organization_id)
         and not public.membership_is_owner(organization_id, membership_id));
drop policy if exists department_access_insert on public.user_department_access;
create policy department_access_insert on public.user_department_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles')
              and membership_id <> public.current_membership(organization_id)
              and not public.membership_is_owner(organization_id, membership_id)
              and exists (select 1 from public.departments d
                          where d.id = department_id and d.organization_id = organization_id
                            and (d.branch_id is null
                                 or public.can_see_branch(organization_id, d.branch_id))));
drop policy if exists department_access_delete on public.user_department_access;
create policy department_access_delete on public.user_department_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles')
         and membership_id <> public.current_membership(organization_id)
         and not public.membership_is_owner(organization_id, membership_id));

-- ---------------------------------------------------------------- role deletion
-- A role that is still assigned can never be deleted, by the API
-- (roles_delete policy) or by any other writer (this trigger); the
-- cascade from deleting a whole organization still works because the
-- organization row is already gone when its roles are removed.
create or replace function public.role_delete_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.user_roles where role_id = old.id)
     and (old.organization_id is null
          or exists (select 1 from public.organizations where id = old.organization_id)) then
    raise exception 'ROLE_IN_USE';
  end if;
  return old;
end $$;
revoke execute on function public.role_delete_guard() from public, anon, authenticated;
create trigger roles_delete_guard before delete on public.roles
  for each row execute function public.role_delete_guard();

-- ---------------------------------------------------------------- PII scope & columns
-- persons: row scope follows users.view (organization-wide, or the
-- branches/departments the caller holds it in, or oneself, or an
-- explicit support-access grant). Column grants are least-privilege:
-- email, gender, date_of_birth, national_id and created_by are not
-- readable through the API at all; the members page needs name/phone.
revoke select on public.persons from authenticated;
grant select (id, organization_id, full_name, full_name_en, phone, status, created_at, updated_at)
  on public.persons to authenticated;
revoke update on public.persons from authenticated;
grant update (full_name, full_name_en, phone) on public.persons to authenticated;
drop policy if exists persons_read on public.persons;
create policy persons_read on public.persons for select to authenticated
  using (public.person_in_caller_scope(organization_id, id, 'users.view')
      or public.has_support_access(organization_id));
drop policy if exists persons_update on public.persons;
create policy persons_update on public.persons for update to authenticated
  using (public.person_in_caller_scope(organization_id, id, 'users.update'))
  with check (public.person_in_caller_scope(organization_id, id, 'users.update'));

-- memberships: invite_email is PII, so rows follow the same scope.
-- Column grants name exactly what the members page reads.
revoke select on public.organization_memberships from authenticated;
grant select (id, organization_id, person_id, user_id, invite_email, status,
              invited_by, invited_at, activated_at, suspended_at, created_at, updated_at)
  on public.organization_memberships to authenticated;
drop policy if exists memberships_read on public.organization_memberships;
create policy memberships_read on public.organization_memberships for select to authenticated
  using (user_id = (select auth.uid())
      or public.membership_in_caller_scope(organization_id, id, 'users.view')
      or public.has_support_access(organization_id));

-- ---------------------------------------------------------------- features vs plan
-- A feature may only be enabled when it is available and either core or
-- included in the organization's current subscription plan. Disabling
-- is always allowed. create_organization enables in-plan features only
-- and platform_assign_subscription disables out-of-plan features on a
-- downgrade (both above), so this trigger never blocks those flows.
create or replace function public.organization_feature_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare _core boolean; _available boolean;
begin
  if not new.enabled then return new; end if;
  select is_core, is_available into _core, _available
    from public.platform_features where key = new.feature_key;
  if _available is not true then raise exception 'FEATURE_UNAVAILABLE'; end if;
  if _core then return new; end if;
  if not exists (
    select 1 from public.subscriptions s
    join public.subscription_plans p on p.id = s.plan_id
    where s.organization_id = new.organization_id
      and s.status in ('trialing', 'active', 'past_due')
      and s.period_end >= current_date
      and p.features ? new.feature_key) then
    raise exception 'FEATURE_NOT_IN_PLAN';
  end if;
  return new;
end $$;
revoke execute on function public.organization_feature_guard() from public, anon, authenticated;
create trigger organization_features_guard
  before insert or update of enabled, feature_key on public.organization_features
  for each row execute function public.organization_feature_guard();

-- ---------------------------------------------------------------- registration codes
-- Codes are organization-level credentials: reading or creating one
-- needs the organization-wide registration permission (a branch-scoped
-- grant may issue identifiers in its branch, never codes), expiry is
-- in the future and at most 366 days out, and a code is single-use:
-- used_at can be stamped once, never moved or cleared, never after
-- expiry, and the identity fields of a code are immutable.
revoke select on public.registration_codes from authenticated;
grant select (id, organization_id, code, purpose, person_id, expires_at, used_at, created_at)
  on public.registration_codes to authenticated;
drop policy if exists registration_codes_read on public.registration_codes;
create policy registration_codes_read on public.registration_codes for select to authenticated
  using (public.has_permission(organization_id, 'registration.view'));
drop policy if exists registration_codes_insert on public.registration_codes;
create policy registration_codes_insert on public.registration_codes for insert to authenticated
  with check (public.has_permission(organization_id, 'registration.generate')
              and used_at is null
              and expires_at > now()
              and expires_at <= now() + interval '366 days');
alter table public.registration_codes
  add constraint registration_codes_expiry_window check (
    expires_at > created_at and expires_at <= created_at + interval '366 days') not valid,
  add constraint registration_codes_used_window check (
    used_at is null or (used_at >= created_at and used_at <= expires_at)) not valid,
  add constraint registration_codes_purpose_len check (
    char_length(btrim(purpose)) between 1 and 60) not valid;
create or replace function public.registration_code_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.used_at is not null then raise exception 'REGISTRATION_CODE_INVALID'; end if;
    if new.expires_at <= now() then raise exception 'REGISTRATION_CODE_EXPIRED'; end if;
    return new;
  end if;
  if new.organization_id is distinct from old.organization_id
     or new.code is distinct from old.code
     or new.purpose is distinct from old.purpose
     or new.person_id is distinct from old.person_id
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at then
    raise exception 'REGISTRATION_CODE_INVALID';
  end if;
  if old.used_at is not null and new.used_at is distinct from old.used_at then
    raise exception 'REGISTRATION_CODE_USED';
  end if;
  if new.used_at is not null and old.used_at is null then
    if new.used_at > old.expires_at then raise exception 'REGISTRATION_CODE_EXPIRED'; end if;
    if new.used_at > now() + interval '5 minutes' then
      raise exception 'REGISTRATION_CODE_INVALID';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.registration_code_guard() from public, anon, authenticated;
create trigger registration_codes_guard before insert or update on public.registration_codes
  for each row execute function public.registration_code_guard();

-- ---------------------------------------------------------------- manual identifiers
-- Manual issuance mirrors generate_identifier: an inactive scheme
-- issues nothing, the branch must be active and is required when the
-- scheme is branch-scoped, a department-coded scheme cannot be issued
-- by hand (the RPC takes no department), and the caller's
-- registration.generate scope is respected.
create or replace function public.assign_manual_identifier(
  _scheme uuid, _identifier text, _branch uuid default null, _person uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare s public.identifier_schemes; _id uuid;
begin
  select * into s from public.identifier_schemes where id = _scheme;
  if not found then raise exception 'SCHEME_NOT_FOUND'; end if;
  if not public.has_permission(s.organization_id, 'registration.generate', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not s.is_active then raise exception 'SCHEME_INACTIVE'; end if;
  if not s.allow_manual then raise exception 'MANUAL_NOT_ALLOWED'; end if;
  if btrim(coalesce(_identifier, '')) !~ '^[A-Za-z0-9./_-]{1,60}$' then raise exception 'INVALID_IDENTIFIER'; end if;
  if _branch is not null then
    if not exists (select 1 from public.branches
                   where id = _branch and organization_id = s.organization_id and status = 'active') then
      raise exception 'BRANCH_NOT_FOUND';
    end if;
  elsif s.include_branch_code or s.reset_policy in ('per_branch', 'yearly_per_branch') then
    raise exception 'BRANCH_REQUIRED';
  end if;
  if s.include_department_code then raise exception 'DEPARTMENT_REQUIRED'; end if;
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
revoke execute on function public.assign_manual_identifier(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.assign_manual_identifier(uuid, text, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- audit & activity scope
-- Audit/activity rows (whose metadata carries names and codes) are
-- readable only with organization-wide audit_logs.view in that
-- organization, or by platform audit viewers for platform-level
-- entities. A branch-scoped audit grant reads nothing org-wide.
-- Column grants drop correlation_id; metadata is sanitized on write
-- so credential/PII-shaped keys can never enter the trail.
revoke select on public.audit_logs from authenticated;
grant select (id, organization_id, actor_user_id, action, entity_type, entity_id, metadata, created_at)
  on public.audit_logs to authenticated;
drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated
  using ((organization_id is not null
          and public.has_permission(organization_id, 'audit_logs.view'))
      or ((select public.has_platform_permission('platform.audit_logs.view'))
          and (organization_id is null
               or entity_type in ('organizations', 'subscriptions', 'support_access_grants'))));
revoke select on public.activity_logs from authenticated;
grant select (id, organization_id, user_id, activity, metadata, created_at)
  on public.activity_logs to authenticated;
drop policy if exists activity_read on public.activity_logs;
create policy activity_read on public.activity_logs for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id is not null
          and public.has_permission(organization_id, 'audit_logs.view')));
drop policy if exists activity_insert on public.activity_logs;
create policy activity_insert on public.activity_logs for insert to authenticated
  with check (user_id = (select auth.uid())
              and (organization_id is null
                   or public.current_membership(organization_id) is not null)
              and octet_length(metadata::text) <= 2048);
create or replace function public.sanitize_metadata(_v jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case jsonb_typeof(_v)
    when 'object' then coalesce((
      select jsonb_object_agg(k, public.sanitize_metadata(v))
      from jsonb_each(_v) as e(k, v)
      where k !~* '(password|passwd|token|secret|otp|pin|email|phone|national|iban|card)'),
      '{}'::jsonb)
    when 'array' then coalesce((
      select jsonb_agg(public.sanitize_metadata(e))
      from jsonb_array_elements(_v) as e), '[]'::jsonb)
    else _v end
$$;
revoke execute on function public.sanitize_metadata(jsonb) from public, anon, authenticated;
create or replace function public.sanitize_metadata_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.metadata := public.sanitize_metadata(coalesce(new.metadata, '{}'::jsonb));
  return new;
end $$;
revoke execute on function public.sanitize_metadata_guard() from public, anon, authenticated;
create trigger audit_logs_sanitize before insert on public.audit_logs
  for each row execute function public.sanitize_metadata_guard();
create trigger activity_logs_sanitize before insert or update on public.activity_logs
  for each row execute function public.sanitize_metadata_guard();

-- ---------------------------------------------------------------- org-assets objects
-- The bucket is private with 2 MiB raster-only limits (above); object
-- policies now also pin the exact path shape <organization id>/<file>
-- with a raster extension and no nested folders. Reads stay with
-- organization members (signed logo URLs) and platform viewers;
-- writes need organizations.update in that organization. The stored
-- logo_path must point inside the organization's own folder.
alter table public.organizations
  add constraint organizations_logo_path_scope check (
    logo_path is null
    or logo_path ~ ('^' || id::text || '/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$')
  ) not valid;
drop policy if exists org_assets_read on storage.objects;
create policy org_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'org-assets'
         and array_length(storage.foldername(name), 1) = 1
         and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
         and (public.try_uuid((storage.foldername(name))[1]) in (select public.my_org_ids())
              or (select public.has_platform_permission('platform.organizations.view'))));
drop policy if exists org_assets_insert on storage.objects;
create policy org_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-assets'
              and array_length(storage.foldername(name), 1) = 1
              and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
              and public.has_permission(
                    public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
drop policy if exists org_assets_update on storage.objects;
create policy org_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'org-assets'
         and array_length(storage.foldername(name), 1) = 1
         and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
         and public.has_permission(
               public.try_uuid((storage.foldername(name))[1]), 'organizations.update'))
  with check (bucket_id = 'org-assets'
              and array_length(storage.foldername(name), 1) = 1
              and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
              and public.has_permission(
                    public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
drop policy if exists org_assets_delete on storage.objects;
create policy org_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'org-assets'
         and array_length(storage.foldername(name), 1) = 1
         and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
         and public.has_permission(
               public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));

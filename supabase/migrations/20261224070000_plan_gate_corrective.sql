-- =====================================================================
-- MADRASTI · Final corrective migration (plan gate + phase 06/07 fixes)
-- =====================================================================
-- ONE corrective file in the 070000 slot, diff-merged from three
-- sources so none of them overwrites another (see
-- docs/database-security.md, slot registry):
--   * clean-review/agent2-rls plan_feature_gate (was colliding with
--     phase 12 on the 060000 slot): entitlement engine, RPC-only
--     organization_features, plan-change re-sync triggers, and the
--     branch-scope read tightening for tables the chain still read
--     through has_permission_any;
--   * clean-review/phase67-fixes 070000 (F1-F12): live-period
--     entitlement, guardian branch scope, enrollment/capacity and
--     cross-table guards, starter-role repair, suspended-account
--     refusals, registration-code atomic redeem, serialized
--     subscription assignment, activity-log RPC, creation checks;
--   * phase 12 create_organization (notifications/reports starter
--     set), kept whole and given BOTH gates: the inline in-plan
--     insert it already had, plus sync_organization_features.
-- Merge decisions where the sources disagreed (stricter wins):
--   * has_permission/has_permission_any use the gate form, which
--     fails closed for an unknown permission key; the phase67 form
--     treated an unknown key as core (permission_feature null).
--   * can_view/can_manage_guardian and the student_guardians policy
--     use the phase67 form (archived/active status, every linked
--     branch must be manageable, not just one).
--   * permission_feature also maps the phase-12 modules
--     notifications/reports, which neither source knew.
--   * persons/memberships read policies are NOT replaced: the chain
--     already scopes them through person/membership_in_caller_scope,
--     which is branch-aware where the gate form was org-wide only.
--   * audit/activity/registration-code policies use the phase67
--     form (organization-wide permission, no my_org_ids shortcut).
--   * rls_auto_enable is not re-revoked here: the phase-01 guard
--     (20261223233659) owns that revoke.
-- Every statement is safe to re-run. Nothing here creates a table.
-- =====================================================================

-- ---------------------------------------------------------------- F1/F5 entitlement
-- A subscription only entitles while its period is live. TL decision
-- (2026-12-24, integration-final): past_due keeps a documented 30-day
-- grace after period_end (period_end >= current_date - 30), then modules
-- close (core stays). The same 30-day rule is applied consistently by
-- plan_entitles_feature, organization_feature_guard (redefined below),
-- sync_organization_features and guard_enrollment; changing the grace
-- means changing them together.
-- TL decision (same date): plan_entitles_feature / org_feature_enabled /
-- feature_in_current_plan are INTERNAL ONLY -- execute is revoked from
-- authenticated (not only anon/PUBLIC), so no signed-in caller can probe
-- another organization's plan entitlement by id (cross-tenant oracle,
-- the #66 plan_allows_feature rule). Members reach the result only
-- through membership-gated entry points (has_permission,
-- has_permission_any, has_permission_in_department,
-- set_organization_feature), whose security-definer bodies call these
-- helpers as the function owner. A membership check inside the helpers
-- themselves was rejected: legitimate internal callers include platform
-- admins (not members), subscription/plan sync triggers, migration-time
-- seeding and create_organization before the first membership exists,
-- so an in-body check would silently disable entitled modules there.
create or replace function public.plan_entitles_feature(_org uuid, _feature text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.platform_features f
     where f.key = _feature and f.is_available
       and (f.is_core or exists (
         select 1 from public.subscriptions s
         join public.subscription_plans p on p.id = s.plan_id
         where s.organization_id = _org
           and ((s.status in ('trialing', 'active') and s.period_end >= current_date)
             or (s.status = 'past_due' and s.period_end >= current_date - 30))
           and p.features ? _feature))
  )
$$;
revoke execute on function public.plan_entitles_feature(uuid, text)
  from public, anon, authenticated;
grant execute on function public.plan_entitles_feature(uuid, text) to service_role;

-- Effective state: entitled by plan and not switched off by the owner.
-- Internal only, like plan_entitles_feature above (no oracle).
create or replace function public.org_feature_enabled(_org uuid, _feature text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.plan_entitles_feature(_org, _feature)
     and coalesce((select ofe.enabled from public.organization_features ofe
                    where ofe.organization_id = _org and ofe.feature_key = _feature), true)
$$;
revoke execute on function public.org_feature_enabled(uuid, text)
  from public, anon, authenticated;
grant execute on function public.org_feature_enabled(uuid, text) to service_role;

-- Keep the phase-06 policy helper on the same live-period rule.
-- Internal only: it is a direct alias of plan_entitles_feature, so an
-- authenticated grant would reopen the same cross-tenant oracle.
create or replace function public.feature_in_current_plan(_org uuid, _feature_key text)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.plan_entitles_feature(_org, _feature_key)
$$;
revoke execute on function public.feature_in_current_plan(uuid, text)
  from public, anon, authenticated;
grant execute on function public.feature_in_current_plan(uuid, text)
  to service_role;

-- The phase-06 feature guard used period_end >= current_date for every
-- status, so it rejected enabling (or sync-inserting) an in-plan module
-- during the documented past_due 30-day grace that plan_entitles_feature
-- grants. Redefine it on the same entitlement rule; the trigger itself
-- (organization_features_guard) is unchanged.
create or replace function public.organization_feature_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _core boolean; _available boolean;
begin
  if not new.enabled then return new; end if;
  select is_core, is_available into _core, _available
    from public.platform_features where key = new.feature_key;
  if _available is not true then raise exception 'FEATURE_UNAVAILABLE'; end if;
  if _core then return new; end if;
  if not public.plan_entitles_feature(new.organization_id, new.feature_key) then
    raise exception 'FEATURE_NOT_IN_PLAN';
  end if;
  return new;
end $$;
revoke execute on function public.organization_feature_guard()
  from public, anon, authenticated;

-- Which plan feature a permission belongs to; null = core, always on.
-- School-core permissions (students/staff/enrollments) ride the academics
-- module, so disabling academics closes the whole phase-07 surface.
create or replace function public.permission_feature(_perm text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case p.module
           when 'academics' then 'academics'
           when 'students' then 'academics'
           when 'staff' then 'academics'
           when 'enrollments' then 'academics'
           when 'attendance' then 'attendance'
           when 'grades' then 'grades'
           when 'timetable' then 'timetable'
           when 'finance' then 'finance'
           when 'registration' then 'registration'
           when 'audit_logs' then 'audit'
           when 'notifications' then 'notifications'
           when 'reports' then 'reports'
           else null
         end
  from public.permissions p
  where p.key = _perm and p.scope = 'organization'
$$;
revoke execute on function public.permission_feature(text) from public, anon, authenticated;

-- Raw RBAC evaluation (phase-01 logic, unchanged). Internal only: role
-- authority checks use this, because a role may legitimately carry
-- permissions for modules the current plan does not include yet.
create or replace function public.has_permission_raw(_org uuid, _perm text, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with m as (select public.current_membership(_org) as id)
  select coalesce((
    select m.id is not null
      and not exists (
        select 1 from public.user_permission_overrides o
        where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'deny'
          and (o.expires_at is null or o.expires_at > now())
          and (o.branch_id is null or o.branch_id = _branch))
      and (
        exists (
          select 1 from public.user_permission_overrides o
          where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'grant'
            and (o.expires_at is null or o.expires_at > now())
            and (o.branch_id is null or o.branch_id = _branch))
        or exists (
          select 1 from public.user_roles ur
          join public.role_permissions rp on rp.role_id = ur.role_id
          where ur.membership_id = m.id and rp.permission_key = _perm
            and (ur.scope_type = 'organization'
              or (_branch is not null and ur.scope_type = 'branch' and ur.branch_id = _branch)
              or (_branch is not null and ur.scope_type = 'department' and exists (
                    select 1 from public.departments d where d.id = ur.department_id and d.branch_id = _branch))))
      )
    from m), false)
$$;
revoke execute on function public.has_permission_raw(uuid, text, uuid) from public, anon, authenticated;

create or replace function public.has_permission_any_raw(_org uuid, _perm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with m as (select public.current_membership(_org) as id)
  select coalesce((
    select m.id is not null
      and not exists (
        select 1 from public.user_permission_overrides o
        where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'deny'
          and (o.expires_at is null or o.expires_at > now()) and o.branch_id is null)
      and (
        exists (
          select 1 from public.user_permission_overrides o
          where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'grant'
            and (o.expires_at is null or o.expires_at > now()))
        or exists (
          select 1 from public.user_roles ur
          join public.role_permissions rp on rp.role_id = ur.role_id
          where ur.membership_id = m.id and rp.permission_key = _perm)
      )
    from m), false)
$$;
revoke execute on function public.has_permission_any_raw(uuid, text) from public, anon, authenticated;

-- The gate itself: every RLS policy and RPC built on has_permission /
-- has_permission_any now also requires the permission's module to be
-- entitled and switched on. Unknown permissions fail closed.
create or replace function public.has_permission(_org uuid, _perm text, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.has_permission_raw(_org, _perm, _branch)
     and coalesce(
           (select case when public.permission_feature(_perm) is null then true
                        else public.org_feature_enabled(_org, public.permission_feature(_perm)) end
             from public.permissions p where p.key = _perm and p.scope = 'organization'),
           false)
$$;
revoke execute on function public.has_permission(uuid, text, uuid) from public, anon;
grant execute on function public.has_permission(uuid, text, uuid) to authenticated, service_role;

create or replace function public.has_permission_any(_org uuid, _perm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.has_permission_any_raw(_org, _perm)
     and coalesce(
           (select case when public.permission_feature(_perm) is null then true
                        else public.org_feature_enabled(_org, public.permission_feature(_perm)) end
             from public.permissions p where p.key = _perm and p.scope = 'organization'),
           false)
$$;
revoke execute on function public.has_permission_any(uuid, text) from public, anon;
grant execute on function public.has_permission_any(uuid, text) to authenticated, service_role;

-- A role may only be handed out by someone who holds every permission in
-- it (raw RBAC: plan gating must not block assigning the owner role).
create or replace function public.role_within_authority(_org uuid, _role uuid, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.roles r where r.id = _role and r.organization_id = _org and r.scope = 'organization')
    and not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = _role and not public.has_permission_raw(_org, rp.permission_key, _branch))
$$;
revoke execute on function public.role_within_authority(uuid, uuid, uuid) from public, anon;
grant execute on function public.role_within_authority(uuid, uuid, uuid) to authenticated, service_role;

-- F1 migration-failure half, re-asserted defensively: academics ships in
-- every seeded plan and entitled tenants get it enabled, so applying
-- phase 07 (or this file) over existing organizations cannot trip the
-- feature guard. Custom plans without academics stay gated, not broken.
update public.subscription_plans
   set features = features || '["academics"]'::jsonb
 where code in ('starter', 'growth', 'enterprise') and not (features ? 'academics');
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, 'academics', true from public.organizations o
 where public.plan_entitles_feature(o.id, 'academics')
on conflict (organization_id, feature_key) do nothing;

-- Suspended organizations / accounts lose direct reads too (same rule as
-- current_membership). my_context() does not use this, so the suspended
-- explanation screen keeps working.
create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select m.organization_id
  from public.organization_memberships m
  join public.organizations o on o.id = m.organization_id
  join public.user_accounts ua on ua.id = m.user_id
  where m.user_id = (select auth.uid())
    and m.status = 'active' and o.status = 'active' and ua.status = 'active'
$$;
revoke execute on function public.my_org_ids() from public, anon;
grant execute on function public.my_org_ids() to authenticated, service_role;

-- ---------------------------------------------------------------- feature rows: RPC-only
-- A downgrade must not erase the owner's preference: sync marks
-- plan-disabled rows; a later upgrade re-enables exactly those, while
-- an owner's own toggle (disabled_by_plan = false) survives.
alter table public.organization_features
  add column if not exists disabled_by_plan boolean not null default false;
create or replace function public.sync_organization_features(_org uuid, _plan_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true
    from public.platform_features f
    join public.subscription_plans p on p.id = _plan_id
   where f.is_available and (f.is_core or p.features ? f.key)
  on conflict (organization_id, feature_key) do nothing;
  update public.organization_features ofeat
     set enabled = true, disabled_by_plan = false, updated_at = now()
    from public.platform_features f, public.subscription_plans p
   where ofeat.organization_id = _org and ofeat.feature_key = f.key
     and p.id = _plan_id and ofeat.disabled_by_plan
     and (f.is_core or p.features ? f.key);
  update public.organization_features ofeat
     set enabled = false, disabled_by_plan = true, updated_at = now()
    from public.platform_features f, public.subscription_plans p
   where ofeat.organization_id = _org and ofeat.feature_key = f.key
     and p.id = _plan_id and ofeat.enabled
     and not f.is_core and not (p.features ? f.key);
end $$;
revoke execute on function public.sync_organization_features(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.sync_organization_features(uuid, uuid) to service_role;

-- One-argument sync (gate form, delegating): resolve the organization's
-- current subscription plan and run the two-argument sync, so trigger
-- re-syncs on subscription/plan changes get the same disabled_by_plan
-- semantics as platform_assign_subscription. With no live subscription
-- only core features are entitled; seed those rows and leave the rest
-- to the entitlement check, which already fails closed.
create or replace function public.sync_organization_features(_org uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _plan uuid;
begin
  select s.plan_id into _plan
    from public.subscriptions s
   where s.organization_id = _org
     and ((s.status in ('trialing', 'active') and s.period_end >= current_date)
       or (s.status = 'past_due' and s.period_end >= current_date - 30))
   order by s.period_end desc
   limit 1;
  if _plan is not null then
    perform public.sync_organization_features(_org, _plan);
  else
    insert into public.organization_features (organization_id, feature_key, enabled)
    select _org, f.key, true
      from public.platform_features f
     where f.is_available and f.is_core
    on conflict (organization_id, feature_key) do nothing;
  end if;
end $$;
revoke execute on function public.sync_organization_features(uuid) from public, anon, authenticated;
grant execute on function public.sync_organization_features(uuid) to service_role;

create or replace function public.set_organization_feature(_org uuid, _feature text, _enabled boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare f public.platform_features;
begin
  if not public.has_permission(_org, 'organizations.manage')
     and not public.has_platform_permission('platform.organizations.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into f from public.platform_features where key = _feature;
  if not found or not f.is_available then raise exception 'FEATURE_NOT_FOUND'; end if;
  if _enabled is null then raise exception 'INVALID_VALUE'; end if;
  if f.is_core and not _enabled then raise exception 'FEATURE_CORE'; end if;
  if _enabled and not public.plan_entitles_feature(_org, _feature) then
    raise exception 'FEATURE_NOT_IN_PLAN' using errcode = '42501';
  end if;
  -- A manual toggle is the owner's preference: it clears any
  -- plan-disabled marker so a later upgrade cannot flip it back.
  insert into public.organization_features (organization_id, feature_key, enabled, updated_by, updated_at)
  values (_org, _feature, _enabled, auth.uid(), now())
  on conflict (organization_id, feature_key)
  do update set enabled = excluded.enabled, disabled_by_plan = false,
                updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;
revoke execute on function public.set_organization_feature(uuid, text, boolean) from public, anon;
grant execute on function public.set_organization_feature(uuid, text, boolean) to authenticated, service_role;

-- Direct writes are closed for everyone except trusted database code:
-- the owner toggles through the RPC above, never around the plan.
drop policy if exists organization_features_insert on public.organization_features;
drop policy if exists organization_features_update on public.organization_features;
revoke insert, update, delete on public.organization_features from public, anon, authenticated;
revoke insert (organization_id, feature_key, enabled, updated_by),
       update (enabled, updated_by, updated_at)
  on public.organization_features from authenticated;

-- ---------------------------------------------------------------- plan seeds + backfill
-- Seeded plans carry every school module that exists, phase-12
-- notifications/reports included (union, so any platform customization
-- already stored is preserved). Audit stays a growth/enterprise
-- feature, as seeded in phase 01. Then every existing organization is
-- re-synced against its current plan.
update public.subscription_plans p
   set features = (
     select jsonb_agg(distinct v)
     from jsonb_array_elements_text(
       p.features || '["academics","attendance","grades","timetable","finance","notifications","reports"]'::jsonb) as v)
 where p.code in ('starter', 'growth', 'enterprise');

do $$ declare _o uuid; begin
  for _o in select id from public.organizations loop
    perform public.sync_organization_features(_o);
  end loop;
end $$;

-- ---------------------------------------------------------------- re-sync on plan change
create or replace function public.sync_features_on_subscription_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.sync_organization_features(new.organization_id);
  return null;
end $$;
revoke execute on function public.sync_features_on_subscription_change() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'subscriptions_sync_features'
               and tgrelid = 'public.subscriptions'::regclass and not tgisinternal) then
    execute 'drop trigger subscriptions_sync_features on public.subscriptions';
  end if;
end $$;
create trigger subscriptions_sync_features
  after insert or update of plan_id, status on public.subscriptions
  for each row execute function public.sync_features_on_subscription_change();

create or replace function public.sync_features_on_plan_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org uuid;
begin
  for _org in
    select distinct s.organization_id from public.subscriptions s
    where s.plan_id = new.id and s.status in ('trialing', 'active', 'past_due')
  loop
    perform public.sync_organization_features(_org);
  end loop;
  return null;
end $$;
revoke execute on function public.sync_features_on_plan_change() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'subscription_plans_sync_features'
               and tgrelid = 'public.subscription_plans'::regclass and not tgisinternal) then
    execute 'drop trigger subscription_plans_sync_features on public.subscription_plans';
  end if;
end $$;
create trigger subscription_plans_sync_features
  after update of features on public.subscription_plans
  for each row execute function public.sync_features_on_plan_change();

-- ---------------------------------------------------------------- create_organization (final)
-- Phase-12 starter set (notifications/reports included), gated twice:
-- the inline in-plan insert below, then sync_organization_features.
-- The subscription insert above already fires the re-sync trigger, so
-- the inline insert is conflict-tolerant; sync keeps the
-- disabled_by_plan bookkeeping in one place.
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
  -- Only core or in-plan features start enabled (notifications and
  -- reports included only when the plan carries them).
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true
    from public.platform_features f
    join public.subscription_plans p on p.id = _plan_id
   where f.is_available and (f.is_core or p.features ? f.key)
  on conflict (organization_id, feature_key) do nothing;
  perform public.sync_organization_features(_org);

  for _r in select * from (values
      ('owner', 'مالك المؤسسة', 'Organization owner', true),
      ('admin', 'مدير النظام', 'Administrator', false),
      ('academic_admin', 'مدير الشؤون الأكاديمية', 'Academic administrator', false),
      ('branch_manager', 'مدير فرع', 'Branch manager', false),
      ('accountant', 'محاسب', 'Accountant', false),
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
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage','notifications.view','notifications.send','reports.view','reports.export'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage',
           'finance.view','finance.invoice','finance.collect','notifications.view','notifications.send','reports.view','reports.export'))
      or (_r.key = 'accountant' and p.key in
          ('organizations.view','branches.view','students.view','enrollments.view',
           'finance.view','finance.manage','finance.invoice','finance.collect','finance.correct','notifications.view','reports.view','reports.export'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record','grades.view',
           'timetable.view','finance.view','finance.collect','notifications.view','reports.view','reports.export'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record',
           'grades.view','grades.record','timetable.view','notifications.view'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view','grades.view','timetable.view','finance.view','notifications.view','reports.view')));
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

-- ---------------------------------------------------------------- branch-scope read tightening
-- Tables the chain still read through has_permission_any (any branch)
-- now need the organization-wide permission, or the row's own branch:
-- user_roles/overrides/access, departments/positions, and the
-- organization-wide ledgers (subscriptions/invoices/usage).
-- persons/memberships keep the chain's caller-scope helpers (see
-- header); audit/activity/registration keep the phase67 form below.
drop policy if exists user_roles_read on public.user_roles;
create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids())
          and (public.has_permission(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)))
      or (organization_id is null and (select public.has_platform_permission('platform.organizations.view'))));

drop policy if exists overrides_read on public.user_permission_overrides;
create policy overrides_read on public.user_permission_overrides for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));

drop policy if exists branch_access_read on public.user_branch_access;
create policy branch_access_read on public.user_branch_access for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));

drop policy if exists department_access_read on public.user_department_access;
create policy department_access_read on public.user_department_access for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));

-- Departments / positions follow their branch (organization-wide rows stay
-- visible to any departments.view holder).
drop policy if exists departments_read on public.departments;
create policy departments_read on public.departments for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission(organization_id, 'departments.view', branch_id)
              or (branch_id is null and public.has_permission_any(organization_id, 'departments.view'))));
drop policy if exists positions_read on public.positions;
create policy positions_read on public.positions for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and exists (select 1 from public.departments d
                      where d.id = department_id and d.organization_id = organization_id
                        and (public.has_permission(organization_id, 'departments.view', d.branch_id)
                             or (d.branch_id is null
                                 and public.has_permission_any(organization_id, 'departments.view')))));

-- Organization-wide ledgers need organization-wide permission.
drop policy if exists subscriptions_read on public.subscriptions;
create policy subscriptions_read on public.subscriptions for select to authenticated
  using (public.has_permission(organization_id, 'subscriptions.view')
      or (select public.has_platform_permission('platform.organizations.view')));
drop policy if exists invoices_read on public.subscription_invoices;
create policy invoices_read on public.subscription_invoices for select to authenticated
  using (public.has_permission(organization_id, 'subscriptions.view')
      or (select public.has_platform_permission('platform.organizations.view')));
drop policy if exists usage_read on public.usage_metrics;
create policy usage_read on public.usage_metrics for select to authenticated
  using (public.has_permission(organization_id, 'subscriptions.view')
      or (select public.has_platform_permission('platform.organizations.view')));


-- ---------------------------------------------------------------- F2/F7 guardian scope
-- Guardians follow their students' branches. An unlinked guardian is
-- organization-level data: only an organization-wide students permission
-- reaches it, never a single-branch grant.
create or replace function public.can_view_guardian(_guardian uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.guardians g
    join public.student_guardians sg on sg.guardian_id = g.id
    join public.students s on s.id = sg.student_id
    where g.id = _guardian and g.status = 'active' and s.status <> 'archived'
      and public.has_permission(s.organization_id, 'students.view', s.branch_id))
    or exists (
    select 1 from public.guardians g
    where g.id = _guardian
      and not exists (select 1 from public.student_guardians sg where sg.guardian_id = g.id)
      and public.has_permission(g.organization_id, 'students.view'))
$$;
revoke execute on function public.can_view_guardian(uuid) from public, anon;
grant execute on function public.can_view_guardian(uuid) to authenticated, service_role;

-- Managing a guardian shared across branches requires managing every
-- linked student's branch (or holding the organization-wide permission,
-- which satisfies every branch check).
create or replace function public.can_manage_guardian(_guardian uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.guardians g
    where g.id = _guardian
      and (
        (exists (select 1 from public.student_guardians sg where sg.guardian_id = g.id)
         and not exists (
           select 1 from public.student_guardians sg
           join public.students s on s.id = sg.student_id
           where sg.guardian_id = g.id
             and not public.has_permission(s.organization_id, 'students.manage', s.branch_id)))
        or (not exists (select 1 from public.student_guardians sg where sg.guardian_id = g.id)
            and public.has_permission(g.organization_id, 'students.manage'))))
$$;
revoke execute on function public.can_manage_guardian(uuid) from public, anon;
grant execute on function public.can_manage_guardian(uuid) to authenticated, service_role;

drop policy if exists guardians_read on public.guardians;
create policy guardians_read on public.guardians for select to authenticated
  using ((organization_id in (select public.my_org_ids()) and public.can_view_guardian(id))
      or public.has_support_access(organization_id));
drop policy if exists guardians_update on public.guardians;
create policy guardians_update on public.guardians for update to authenticated
  using (public.can_manage_guardian(id))
  with check (public.can_manage_guardian(id));

drop policy if exists student_guardians_read on public.student_guardians;
create policy student_guardians_read on public.student_guardians for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and exists (select 1 from public.students s
                       where s.id = student_id and s.organization_id = organization_id
                         and s.status <> 'archived'
                         and public.has_permission(organization_id, 'students.view', s.branch_id)))
      or public.has_support_access(organization_id));

-- F7: person rows behind archived records are view-only history; editing
-- a shared guardian's person needs every linked branch; a person who is
-- also a signed-in member (owner/staff account) is never editable through
-- the school path, only through users.update.
create or replace function public.can_view_school_person(_person uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.students s
     where s.person_id = _person and s.status <> 'archived'
       and public.has_permission(s.organization_id, 'students.view', s.branch_id))
    or exists (
    select 1 from public.guardians g
     where g.person_id = _person and public.can_view_guardian(g.id))
    or exists (
    select 1 from public.staff_members m
     where m.person_id = _person
       and public.has_permission(m.organization_id, 'staff.view', m.branch_id))
$$;
revoke execute on function public.can_view_school_person(uuid) from public, anon;
grant execute on function public.can_view_school_person(uuid) to authenticated, service_role;

create or replace function public.can_manage_school_person(_person uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (
      select 1 from public.organization_memberships m
       where m.person_id = _person and m.user_id is not null)
    and (
    exists (
      select 1 from public.students s
       where s.person_id = _person and s.status <> 'archived'
         and public.has_permission(s.organization_id, 'students.manage', s.branch_id))
    or exists (
      select 1 from public.guardians g
       where g.person_id = _person and g.status = 'active'
         and public.can_manage_guardian(g.id))
    or exists (
      select 1 from public.staff_members m
       where m.person_id = _person and m.status <> 'archived'
         and public.has_permission(m.organization_id, 'staff.manage', m.branch_id)))
$$;
revoke execute on function public.can_manage_school_person(uuid) from public, anon;
grant execute on function public.can_manage_school_person(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- F3/F5 enrollment guard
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

-- F3: capacity may never shrink below the enrolled headcount.
create or replace function public.guard_section_capacity() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _count integer;
begin
  if new.capacity < old.capacity then
    select count(*) into _count from public.enrollments
     where class_section_id = new.id and status = 'enrolled';
    if new.capacity < _count then
      raise exception 'SECTION_CAPACITY_BELOW_ENROLLED';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_section_capacity() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'class_sections_guard_capacity'
               and tgrelid = 'public.class_sections'::regclass and not tgisinternal) then
    execute 'drop trigger class_sections_guard_capacity on public.class_sections';
  end if;
end $$;
create trigger class_sections_guard_capacity
  before update of capacity on public.class_sections
  for each row execute function public.guard_section_capacity();

-- ---------------------------------------------------------------- F6 cross-table invariants
-- Direct updates keep the same invariants the enrollment guard assumes.
create or replace function public.guard_class_section() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _staff public.staff_members;
begin
  if tg_op = 'UPDATE'
     and (new.branch_id is distinct from old.branch_id
       or new.academic_year_id is distinct from old.academic_year_id
       or new.grade_level_id is distinct from old.grade_level_id)
     and exists (select 1 from public.enrollments e
                  where e.class_section_id = new.id
                    and e.status in ('applied','accepted','waitlisted','enrolled')) then
    raise exception 'SECTION_HAS_ENROLLMENTS';
  end if;
  if new.homeroom_staff_id is not null
     and (tg_op = 'INSERT' or new.homeroom_staff_id is distinct from old.homeroom_staff_id
          or new.branch_id is distinct from old.branch_id) then
    select * into _staff from public.staff_members
     where id = new.homeroom_staff_id and organization_id = new.organization_id;
    if not found then raise exception 'STAFF_NOT_FOUND'; end if;
    if _staff.status not in ('active','on_leave') then raise exception 'STAFF_INACTIVE'; end if;
    if _staff.branch_id is not null and _staff.branch_id <> new.branch_id then
      raise exception 'HOMEROOM_BRANCH_MISMATCH';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_class_section() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'class_sections_guard_invariants'
               and tgrelid = 'public.class_sections'::regclass and not tgisinternal) then
    execute 'drop trigger class_sections_guard_invariants on public.class_sections';
  end if;
end $$;
create trigger class_sections_guard_invariants
  before insert or update on public.class_sections
  for each row execute function public.guard_class_section();

create or replace function public.guard_student() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- pg_trigger_depth() > 1 is the enrollment sync trigger, the one writer
  -- allowed to move a student into enrolled/graduated.
  if pg_trigger_depth() <= 1 and new.status is distinct from old.status
     and new.status in ('enrolled','graduated') then
    raise exception 'STUDENT_STATUS_VIA_ENROLLMENT';
  end if;
  if new.branch_id is distinct from old.branch_id
     and exists (select 1 from public.enrollments e
                  where e.student_id = new.id
                    and e.status in ('applied','accepted','waitlisted','enrolled')) then
    raise exception 'STUDENT_HAS_ENROLLMENTS';
  end if;
  if new.status = 'archived' and old.status <> 'archived'
     and exists (select 1 from public.enrollments e
                  where e.student_id = new.id and e.status = 'enrolled') then
    raise exception 'STUDENT_HAS_ENROLLMENTS';
  end if;
  return new;
end $$;
revoke execute on function public.guard_student() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'students_guard_invariants'
               and tgrelid = 'public.students'::regclass and not tgisinternal) then
    execute 'drop trigger students_guard_invariants on public.students';
  end if;
end $$;
create trigger students_guard_invariants
  before update on public.students
  for each row execute function public.guard_student();

create or replace function public.guard_staff_member() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _dept_branch uuid; _pos_dept uuid;
begin
  if new.department_id is not null then
    select branch_id into _dept_branch from public.departments
     where id = new.department_id and organization_id = new.organization_id;
    if not found then raise exception 'DEPARTMENT_NOT_FOUND'; end if;
    if _dept_branch is not null and _dept_branch is distinct from new.branch_id then
      raise exception 'STAFF_DEPARTMENT_BRANCH_MISMATCH';
    end if;
  end if;
  if new.position_id is not null then
    select department_id into _pos_dept from public.positions
     where id = new.position_id and organization_id = new.organization_id;
    if not found then raise exception 'POSITION_NOT_FOUND'; end if;
    if _pos_dept is not null and _pos_dept is distinct from new.department_id then
      raise exception 'STAFF_POSITION_DEPARTMENT_MISMATCH';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.status = 'archived' and old.status <> 'archived'
     and exists (select 1 from public.class_sections cs
                  where cs.homeroom_staff_id = new.id and cs.status = 'active') then
    raise exception 'STAFF_IS_HOMEROOM';
  end if;
  return new;
end $$;
revoke execute on function public.guard_staff_member() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'staff_members_guard_invariants'
               and tgrelid = 'public.staff_members'::regclass and not tgisinternal) then
    execute 'drop trigger staff_members_guard_invariants on public.staff_members';
  end if;
end $$;
create trigger staff_members_guard_invariants
  before insert or update on public.staff_members
  for each row execute function public.guard_staff_member();

create or replace function public.guard_academic_year() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.academic_terms t
              where t.academic_year_id = new.id
                and (t.starts_on < new.starts_on or t.ends_on > new.ends_on)) then
    raise exception 'TERM_OUTSIDE_YEAR';
  end if;
  return new;
end $$;
revoke execute on function public.guard_academic_year() from public, anon, authenticated;
-- Deferred to commit: moving a year and then its terms in one transaction
-- is legitimate; only a committed state with a term outside its year fails.
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'academic_years_guard_terms'
               and tgrelid = 'public.academic_years'::regclass and not tgisinternal) then
    execute 'drop trigger academic_years_guard_terms on public.academic_years';
  end if;
end $$;
create constraint trigger academic_years_guard_terms
  after update of starts_on, ends_on on public.academic_years
  deferrable initially deferred
  for each row execute function public.guard_academic_year();

create or replace function public.guard_department() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.branch_id is distinct from old.branch_id
     and exists (select 1 from public.staff_members m
                  where m.department_id = new.id and m.status <> 'archived'
                    and new.branch_id is not null
                    and m.branch_id is distinct from new.branch_id) then
    raise exception 'DEPARTMENT_HAS_STAFF';
  end if;
  return new;
end $$;
revoke execute on function public.guard_department() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'departments_guard_invariants'
               and tgrelid = 'public.departments'::regclass and not tgisinternal) then
    execute 'drop trigger departments_guard_invariants on public.departments';
  end if;
end $$;
create trigger departments_guard_invariants
  before update of branch_id on public.departments
  for each row execute function public.guard_department();

create or replace function public.guard_position() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.department_id is distinct from old.department_id
     and exists (select 1 from public.staff_members m
                  where m.position_id = new.id and m.status <> 'archived'
                    and new.department_id is not null
                    and m.department_id is distinct from new.department_id) then
    raise exception 'POSITION_HAS_STAFF';
  end if;
  return new;
end $$;
revoke execute on function public.guard_position() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'positions_guard_invariants'
               and tgrelid = 'public.positions'::regclass and not tgisinternal) then
    execute 'drop trigger positions_guard_invariants on public.positions';
  end if;
end $$;
create trigger positions_guard_invariants
  before update of department_id on public.positions
  for each row execute function public.guard_position();

create or replace function public.guard_branch() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status in ('inactive','archived') and old.status = 'active'
     and exists (select 1 from public.enrollments e
                  where e.branch_id = new.id and e.status = 'enrolled') then
    raise exception 'BRANCH_HAS_ENROLLMENTS';
  end if;
  return new;
end $$;
revoke execute on function public.guard_branch() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'branches_guard_invariants'
               and tgrelid = 'public.branches'::regclass and not tgisinternal) then
    execute 'drop trigger branches_guard_invariants on public.branches';
  end if;
end $$;
create trigger branches_guard_invariants
  before update of status on public.branches
  for each row execute function public.guard_branch();

-- ---------------------------------------------------------------- F4 starter-role repair
-- Phase 07 widened every role whose key matched a starter key, including
-- narrow custom roles an organization had created earlier under the same
-- key. A role is provably custom when its names differ from the starter
-- names for that key; strip exactly the phase-07 permission sets from
-- those. Same-key + same-name roles are indistinguishable from starters
-- and are left untouched (documented residual, owner review).
create or replace function public.repair_starter_role_widening() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _n integer;
begin
  with starter(key, name_ar, name_en, perms) as (values
    ('owner', 'مالك المؤسسة', 'Organization owner',
      array['academics.view','academics.manage','students.view','students.manage','staff.view','staff.manage',
            'enrollments.view','enrollments.manage','attendance.view','attendance.record','attendance.approve',
            'attendance.correct','grades.view','grades.record','grades.approve','grades.publish','grades.correct',
            'timetable.view','timetable.manage','finance.view','finance.manage','finance.invoice',
            'finance.collect','finance.correct']),
    ('admin', 'مدير النظام', 'Administrator',
      array['academics.view','academics.manage','students.view','students.manage','staff.view','staff.manage',
            'enrollments.view','enrollments.manage','attendance.view','attendance.record','attendance.approve',
            'attendance.correct','grades.view','grades.record','grades.approve','grades.publish','grades.correct',
            'timetable.view','timetable.manage','finance.view','finance.manage','finance.invoice',
            'finance.collect','finance.correct']),
    ('branch_manager', 'مدير فرع', 'Branch manager',
      array['academics.view','students.view','students.manage','staff.view','staff.manage','enrollments.view','enrollments.manage']),
    ('registrar', 'مسؤول التسجيل', 'Registrar',
      array['academics.view','students.view','students.manage','enrollments.view','enrollments.manage']),
    ('viewer', 'مطّلع', 'Viewer',
      array['academics.view','students.view','staff.view','enrollments.view']),
    ('academic_admin', 'مدير الشؤون الأكاديمية', 'Academic administrator',
      array['organizations.view','branches.view','departments.view','users.view','registration.view',
            'registration.generate','academics.view','academics.manage','students.view','students.manage',
            'staff.view','staff.manage','enrollments.view','enrollments.manage']),
    ('teacher', 'معلم', 'Teacher',
      array['organizations.view','branches.view','departments.view','academics.view','students.view',
            'staff.view','enrollments.view']))
  delete from public.role_permissions rp
   using public.roles r, starter s
   where rp.role_id = r.id and r.scope = 'organization' and r.organization_id is not null
     and r.key = s.key and not r.is_system
     and (r.name_ar is distinct from s.name_ar or r.name_en is distinct from s.name_en)
     and rp.permission_key = any (s.perms);
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.repair_starter_role_widening() from public, anon, authenticated;
grant execute on function public.repair_starter_role_widening() to service_role;
do $$ begin perform public.repair_starter_role_widening(); end $$;

-- ---------------------------------------------------------------- F8 suspended accounts
-- A suspended account must never consume the one-time platform claim or
-- activate memberships: both fail before any write, so setup stays open
-- for the operator to reactivate or re-allowlist.
create or replace function public.claim_platform_admin() returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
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
  if exists (select 1 from public.user_accounts where id = _uid and status <> 'active') then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = '42501';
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

create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _uid uuid := auth.uid(); _email text := lower(nullif(auth.jwt()->>'email', '')); _n integer := 0;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if _email is null or not public.caller_email_confirmed() then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_accounts where id = _uid and status <> 'active') then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = '42501';
  end if;
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(_email, '@', 1))
  on conflict (id) do update set last_seen_at = now();
  update public.organization_memberships m
     set user_id = _uid, status = 'active', activated_at = now()
   where m.status = 'invited' and m.user_id is null and lower(m.invite_email) = _email
     and m.invited_at > now() - interval '30 days'
     and exists (select 1 from public.organizations o
                 where o.id = m.organization_id and o.status = 'active')
     and not exists (select 1 from public.organization_memberships x
                     where x.organization_id = m.organization_id and x.user_id = _uid);
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.accept_invitations() from public, anon;
grant execute on function public.accept_invitations() to authenticated, service_role;

-- ---------------------------------------------------------------- F9 registration codes
-- created_by is pinned to the caller, codes lengthen to 16 hex chars
-- (64 bits), and consumption is one atomic RPC stamp: a code can never
-- be verified-then-reused because used_at moves exactly once.
alter table public.registration_codes
  alter column code set default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));

create or replace function public.registration_code_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.created_by := auth.uid(); end if;
    if new.used_at is not null then raise exception 'REGISTRATION_CODE_INVALID'; end if;
    if new.expires_at <= now() then raise exception 'REGISTRATION_CODE_EXPIRED'; end if;
    if new.expires_at > now() + interval '366 days' then
      raise exception 'REGISTRATION_CODE_INVALID';
    end if;
    if char_length(btrim(coalesce(new.purpose, ''))) not between 1 and 60 then
      raise exception 'REGISTRATION_CODE_INVALID';
    end if;
    return new;
  end if;
  if new.organization_id is distinct from old.organization_id
     or new.code is distinct from old.code
     or new.purpose is distinct from old.purpose
     or new.person_id is distinct from old.person_id
     or new.expires_at is distinct from old.expires_at
     or new.created_by is distinct from old.created_by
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
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'registration_codes_guard'
               and tgrelid = 'public.registration_codes'::regclass and not tgisinternal) then
    execute 'drop trigger registration_codes_guard on public.registration_codes';
  end if;
end $$;
create trigger registration_codes_guard before insert or update on public.registration_codes
  for each row execute function public.registration_code_guard();

-- Codes are organization-level credentials (merged phase-06 rule,
-- re-asserted so the integration stack matches main).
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

create or replace function public.redeem_registration_code(_org uuid, _code text)
returns table (person_id uuid, purpose text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.has_permission(_org, 'registration.generate') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query
    update public.registration_codes c
       set used_at = now()
     where c.organization_id = _org
       and c.code = upper(btrim(coalesce(_code, '')))
       and c.used_at is null
       and c.expires_at > now()
    returning c.person_id, c.purpose;
  if not found then raise exception 'REGISTRATION_CODE_INVALID'; end if;
end $$;
revoke execute on function public.redeem_registration_code(uuid, text) from public, anon;
grant execute on function public.redeem_registration_code(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------- F10 subscription + org validation
-- Assignment is serialized on the organization row: two concurrent
-- assignments queue instead of one dying on the one-current index, and
-- sync_organization_features (phase 06) activates newly entitled modules
-- on upgrade while disabling out-of-plan ones on downgrade.
create or replace function public.platform_assign_subscription(
  _org uuid, _plan_id uuid, _status text, _period_end date,
  _max_branches integer default null, _max_users integer default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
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
  perform 1 from public.organizations where id = _org and status <> 'archived' for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;
  update public.subscriptions set status = 'canceled'
   where organization_id = _org and status in ('trialing','active','past_due');
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, max_branches_override, max_users_override, created_by)
  values (_org, _plan_id, _status, current_date, _period_end, _max_branches, _max_users, auth.uid())
  returning id into _id;
  perform public.sync_organization_features(_org, _plan_id);
  return _id;
end $$;
revoke execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) from public, anon;
grant execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) to authenticated, service_role;

-- Timezone/locale/country/currency are validated against the platform's
-- supported lists on every write, so create_organization (every phase
-- copy) and direct updates share one rule and generate_identifier can
-- never meet an invalid timezone later.
create or replace function public.guard_organization_locale() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _countries jsonb; _currencies jsonb;
begin
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'INVALID_TIMEZONE';
  end if;
  select supported_countries, supported_currencies into _countries, _currencies
    from public.platform_settings where id;
  if _countries is not null and not (_countries ? upper(new.country_code)) then
    raise exception 'INVALID_COUNTRY';
  end if;
  if _currencies is not null and not (_currencies ? upper(new.currency_code)) then
    raise exception 'INVALID_CURRENCY';
  end if;
  return new;
end $$;
revoke execute on function public.guard_organization_locale() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'organizations_guard_locale'
               and tgrelid = 'public.organizations'::regclass and not tgisinternal) then
    execute 'drop trigger organizations_guard_locale on public.organizations';
  end if;
end $$;
create trigger organizations_guard_locale
  before insert or update of timezone, locale, country_code, currency_code
  on public.organizations
  for each row execute function public.guard_organization_locale();

-- ---------------------------------------------------------------- F11 activity log
-- Metadata is sanitized by key AND by value shape: an email or phone
-- number hiding under an innocent key like "note" is redacted too.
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

create or replace function public.sanitize_metadata_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.metadata := public.sanitize_metadata(coalesce(new.metadata, '{}'::jsonb));
  return new;
end $$;
revoke execute on function public.sanitize_metadata_guard() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'audit_logs_sanitize'
               and tgrelid = 'public.audit_logs'::regclass and not tgisinternal) then
    execute 'drop trigger audit_logs_sanitize on public.audit_logs';
  end if;
end $$;
create trigger audit_logs_sanitize before insert on public.audit_logs
  for each row execute function public.sanitize_metadata_guard();
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'activity_logs_sanitize'
               and tgrelid = 'public.activity_logs'::regclass and not tgisinternal) then
    execute 'drop trigger activity_logs_sanitize on public.activity_logs';
  end if;
end $$;
create trigger activity_logs_sanitize before insert or update on public.activity_logs
  for each row execute function public.sanitize_metadata_guard();

-- Clients no longer insert activity rows directly (free-form activity +
-- metadata was an injection channel into the audit readers' view); the
-- one RPC pins the actor, the membership, the size and the sanitizer.
revoke insert on public.activity_logs from authenticated;
drop policy if exists activity_insert on public.activity_logs;
create or replace function public.log_activity(_org uuid, _activity text, _metadata jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if coalesce(_activity, '') !~ '^[a-z][a-z0-9_.]{1,59}$' then
    raise exception 'INVALID_ACTIVITY';
  end if;
  if _org is not null and public.current_membership(_org) is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if octet_length(coalesce(_metadata, '{}'::jsonb)::text) > 2048 then
    raise exception 'INVALID_ACTIVITY';
  end if;
  insert into public.activity_logs (organization_id, user_id, activity, metadata)
  values (_org, auth.uid(), _activity, public.sanitize_metadata(coalesce(_metadata, '{}'::jsonb)))
  returning id into _id;
  return _id;
end $$;
revoke execute on function public.log_activity(uuid, text, jsonb) from public, anon;
grant execute on function public.log_activity(uuid, text, jsonb) to authenticated, service_role;

-- Audit/activity reads are organization-wide only (merged phase-06 rule,
-- re-asserted): a branch-scoped audit grant reads nothing org-wide.
drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated
  using ((organization_id is not null
          and public.has_permission(organization_id, 'audit_logs.view'))
      or ((select public.has_platform_permission('platform.audit_logs.view'))
          and (organization_id is null
               or entity_type in ('organizations', 'subscriptions', 'support_access_grants'))));
drop policy if exists activity_read on public.activity_logs;
create policy activity_read on public.activity_logs for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id is not null
          and public.has_permission(organization_id, 'audit_logs.view')));

-- ---------------------------------------------------------------- F12 creation input checks
create or replace function public.valid_contact(_email text, _phone text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select (nullif(btrim(coalesce(_email, '')), '') is null
          or btrim(_email) ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
     and (nullif(btrim(coalesce(_phone, '')), '') is null
          or btrim(_phone) ~ '^\+?[0-9][0-9 ()-]{5,19}$')
$$;
revoke execute on function public.valid_contact(text, text) from public, anon, authenticated;

create or replace function public.create_student(
  _org uuid, _branch uuid, _full_name text, _full_name_en text default null,
  _gender text default null, _date_of_birth date default null, _national_id text default null,
  _phone text default null, _previous_school text default null,
  _guardian_name text default null, _guardian_phone text default null,
  _guardian_email text default null, _relationship text default 'father',
  _scheme uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _person uuid; _student uuid; _gperson uuid; _guardian uuid; _max integer; _count integer;
begin
  if not public.has_permission(_org, 'students.manage', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.branches
                  where id = _branch and organization_id = _org and status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if char_length(btrim(coalesce(_full_name, ''))) < 2 then raise exception 'INVALID_NAME'; end if;
  if _date_of_birth is not null
     and (_date_of_birth > current_date or _date_of_birth < current_date - interval '100 years') then
    raise exception 'INVALID_BIRTH_DATE';
  end if;
  if not public.valid_contact(_guardian_email, _phone)
     or not public.valid_contact(null, _guardian_phone) then
    raise exception 'INVALID_CONTACT';
  end if;
  if nullif(btrim(coalesce(_national_id, '')), '') is not null
     and exists (select 1 from public.persons
                  where organization_id = _org and status = 'active'
                    and national_id = btrim(_national_id)) then
    raise exception 'NATIONAL_ID_TAKEN';
  end if;
  if _scheme is not null and not exists (
      select 1 from public.identifier_schemes
       where id = _scheme and organization_id = _org and entity_type = 'student') then
    raise exception 'SCHEME_TYPE_MISMATCH';
  end if;
  -- Applicants are capped by the plan student limit too: an unbounded
  -- applicant pool was a data-flooding channel around the enrolled cap.
  perform 1 from public.organizations where id = _org for update;
  select p.max_students into _max
    from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
   where s.organization_id = _org
     and ((s.status in ('trialing','active') and s.period_end >= current_date)
       or (s.status = 'past_due' and s.period_end >= current_date - 30));
  if _max is not null then
    select count(*) into _count from public.students
     where organization_id = _org and status = 'applicant';
    if _count >= _max then raise exception 'LIMIT_APPLICANTS_REACHED'; end if;
  end if;

  insert into public.persons (organization_id, full_name, full_name_en, phone, gender, date_of_birth, national_id, created_by)
  values (_org, btrim(_full_name), nullif(btrim(coalesce(_full_name_en, '')), ''),
          nullif(btrim(coalesce(_phone, '')), ''), _gender, _date_of_birth,
          nullif(btrim(coalesce(_national_id, '')), ''), auth.uid())
  returning id into _person;
  insert into public.students (organization_id, person_id, branch_id, previous_school, created_by)
  values (_org, _person, _branch, nullif(btrim(coalesce(_previous_school, '')), ''), auth.uid())
  returning id into _student;

  if char_length(btrim(coalesce(_guardian_name, ''))) >= 2 then
    insert into public.persons (organization_id, full_name, phone, email, created_by)
    values (_org, btrim(_guardian_name), nullif(btrim(coalesce(_guardian_phone, '')), ''),
            nullif(lower(btrim(coalesce(_guardian_email, ''))), ''), auth.uid())
    returning id into _gperson;
    insert into public.guardians (organization_id, person_id, created_by)
    values (_org, _gperson, auth.uid()) returning id into _guardian;
    insert into public.student_guardians
      (organization_id, student_id, guardian_id, relationship, is_primary, can_pickup, lives_with, created_by)
    values (_org, _student, _guardian,
            case when _relationship in ('father','mother','brother','sister','grandfather','grandmother','uncle','aunt')
                 then _relationship else 'other' end,
            true, true, true, auth.uid());
  end if;

  if _scheme is not null then
    perform public.generate_identifier(_scheme, _branch, null, _person);
  end if;
  return _student;
end $$;
revoke execute on function public.create_student(uuid,uuid,text,text,text,date,text,text,text,text,text,text,text,uuid) from public, anon;
grant execute on function public.create_student(uuid,uuid,text,text,text,date,text,text,text,text,text,text,text,uuid) to authenticated, service_role;

create or replace function public.create_staff_member(
  _org uuid, _branch uuid, _full_name text, _full_name_en text default null,
  _staff_type text default 'teacher', _department uuid default null, _position uuid default null,
  _phone text default null, _email text default null, _gender text default null,
  _hire_date date default null, _qualification text default null, _specialization text default null,
  _scheme uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _person uuid; _staff uuid;
begin
  if not public.has_permission(_org, 'staff.manage', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _branch is not null and not exists (select 1 from public.branches
                  where id = _branch and organization_id = _org and status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if char_length(btrim(coalesce(_full_name, ''))) < 2 then raise exception 'INVALID_NAME'; end if;
  if not public.valid_contact(_email, _phone) then raise exception 'INVALID_CONTACT'; end if;
  if _hire_date is not null
     and (_hire_date > current_date + 30 or _hire_date < current_date - interval '60 years') then
    raise exception 'INVALID_HIRE_DATE';
  end if;
  if _scheme is not null and not exists (
      select 1 from public.identifier_schemes
       where id = _scheme and organization_id = _org and entity_type = 'staff') then
    raise exception 'SCHEME_TYPE_MISMATCH';
  end if;
  -- Department/position branch coherence is enforced by the staff guard
  -- trigger on insert; fail here with the same codes before any write.
  if _department is not null and exists (
      select 1 from public.departments d
       where d.id = _department and d.organization_id = _org
         and d.branch_id is not null and d.branch_id is distinct from _branch) then
    raise exception 'STAFF_DEPARTMENT_BRANCH_MISMATCH';
  end if;

  insert into public.persons (organization_id, full_name, full_name_en, phone, email, gender, created_by)
  values (_org, btrim(_full_name), nullif(btrim(coalesce(_full_name_en, '')), ''),
          nullif(btrim(coalesce(_phone, '')), ''),
          nullif(lower(btrim(coalesce(_email, ''))), ''), _gender, auth.uid())
  returning id into _person;
  insert into public.staff_members
    (organization_id, person_id, branch_id, department_id, position_id, staff_type,
     hire_date, qualification, specialization, created_by)
  values (_org, _person, _branch, _department, _position,
          case when _staff_type in ('teacher','employee','administrator') then _staff_type else 'other' end,
          _hire_date, nullif(btrim(coalesce(_qualification, '')), ''),
          nullif(btrim(coalesce(_specialization, '')), ''), auth.uid())
  returning id into _staff;

  if _scheme is not null then
    perform public.generate_identifier(_scheme, _branch, _department, _person);
  end if;
  return _staff;
end $$;
revoke execute on function public.create_staff_member(uuid,uuid,text,text,text,uuid,uuid,text,text,text,date,text,text,uuid) from public, anon;
grant execute on function public.create_staff_member(uuid,uuid,text,text,text,uuid,uuid,text,text,text,date,text,text,uuid) to authenticated, service_role;

-- =====================================================================
-- FINAL SECTION · unified RLS/RBAC closure (merged 2026-12-24)
-- Source: supabase-50/unified-rls-fragment.sql (1157 lines), merged
-- verbatim except drop-policy/drop-trigger/create-index guards were
-- rewritten as silent catalog-checked DO blocks so a fresh apply and
-- a rollback-then-reapply emit zero NOTICE. This section must stay
-- last, after the plan-gate and guardian-scope sections above.
-- =====================================================================
-- =====================================================================
-- MADRASTI · unified RLS/RBAC closure fragment (for final 070000)
-- Owner: RLS/RBAC vulnerability closer, under main Tech Lead.
-- Sources: supabase-50/tl-g2-a.md, tl-g2-b.md, g2-04, g2-06, g2-08, g2-10.
-- Tree verified against: chain12unified (docs/sql/phase01_*.sql +
--   supabase/migrations phase06..phase12). Apply AFTER phase12, as the
--   last section of the unified 070000 migration, AFTER its plan-gate
--   section (permission_feature/org_feature_enabled) and guardian
--   scope section (can_view_guardian/can_manage_guardian, which this
--   fragment deliberately does not replace: they are stricter).
--   It references tables from phase07 (students/guardians/
--   staff_members) and helpers from phase06/08/09/10/12, so it must
--   not be moved earlier.
-- Idempotent: create-or-replace functions, drop-policy-if-exists before
--   every create policy, create-index/trigger guarded, revokes/grants
--   repeatable. The one data step (dedupe of active support grants) is
--   a no-op once the partial unique index exists.
-- Breaking by design (merge gate, see unified-rls-report.md):
--   * Direct authenticated writes to RBAC tables and
--     support_access_grants are revoked; use the RPCs in sections 3-4.
--     src/lib/users-api.ts direct writes and the direct-write parts of
--     supabase/tests/tenant_isolation.sql must switch to the RPCs in
--     the same merge, or they will fail with insufficient_privilege.
-- =====================================================================

-- =====================================================================
-- 1) Permission-engine root fix
-- has_permission_any used to ignore branch-scoped denies entirely, so
-- every policy/RPC gate built on it leaked across branches (g2-04 F1-F3,
-- g2-06 F1-F2, g2-08 F1). It now means "effectively held in at least
-- one scope": organization-wide, or in some branch, or in some
-- department -- each evaluated through has_permission /
-- has_permission_in_department, which honour org and branch denies.
-- A deny in the caller's only scope therefore yields false everywhere.
-- NOTE: has_permission_any is still NOT a per-row branch check. Rows
-- that carry or link to a branch are re-checked per row in section 2;
-- the remaining _any call sites are organization catalogues or entry
-- gates with per-row re-checks (inventoried in the report).
-- =====================================================================

-- Is there a live deny against the caller for _perm at org scope or in
-- _branch? (A3 pattern, factored out.)
create or replace function public.permission_denied_for_caller(
  _org uuid, _perm text, _branch uuid default null
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.user_permission_overrides o
    where o.organization_id = _org
      and o.membership_id = public.current_membership(_org)
      and o.permission_key = _perm and o.effect = 'deny'
      and (o.expires_at is null or o.expires_at > now())
      and (o.branch_id is null or o.branch_id = _branch))
$$;

create or replace function public.has_permission_any(_org uuid, _perm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.current_membership(_org) is not null
     and (public.has_permission(_org, _perm)
       or exists (select 1 from public.branches b
                   where b.organization_id = _org
                     and public.has_permission(_org, _perm, b.id))
       or exists (select 1 from public.departments d
                   where d.organization_id = _org
                     and public.has_permission_in_department(_org, _perm, d.id)))
$$;

-- Held at some scope AND not denied in _branch. This is the correct
-- gate for "caller has the permission somewhere, acting on a row of
-- _branch" paths that are not themselves branch-scoped grants
-- (branch access rows, homeroom/subject-teacher paths).
create or replace function public.has_permission_any_not_denied(
  _org uuid, _perm text, _branch uuid
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.has_permission_any(_org, _perm)
     and not public.permission_denied_for_caller(_org, _perm, _branch)
$$;

revoke execute on function public.permission_denied_for_caller(uuid, text, uuid) from public, anon;
grant execute on function public.permission_denied_for_caller(uuid, text, uuid) to authenticated, service_role;
revoke execute on function public.has_permission_any(uuid, text) from public, anon;
grant execute on function public.has_permission_any(uuid, text) to authenticated, service_role;
revoke execute on function public.has_permission_any_not_denied(uuid, text, uuid) from public, anon;
grant execute on function public.has_permission_any_not_denied(uuid, text, uuid) to authenticated, service_role;

-- Owner immunity only for a real organization-scoped system owner
-- assignment. A branch/department-scoped or custom "owner" role must
-- not grant org-wide deny immunity (g2-06 F7).
create or replace function public.membership_is_owner(_org uuid, _membership uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.organization_id = _org and ur.membership_id = _membership
      and ur.scope_type = 'organization'
      and r.key = 'owner' and r.is_system and r.scope = 'organization')
$$;
revoke execute on function public.membership_is_owner(uuid, uuid) from public, anon;
grant execute on function public.membership_is_owner(uuid, uuid) to authenticated, service_role;


-- Department-scope evaluation with the same plan-feature gate as
-- has_permission (070000): the department-role arm previously bypassed
-- the gate. Deny handling unchanged from phase06.
create or replace function public.has_permission_in_department(
  _org uuid, _perm text, _dept uuid
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with m as (select public.current_membership(_org) as id),
       d as (select branch_id from public.departments
              where id = _dept and organization_id = _org)
  select coalesce((
    select m.id is not null and exists (select 1 from d)
      and coalesce(
            (select case when public.permission_feature(_perm) is null then true
                         else public.org_feature_enabled(
                                _org, public.permission_feature(_perm)) end
              from public.permissions p
              where p.key = _perm and p.scope = 'organization'),
            false)
      and not exists (
        select 1 from public.user_permission_overrides o, d
        where o.membership_id = m.id and o.permission_key = _perm
          and o.effect = 'deny'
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

-- Branch visibility: the user_branch_access arm now re-checks the
-- branch deny, so an explicit branches.view deny hides the branch and
-- disqualifies the caller from granting access into it (g2-04 F1).
create or replace function public.can_see_branch(_org uuid, _branch uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.has_permission(_org, 'branches.view', _branch)
    or (public.has_permission_any_not_denied(_org, 'branches.view', _branch)
        and exists (
          select 1 from public.user_branch_access a
          where a.organization_id = _org and a.branch_id = _branch
            and a.membership_id = public.current_membership(_org)))
$$;
revoke execute on function public.can_see_branch(uuid, uuid) from public, anon;
grant execute on function public.can_see_branch(uuid, uuid) to authenticated, service_role;

-- Membership scope: the organization-wide arm no longer overrides a
-- branch deny. An org-wide holder sees a target whose branch links
-- are exclusively in branches where the caller is denied _perm only
-- if some link is not denied (or the target has no branch links at
-- all, i.e. a purely organization-level member) (g2-04 F4).
create or replace function public.membership_in_caller_scope(
  _org uuid, _membership uuid, _perm text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with target_branches as (
    select ur.branch_id as branch_id from public.user_roles ur
     where ur.organization_id = _org and ur.membership_id = _membership
       and ur.branch_id is not null
    union
    select a.branch_id from public.user_branch_access a
     where a.organization_id = _org and a.membership_id = _membership
    union
    select d.branch_id from public.user_roles ur
      join public.departments d
        on d.id = ur.department_id and d.organization_id = _org
     where ur.organization_id = _org and ur.membership_id = _membership
       and d.branch_id is not null
    union
    select d.branch_id from public.user_department_access a
      join public.departments d
        on d.id = a.department_id and d.organization_id = _org
     where a.organization_id = _org and a.membership_id = _membership
       and d.branch_id is not null
  )
  select public.current_membership(_org) is not null and (
    _membership = public.current_membership(_org)
    or (public.has_permission(_org, _perm)
        and (not exists (select 1 from target_branches)
             or exists (select 1 from target_branches tb
                         where not public.permission_denied_for_caller(
                                 _org, _perm, tb.branch_id))))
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

-- Person scope: same denied-only guard on the blanket org-wide arm,
-- with branch links taken from memberships, students, staff and
-- guardian->student links, so users.view org-wide + deny@A no longer
-- exposes persons linked only to branch A (g2-04 F4, g2-08 F1).
create or replace function public.person_in_caller_scope(
  _org uuid, _person uuid, _perm text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with person_branches as (
    select s.branch_id from public.students s
     where s.organization_id = _org and s.person_id = _person
    union
    select m.branch_id from public.staff_members m
     where m.organization_id = _org and m.person_id = _person
       and m.branch_id is not null
    union
    select s.branch_id from public.guardians g
      join public.student_guardians sg
        on sg.guardian_id = g.id and sg.organization_id = _org
      join public.students s
        on s.id = sg.student_id and s.organization_id = _org
     where g.organization_id = _org and g.person_id = _person
  )
  select exists (
      select 1 from public.organization_memberships m
      where m.organization_id = _org and m.person_id = _person
        and m.user_id = (select auth.uid()))
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = _org and m.person_id = _person
        and public.membership_in_caller_scope(_org, m.id, _perm))
    or (public.has_permission(_org, _perm)
        and (not exists (select 1 from person_branches)
             or exists (select 1 from person_branches pb
                         where not public.permission_denied_for_caller(
                                 _org, _perm, pb.branch_id))))
$$;
revoke execute on function public.person_in_caller_scope(uuid, uuid, text) from public, anon;
grant execute on function public.person_in_caller_scope(uuid, uuid, text) to authenticated, service_role;

-- Teacher paths (phase08/09/10): same A3 semantics via the factored
-- helper. can_grades additionally re-checks the grades.record deny
-- when _perm is grades.view -- previously only the _perm deny was
-- checked, so a record-deny still opened the teacher read path.
create or replace function public.can_attendance(
  _org uuid, _branch uuid, _section uuid, _perm text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.attendance_feature_enabled(_org)
     and (public.has_permission(_org, _perm, _branch)
      or (_perm in ('attendance.view', 'attendance.record')
          and public.has_permission_any_not_denied(_org, _perm, _branch)
          and public.is_homeroom_teacher(_org, _section)))
$$;
revoke execute on function public.can_attendance(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_attendance(uuid, uuid, uuid, text) to authenticated, service_role;

create or replace function public.can_grades(
  _org uuid, _branch uuid, _assessment uuid, _perm text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.grades_feature_enabled(_org)
     and (public.has_permission(_org, _perm, _branch)
      or (_perm in ('grades.view', 'grades.record')
          and _assessment is not null
          and public.has_permission_any_not_denied(_org, _perm, _branch)
          and public.has_permission_any_not_denied(_org, 'grades.record', _branch)
          and public.is_assessment_teacher(_org, _assessment)))
$$;
revoke execute on function public.can_grades(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_grades(uuid, uuid, uuid, text) to authenticated, service_role;

create or replace function public.can_timetable(
  _org uuid, _branch uuid, _entry uuid, _perm text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.timetable_feature_enabled(_org)
     and (public.has_permission(_org, _perm, _branch)
      or (_perm = 'timetable.view'
          and _entry is not null
          and public.has_permission_any_not_denied(_org, 'timetable.view', _branch)
          and public.is_timetable_teacher(_org, _entry)))
$$;
revoke execute on function public.can_timetable(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_timetable(uuid, uuid, uuid, text) to authenticated, service_role;

-- =====================================================================
-- 2) Per-row branch re-checks for branch-linked rows
-- Every policy below previously used has_permission_any (or an
-- org-wide check) on rows that carry/link to a branch. Each now
-- evaluates the permission in the row's own branch, so both branch
-- scope and branch denies apply (g2-04 F2/F3, g2-08 F1).
-- =====================================================================

-- Departments carry branch_id (nullable = organization department).
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'departments' and policyname = 'departments_read') then
    execute 'drop policy departments_read on public.departments';
  end if;
end $$;
create policy departments_read on public.departments for select to authenticated
  using (organization_id in (select public.my_org_ids())
     and ((branch_id is not null
           and public.has_permission(organization_id, 'departments.view', branch_id))
       or (branch_id is null
           and (public.has_permission(organization_id, 'departments.view')
                or public.has_permission_in_department(
                     organization_id, 'departments.view', id)))));

-- Positions link to a department (nullable = organization position).
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'positions' and policyname = 'positions_read') then
    execute 'drop policy positions_read on public.positions';
  end if;
end $$;
create policy positions_read on public.positions for select to authenticated
  using (organization_id in (select public.my_org_ids())
     and ((department_id is null
           and public.has_permission(organization_id, 'departments.view'))
       or exists (select 1 from public.departments d
                   where d.id = department_id
                     and d.organization_id = organization_id
                     and ((d.branch_id is not null
                           and public.has_permission(
                                 organization_id, 'departments.view', d.branch_id))
                       or (d.branch_id is null
                           and (public.has_permission(
                                  organization_id, 'departments.view')
                                or public.has_permission_in_department(
                                     organization_id, 'departments.view', d.id)))))));

-- Subscription / invoices / usage are organization-level financial
-- rows: organization-wide subscriptions.view only. A branch-scoped
-- grant no longer opens the tenant's billing (g2-04 F3). A branch
-- deny does not block them: they are not branch rows.
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'subscriptions' and policyname = 'subscriptions_read') then
    execute 'drop policy subscriptions_read on public.subscriptions';
  end if;
end $$;
create policy subscriptions_read on public.subscriptions for select to authenticated
  using (public.has_permission(organization_id, 'subscriptions.view')
      or (select public.has_platform_permission('platform.organizations.view')));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'subscription_invoices' and policyname = 'invoices_read') then
    execute 'drop policy invoices_read on public.subscription_invoices';
  end if;
end $$;
create policy invoices_read on public.subscription_invoices for select to authenticated
  using (public.has_permission(organization_id, 'subscriptions.view')
      or (select public.has_platform_permission('platform.organizations.view')));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'usage_metrics' and policyname = 'usage_read') then
    execute 'drop policy usage_read on public.usage_metrics';
  end if;
end $$;
create policy usage_read on public.usage_metrics for select to authenticated
  using (public.has_permission(organization_id, 'subscriptions.view')
      or (select public.has_platform_permission('platform.organizations.view')));

-- Guardians / student_guardians: already closed by the 070000
-- guardian-scope section (can_view_guardian / can_manage_guardian:
-- every linked branch must be manageable, orphan guardian org-wide
-- only, status-aware). Not replaced here; rls_p0.sql P3-P5 prove it.

-- RBAC map reads: the target membership must be in the caller's
-- users.view scope (denied-only targets hidden), and a branch-scoped
-- row additionally requires users.view in that row's branch. Self
-- rows stay visible. Role/role-permission definitions remain an
-- organization catalogue gated by effective-any roles.view/users.view
-- (no member linkage, no PII) -- see report inventory.
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_roles' and policyname = 'user_roles_read') then
    execute 'drop policy user_roles_read on public.user_roles';
  end if;
end $$;
create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = (select auth.uid())
      or membership_id = public.current_membership(organization_id)
      or (organization_id in (select public.my_org_ids())
          and public.membership_in_caller_scope(
                organization_id, membership_id, 'users.view')
          and (scope_type = 'organization'
            or (scope_type = 'branch'
                and public.has_permission(
                      organization_id, 'users.view', branch_id))
            or (scope_type = 'department'
                and public.has_permission_in_department(
                      organization_id, 'users.view', department_id)))));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_permission_overrides' and policyname = 'overrides_read') then
    execute 'drop policy overrides_read on public.user_permission_overrides';
  end if;
end $$;
create policy overrides_read on public.user_permission_overrides for select to authenticated
  using (membership_id = public.current_membership(organization_id)
      or (organization_id in (select public.my_org_ids())
          and public.membership_in_caller_scope(
                organization_id, membership_id, 'users.view')
          and (branch_id is null
            or public.has_permission(organization_id, 'users.view', branch_id))));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_branch_access' and policyname = 'branch_access_read') then
    execute 'drop policy branch_access_read on public.user_branch_access';
  end if;
end $$;
create policy branch_access_read on public.user_branch_access for select to authenticated
  using (membership_id = public.current_membership(organization_id)
      or (organization_id in (select public.my_org_ids())
          and public.membership_in_caller_scope(
                organization_id, membership_id, 'users.view')
          and public.has_permission(organization_id, 'users.view', branch_id)));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_department_access' and policyname = 'department_access_read') then
    execute 'drop policy department_access_read on public.user_department_access';
  end if;
end $$;
create policy department_access_read on public.user_department_access for select to authenticated
  using (membership_id = public.current_membership(organization_id)
      or (organization_id in (select public.my_org_ids())
          and public.membership_in_caller_scope(
                organization_id, membership_id, 'users.view')
          and public.has_permission_in_department(
                organization_id, 'users.view', department_id)));

-- =====================================================================
-- 3) RBAC writes: RPC-only (g2-09 F1 / tl-g2-a P1-4, tl-g2-b #4)
-- Direct authenticated insert/update/delete on roles,
-- role_permissions, user_roles, user_permission_overrides,
-- user_branch_access and user_department_access is revoked below.
-- Every write goes through one definer RPC that enforces, atomically:
--   * authority ceiling (never grant/assign what the caller does not
--     hold in the same scope; role_within_authority for assignments),
--   * scope binding to the target row's branch/department, so a
--     branch deny on the management permission itself stops
--     management of that branch (g2-04 F5),
--   * no self-targeting, no override/access on an owner, owner role
--     assignable/removable only by an owner,
--   * a deny may only be created by a holder of the denied permission
--     in that scope, and organization-wide denies of sensitive admin
--     permissions only by the owner (g2-06 F3 lockout),
--   * deleting another admin's deny only by its creator or the owner
--     (g2-04 F5),
--   * no grant-on-owner stuck rows, no platform.* overrides, no
--     already-expired overrides (g2-06 F4-F6),
--   * grant<->deny flips are one atomic set_permission_override call
--     (g2-06 F8).
-- Trusted definer flows (create_organization, invite_member,
-- accept_invitations, seeds) write as the function owner and are
-- unaffected by the authenticated revokes.
-- =====================================================================

create or replace function public.create_role(
  _org uuid, _key text, _name_ar text, _name_en text,
  _description text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if not public.has_permission(_org, 'roles.create') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into public.roles
    (organization_id, scope, key, name_ar, name_en, description, is_system, created_by)
  values (_org, 'organization', _key, _name_ar, _name_en, _description, false, auth.uid())
  returning id into _id;
  return _id;
end $$;

create or replace function public.update_role(
  _role uuid, _name_ar text, _name_en text, _description text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.roles;
begin
  select * into _r from public.roles where id = _role;
  if not found or _r.organization_id is null or _r.is_system
     or not public.has_permission(_r.organization_id, 'roles.update') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.roles
     set name_ar = _name_ar, name_en = _name_en, description = _description
   where id = _role;
end $$;

create or replace function public.delete_role(_role uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.roles;
begin
  select * into _r from public.roles where id = _role;
  if not found or _r.organization_id is null or _r.is_system
     or not public.has_permission(_r.organization_id, 'roles.delete') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_roles where role_id = _role) then
    raise exception 'ROLE_IN_USE';
  end if;
  delete from public.roles where id = _role;
end $$;

create or replace function public.add_role_permission(
  _role uuid, _permission_key text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.roles;
begin
  select * into _r from public.roles where id = _role;
  if not found or _r.organization_id is null or not public.role_is_editable(_role)
     or not public.has_permission(_r.organization_id, 'roles.assign_permissions')
     or not public.has_permission(_r.organization_id, _permission_key) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into public.role_permissions (role_id, permission_key, organization_id, granted_by)
  values (_role, _permission_key, _r.organization_id, auth.uid())
  on conflict (role_id, permission_key) do nothing;
end $$;

create or replace function public.remove_role_permission(
  _role uuid, _permission_key text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.roles;
begin
  select * into _r from public.roles where id = _role;
  if not found or _r.organization_id is null or not public.role_is_editable(_role)
     or not public.has_permission(_r.organization_id, 'roles.assign_permissions')
     or not (public.has_permission(_r.organization_id, _permission_key)
             or public.membership_is_owner(
                  _r.organization_id, public.current_membership(_r.organization_id))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.role_permissions
   where role_id = _role and permission_key = _permission_key;
end $$;

create or replace function public.assign_user_role(
  _org uuid, _membership uuid, _role uuid, _scope_type text,
  _branch uuid default null, _department uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.roles; _dept_branch uuid; _id uuid;
begin
  select * into _r from public.roles
   where id = _role and organization_id = _org and scope = 'organization';
  if not found
     or _scope_type not in ('organization', 'branch', 'department')
     or (_scope_type = 'branch') <> (_branch is not null)
     or (_scope_type = 'department') <> (_department is not null)
     or _membership = public.current_membership(_org)
     or not exists (select 1 from public.organization_memberships m
                     where m.id = _membership and m.organization_id = _org) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _department is not null then
    select branch_id into _dept_branch from public.departments
     where id = _department and organization_id = _org;
    if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  end if;
  -- Management authority is bound to the assignment's own scope, so a
  -- branch deny on users.assign_roles stops assignments into it.
  if not (( _scope_type = 'organization'
            and public.has_permission(_org, 'users.assign_roles'))
       or (_scope_type = 'branch'
            and public.has_permission(_org, 'users.assign_roles', _branch))
       or (_scope_type = 'department'
            and public.has_permission_in_department(
                  _org, 'users.assign_roles', _department))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.role_within_authority(
       _org, _role, coalesce(_branch, _dept_branch)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _r.key = 'owner' and _r.is_system then
    -- Owner is organization-scoped only, grantable only by an owner,
    -- and never onto a membership carrying a live deny (which would
    -- otherwise become an unremovable stuck row, g2-05/g2-06 F4).
    if _scope_type <> 'organization'
       or not public.membership_is_owner(
            _org, public.current_membership(_org))
       or exists (select 1 from public.user_permission_overrides o
                   where o.organization_id = _org
                     and o.membership_id = _membership
                     and (o.expires_at is null or o.expires_at > now())) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  insert into public.user_roles
    (organization_id, membership_id, role_id, scope_type, branch_id, department_id, assigned_by)
  values (_org, _membership, _role, _scope_type, _branch, _department, auth.uid())
  returning id into _id;
  return _id;
end $$;

create or replace function public.remove_user_role(_assignment uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.user_roles; _r public.roles;
begin
  select * into _a from public.user_roles where id = _assignment;
  if not found or _a.organization_id is null
     or _a.membership_id = public.current_membership(_a.organization_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _r from public.roles where id = _a.role_id;
  if not (( _a.scope_type = 'organization'
            and public.has_permission(_a.organization_id, 'users.assign_roles'))
       or (_a.scope_type = 'branch'
            and public.has_permission(
                  _a.organization_id, 'users.assign_roles', _a.branch_id))
       or (_a.scope_type = 'department'
            and public.has_permission_in_department(
                  _a.organization_id, 'users.assign_roles', _a.department_id))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _r.key = 'owner' and _r.is_system
     and not public.membership_is_owner(
           _a.organization_id, public.current_membership(_a.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- protect_last_owner trigger still guards the final owner row.
  delete from public.user_roles where id = _assignment;
end $$;

-- Atomic grant/deny set: replaces any existing override for the same
-- (membership, permission, branch) in the same transaction.
create or replace function public.set_permission_override(
  _org uuid, _membership uuid, _permission_key text, _effect text,
  _branch uuid default null, _reason text default null,
  _expires_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _existing public.user_permission_overrides; _id uuid;
begin
  if _effect not in ('grant', 'deny')
     or _membership = public.current_membership(_org)
     or public.membership_is_owner(_org, _membership)
     or not exists (select 1 from public.organization_memberships m
                     where m.id = _membership and m.organization_id = _org)
     or not exists (select 1 from public.permissions p
                     where p.key = _permission_key and p.scope = 'organization')
     or (_expires_at is not null and _expires_at <= now())
     or (_branch is not null and not exists (
           select 1 from public.branches b
            where b.id = _branch and b.organization_id = _org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Management authority bound to the override's branch: org-wide
  -- manage for org overrides, manage-in-branch for branch overrides.
  -- A branch deny on permissions.manage therefore blocks touching
  -- that branch's overrides (g2-04 F5).
  if not public.has_permission(_org, 'permissions.manage', _branch)
     or not public.membership_in_caller_scope(
          _org, _membership, 'permissions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Both grant and deny require holding the permission in the same
  -- scope (deny mirror of the grant ceiling, g2-06 F3).
  if not public.has_permission(_org, _permission_key, _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Organization-wide deny of sensitive admin permissions: owner only.
  if _effect = 'deny' and _branch is null
     and _permission_key in ('permissions.manage', 'users.assign_roles',
                             'organizations.manage', 'subscriptions.manage')
     and not public.membership_is_owner(
           _org, public.current_membership(_org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _existing from public.user_permission_overrides
   where membership_id = _membership and permission_key = _permission_key
     and branch_id is not distinct from _branch;
  if found and _existing.effect = 'deny'
     and _existing.created_by is distinct from auth.uid()
     and not public.membership_is_owner(
           _org, public.current_membership(_org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_permission_overrides
   where membership_id = _membership and permission_key = _permission_key
     and branch_id is not distinct from _branch;
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, branch_id,
     reason, expires_at, created_by)
  values (_org, _membership, _permission_key, _effect, _branch,
          nullif(btrim(coalesce(_reason, '')), ''), _expires_at, auth.uid())
  returning id into _id;
  return _id;
end $$;

create or replace function public.remove_permission_override(_override uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _o public.user_permission_overrides;
begin
  select * into _o from public.user_permission_overrides where id = _override;
  if not found
     or _o.membership_id = public.current_membership(_o.organization_id)
     or public.membership_is_owner(_o.organization_id, _o.membership_id)
     or not public.has_permission(
          _o.organization_id, 'permissions.manage', _o.branch_id)
     or not public.membership_in_caller_scope(
          _o.organization_id, _o.membership_id, 'permissions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Another admin's deny is removable only by its creator or the owner.
  if _o.effect = 'deny'
     and _o.created_by is distinct from auth.uid()
     and not public.membership_is_owner(
           _o.organization_id, public.current_membership(_o.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_permission_overrides where id = _override;
end $$;

create or replace function public.grant_branch_access(
  _org uuid, _membership uuid, _branch uuid
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if _membership = public.current_membership(_org)
     or public.membership_is_owner(_org, _membership)
     or not public.has_permission(_org, 'users.assign_roles', _branch)
     or not public.can_see_branch(_org, _branch)
     or not exists (select 1 from public.organization_memberships m
                     where m.id = _membership and m.organization_id = _org)
     or not exists (select 1 from public.branches b
                     where b.id = _branch and b.organization_id = _org) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into public.user_branch_access
    (organization_id, membership_id, branch_id, granted_by)
  values (_org, _membership, _branch, auth.uid())
  on conflict (membership_id, branch_id) do nothing;
end $$;

create or replace function public.revoke_branch_access(
  _org uuid, _membership uuid, _branch uuid
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if _membership = public.current_membership(_org)
     or public.membership_is_owner(_org, _membership)
     or not public.has_permission(_org, 'users.assign_roles', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_branch_access
   where organization_id = _org and membership_id = _membership
     and branch_id = _branch;
end $$;

create or replace function public.grant_department_access(
  _org uuid, _membership uuid, _department uuid
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _dept_branch uuid;
begin
  select branch_id into _dept_branch from public.departments
   where id = _department and organization_id = _org;
  if not found
     or _membership = public.current_membership(_org)
     or public.membership_is_owner(_org, _membership)
     or not public.has_permission_in_department(
          _org, 'users.assign_roles', _department)
     or (_dept_branch is not null
         and not public.can_see_branch(_org, _dept_branch))
     or not exists (select 1 from public.organization_memberships m
                     where m.id = _membership and m.organization_id = _org) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into public.user_department_access
    (organization_id, membership_id, department_id, granted_by)
  values (_org, _membership, _department, auth.uid())
  on conflict (membership_id, department_id) do nothing;
end $$;

create or replace function public.revoke_department_access(
  _org uuid, _membership uuid, _department uuid
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if _membership = public.current_membership(_org)
     or public.membership_is_owner(_org, _membership)
     or not public.has_permission_in_department(
          _org, 'users.assign_roles', _department) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_department_access
   where organization_id = _org and membership_id = _membership
     and department_id = _department;
end $$;

-- Stamp authorship from the JWT on every path, so created_by /
-- granted_by cannot be forged (g2-06 F6).
create or replace function public.stamp_override_author() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.created_by := coalesce(auth.uid(), new.created_by);
  return new;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'user_permission_overrides_stamp_author'
             and tgrelid = 'public.user_permission_overrides'::regclass and not tgisinternal) then
    execute 'drop trigger user_permission_overrides_stamp_author on public.user_permission_overrides';
  end if;
end $$;
create trigger user_permission_overrides_stamp_author
  before insert on public.user_permission_overrides
  for each row execute function public.stamp_override_author();

create or replace function public.stamp_access_author() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.granted_by := coalesce(auth.uid(), new.granted_by);
  return new;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'user_branch_access_stamp_author'
             and tgrelid = 'public.user_branch_access'::regclass and not tgisinternal) then
    execute 'drop trigger user_branch_access_stamp_author on public.user_branch_access';
  end if;
end $$;
create trigger user_branch_access_stamp_author
  before insert on public.user_branch_access
  for each row execute function public.stamp_access_author();
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'user_department_access_stamp_author'
             and tgrelid = 'public.user_department_access'::regclass and not tgisinternal) then
    execute 'drop trigger user_department_access_stamp_author on public.user_department_access';
  end if;
end $$;
create trigger user_department_access_stamp_author
  before insert on public.user_department_access
  for each row execute function public.stamp_access_author();
revoke execute on function public.stamp_override_author() from public, anon, authenticated;
revoke execute on function public.stamp_access_author() from public, anon, authenticated;

-- Revoke direct RBAC writes and drop their write policies. Read
-- policies (section 2) and column select grants stay.
revoke insert, update, delete on public.roles from public, anon, authenticated;
revoke insert, update, delete on public.role_permissions from public, anon, authenticated;
revoke insert, update, delete on public.user_roles from public, anon, authenticated;
revoke insert, update, delete on public.user_permission_overrides from public, anon, authenticated;
revoke insert, update, delete on public.user_branch_access from public, anon, authenticated;
revoke insert, update, delete on public.user_department_access from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'roles' and policyname = 'roles_insert') then
    execute 'drop policy roles_insert on public.roles';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'roles' and policyname = 'roles_update') then
    execute 'drop policy roles_update on public.roles';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'roles' and policyname = 'roles_delete') then
    execute 'drop policy roles_delete on public.roles';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'role_permissions' and policyname = 'role_permissions_insert') then
    execute 'drop policy role_permissions_insert on public.role_permissions';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'role_permissions' and policyname = 'role_permissions_delete') then
    execute 'drop policy role_permissions_delete on public.role_permissions';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_roles' and policyname = 'user_roles_insert') then
    execute 'drop policy user_roles_insert on public.user_roles';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_roles' and policyname = 'user_roles_delete') then
    execute 'drop policy user_roles_delete on public.user_roles';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_permission_overrides' and policyname = 'overrides_insert') then
    execute 'drop policy overrides_insert on public.user_permission_overrides';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_permission_overrides' and policyname = 'overrides_delete') then
    execute 'drop policy overrides_delete on public.user_permission_overrides';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_branch_access' and policyname = 'branch_access_insert') then
    execute 'drop policy branch_access_insert on public.user_branch_access';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_branch_access' and policyname = 'branch_access_delete') then
    execute 'drop policy branch_access_delete on public.user_branch_access';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_department_access' and policyname = 'department_access_insert') then
    execute 'drop policy department_access_insert on public.user_department_access';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_department_access' and policyname = 'department_access_delete') then
    execute 'drop policy department_access_delete on public.user_department_access';
  end if;
end $$;

revoke execute on function public.create_role(uuid, text, text, text, text) from public, anon;
grant execute on function public.create_role(uuid, text, text, text, text) to authenticated, service_role;
revoke execute on function public.update_role(uuid, text, text, text) from public, anon;
grant execute on function public.update_role(uuid, text, text, text) to authenticated, service_role;
revoke execute on function public.delete_role(uuid) from public, anon;
grant execute on function public.delete_role(uuid) to authenticated, service_role;
revoke execute on function public.add_role_permission(uuid, text) from public, anon;
grant execute on function public.add_role_permission(uuid, text) to authenticated, service_role;
revoke execute on function public.remove_role_permission(uuid, text) from public, anon;
grant execute on function public.remove_role_permission(uuid, text) to authenticated, service_role;
revoke execute on function public.assign_user_role(uuid, uuid, uuid, text, uuid, uuid) from public, anon;
grant execute on function public.assign_user_role(uuid, uuid, uuid, text, uuid, uuid) to authenticated, service_role;
revoke execute on function public.remove_user_role(uuid) from public, anon;
grant execute on function public.remove_user_role(uuid) to authenticated, service_role;
revoke execute on function public.set_permission_override(uuid, uuid, text, text, uuid, text, timestamptz) from public, anon;
grant execute on function public.set_permission_override(uuid, uuid, text, text, uuid, text, timestamptz) to authenticated, service_role;
revoke execute on function public.remove_permission_override(uuid) from public, anon;
grant execute on function public.remove_permission_override(uuid) to authenticated, service_role;
revoke execute on function public.grant_branch_access(uuid, uuid, uuid) from public, anon;
grant execute on function public.grant_branch_access(uuid, uuid, uuid) to authenticated, service_role;
revoke execute on function public.revoke_branch_access(uuid, uuid, uuid) from public, anon;
grant execute on function public.revoke_branch_access(uuid, uuid, uuid) to authenticated, service_role;
revoke execute on function public.grant_department_access(uuid, uuid, uuid) from public, anon;
grant execute on function public.grant_department_access(uuid, uuid, uuid) to authenticated, service_role;
revoke execute on function public.revoke_department_access(uuid, uuid, uuid) from public, anon;
grant execute on function public.revoke_department_access(uuid, uuid, uuid) to authenticated, service_role;

-- =====================================================================
-- 4) support_access: irreversible, single-active, RPC-only
-- (g2-10 B/C/D, tl-g2-a P0-3, tl-g2-b #3)
--   * revoked_at transitions null -> now() exactly once, enforced by
--     trigger on every path (RLS cannot see OLD); reactivation and
--     edits to any other column raise.
--   * At most one unrevoked grant per (organization, grantee):
--     partial unique index; grant RPC revokes the previous active
--     grant for the pair in the same transaction, so an expired-but-
--     unrevoked row never blocks a fresh grant.
--   * Revoke cancels ALL active grants for the pair.
--   * Grantee must be an active account already holding
--     platform.organizations.view, and never the grantor (no
--     self-grant collapse of two-party consent), enforced by trigger
--     on insert as well as in the RPC.
--   * Direct authenticated insert/update/delete revoked; read policy
--     (org manager or grantee) unchanged.
-- =====================================================================

-- Dedupe pre-existing duplicate active grants (keep newest) so the
-- partial unique index can be created on a dirty database. No-op on
-- a clean or already-migrated database.
update public.support_access_grants g
   set revoked_at = now()
 where g.revoked_at is null
   and exists (select 1 from public.support_access_grants newer
                where newer.organization_id = g.organization_id
                  and newer.grantee_user_id = g.grantee_user_id
                  and newer.revoked_at is null
                  and (newer.created_at, newer.id) > (g.created_at, g.id));

do $$
begin
  if not exists (select 1 from pg_indexes where schemaname = 'public'
                 and indexname = 'support_access_one_active_idx') then
    execute 'create unique index support_access_one_active_idx '
         || 'on public.support_access_grants (organization_id, grantee_user_id) '
         || 'where revoked_at is null';
  end if;
end $$;

create or replace function public.support_access_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.grantee_user_id = new.granted_by then
      raise exception 'SUPPORT_ACCESS_SELF_GRANT' using errcode = '42501';
    end if;
    if auth.uid() is not null and new.granted_by is distinct from auth.uid() then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.user_accounts ua
      join public.user_roles ur
        on ur.user_id = ua.id and ur.organization_id is null
       and ur.scope_type = 'platform'
      join public.role_permissions rp
        on rp.role_id = ur.role_id
       and rp.permission_key = 'platform.organizations.view'
      where ua.id = new.grantee_user_id and ua.status = 'active') then
      raise exception 'SUPPORT_ACCESS_GRANTEE_NOT_PLATFORM' using errcode = '42501';
    end if;
    new.revoked_at := null;
    return new;
  end if;
  -- UPDATE: the single allowed transition is revoked_at null -> now().
  if old.revoked_at is not null then
    raise exception 'SUPPORT_ACCESS_ALREADY_REVOKED' using errcode = '42501';
  end if;
  if new.revoked_at is null
     or new.organization_id is distinct from old.organization_id
     or new.grantee_user_id is distinct from old.grantee_user_id
     or new.granted_by is distinct from old.granted_by
     or new.reason is distinct from old.reason
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at then
    raise exception 'SUPPORT_ACCESS_IMMUTABLE' using errcode = '42501';
  end if;
  new.revoked_at := now();
  return new;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'support_access_grants_guard'
             and tgrelid = 'public.support_access_grants'::regclass and not tgisinternal) then
    execute 'drop trigger support_access_grants_guard on public.support_access_grants';
  end if;
end $$;
create trigger support_access_grants_guard
  before insert or update on public.support_access_grants
  for each row execute function public.support_access_guard();
revoke execute on function public.support_access_guard() from public, anon, authenticated;

create or replace function public.grant_support_access(
  _org uuid, _grantee uuid, _reason text, _expires_at timestamptz
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if not public.has_permission(_org, 'organizations.manage')
     or _grantee = auth.uid()
     or char_length(btrim(coalesce(_reason, ''))) not between 5 and 500
     or _expires_at is null or _expires_at <= now()
     or _expires_at > now() + interval '7 days' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Replace any previous active grant for the pair atomically.
  update public.support_access_grants
     set revoked_at = now()
   where organization_id = _org and grantee_user_id = _grantee
     and revoked_at is null;
  insert into public.support_access_grants
    (organization_id, grantee_user_id, reason, granted_by, expires_at)
  values (_org, _grantee, btrim(_reason), auth.uid(), _expires_at)
  returning id into _id;
  return _id;
end $$;

create or replace function public.revoke_support_access(
  _org uuid, _grantee uuid
) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _n integer;
begin
  if not public.has_permission(_org, 'organizations.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.support_access_grants
     set revoked_at = now()
   where organization_id = _org and grantee_user_id = _grantee
     and revoked_at is null;
  get diagnostics _n = row_count;
  return _n;
end $$;

create or replace function public.revoke_support_access_by_id(_grant uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _g public.support_access_grants;
begin
  select * into _g from public.support_access_grants where id = _grant;
  if not found then return 0; end if;
  return public.revoke_support_access(_g.organization_id, _g.grantee_user_id);
end $$;

revoke insert, update, delete on public.support_access_grants
  from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'support_access_grants' and policyname = 'support_access_insert') then
    execute 'drop policy support_access_insert on public.support_access_grants';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'support_access_grants' and policyname = 'support_access_update') then
    execute 'drop policy support_access_update on public.support_access_grants';
  end if;
end $$;

revoke execute on function public.grant_support_access(uuid, uuid, text, timestamptz) from public, anon;
grant execute on function public.grant_support_access(uuid, uuid, text, timestamptz) to authenticated, service_role;
revoke execute on function public.revoke_support_access(uuid, uuid) from public, anon;
grant execute on function public.revoke_support_access(uuid, uuid) to authenticated, service_role;
revoke execute on function public.revoke_support_access_by_id(uuid) from public, anon;
grant execute on function public.revoke_support_access_by_id(uuid) to authenticated, service_role;

-- =====================================================================
-- 5) PII column closure: devices.push_token is write-only for the
-- client (g2-08 F3). Row scope was already self-only.
-- =====================================================================
revoke select on public.devices from authenticated;
grant select (id, user_id, platform, device_name, app_version,
              last_seen_at, created_at)
  on public.devices to authenticated;

-- =====================================================================
-- 6) advanced_report: reports.view is re-checked in every row's
-- branch (previously only the kind permission was, so a branch deny
-- on reports.view did not stop that branch's report, g2-04 F6).
-- Body otherwise identical to phase12.
-- =====================================================================
create or replace function public.advanced_report(
  _org uuid, _kind text, _from date, _to date, _branch uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _rows jsonb;
begin
  if _kind is null
     or _kind not in ('attendance','grades','finance','admissions') then
    raise exception 'INVALID_REPORT';
  end if;
  if not public.reports_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _from is null or _to is null or _to < _from or _to - _from > 1830 then
    raise exception 'INVALID_REPORT_RANGE';
  end if;
  if _branch is not null and not exists (
    select 1 from public.branches where id = _branch and organization_id = _org) then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if (_branch is not null
        and not public.has_permission(_org, 'reports.view', _branch))
     or (_branch is null
        and not public.has_permission_any(_org, 'reports.view')) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if _kind = 'attendance' then
    if not public.has_permission_any(_org, 'attendance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.section_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, cs.name as section_name,
               count(*) filter (where ar.status is not null) as marked,
               count(*) filter (where ar.status = 'present') as present,
               count(*) filter (where ar.status = 'absent') as absent,
               count(*) filter (where ar.status = 'late') as late,
               count(*) filter (where ar.status = 'excused') as excused,
               case when count(*) filter (where ar.status is not null) = 0 then null
                    else round(100.0 * count(*) filter (where ar.status in ('present','late'))
                               / count(*) filter (where ar.status is not null), 1)
               end as attendance_pct
          from public.attendance_sessions s
          join public.attendance_records ar
            on ar.session_id = s.id and ar.organization_id = s.organization_id
          join public.class_sections cs
            on cs.id = s.class_section_id and cs.organization_id = s.organization_id
          join public.branches b
            on b.id = s.branch_id and b.organization_id = s.organization_id
         where s.organization_id = _org and s.status in ('closed','approved')
           and s.session_date between _from and _to
           and (_branch is null or s.branch_id = _branch)
           and public.has_permission(_org, 'attendance.view', s.branch_id)
           and public.has_permission(_org, 'reports.view', s.branch_id)
         group by b.name, cs.name
      ) r;
  elsif _kind = 'grades' then
    if not public.has_permission_any(_org, 'grades.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.section_name, r.subject_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, cs.name as section_name,
               sub.name as subject_name,
               count(distinct a.id) as assessments,
               count(gs.id) filter (where gs.status = 'scored') as scored,
               count(gs.id) filter (where gs.status = 'absent') as absent,
               count(gs.id) filter (where gs.status = 'excused') as excused,
               round(avg(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as average_pct,
               round(min(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as lowest_pct,
               round(max(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as highest_pct
          from public.grade_assessments a
          join public.grade_scores gs
            on gs.assessment_id = a.id and gs.organization_id = a.organization_id
          join public.class_sections cs
            on cs.id = a.class_section_id and cs.organization_id = a.organization_id
          join public.subjects sub
            on sub.id = a.subject_id and sub.organization_id = a.organization_id
          join public.branches b
            on b.id = a.branch_id and b.organization_id = a.organization_id
         where a.organization_id = _org and a.status = 'published'
           and a.assessment_date between _from and _to
           and (_branch is null or a.branch_id = _branch)
           and public.has_permission(_org, 'grades.view', a.branch_id)
           and public.has_permission(_org, 'reports.view', a.branch_id)
         group by b.name, cs.name, sub.name
      ) r;
  elsif _kind = 'finance' then
    if not public.has_permission_any(_org, 'finance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name,
               (select currency_code from public.organizations where id = _org) as currency_code,
               coalesce(sum(i.total) filter (where i.status in ('issued','partially_paid','paid')), 0) as invoiced_total,
               coalesce(sum(i.discount_total) filter (where i.status in ('issued','partially_paid','paid')), 0) as discount_total,
               coalesce(sum(i.balance) filter (where i.status in ('issued','partially_paid')), 0) as outstanding_total,
               count(*) filter (where i.status in ('issued','partially_paid','paid')) as invoice_count,
               count(*) filter (where i.status = 'paid') as paid_count,
               coalesce((select sum(p.amount) from public.student_payments p
                          where p.organization_id = _org and p.branch_id = b.id
                            and p.status = 'completed'
                            and p.received_on between _from and _to), 0) as collected_total,
               coalesce((select sum(x.amount - x.paid_amount)
                           from public.invoice_installments x
                           join public.student_invoices y
                             on y.id = x.invoice_id and y.organization_id = x.organization_id
                          where x.organization_id = _org and y.branch_id = b.id
                            and x.status in ('pending','partial')
                            and x.due_date < current_date
                            and y.status in ('issued','partially_paid')), 0) as overdue_total
          from public.branches b
          left join public.student_invoices i
            on i.branch_id = b.id and i.organization_id = _org
           and coalesce(i.issued_on, i.created_at::date) between _from and _to
         where b.organization_id = _org and b.status <> 'archived'
           and (_branch is null or b.id = _branch)
           and public.has_permission(_org, 'finance.view', b.id)
           and public.has_permission(_org, 'reports.view', b.id)
         group by b.id, b.name
      ) r;
  else
    if not public.has_permission_any(_org, 'enrollments.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.status), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, e.status, count(*) as applications,
               count(*) filter (where e.status = 'enrolled') as enrolled
          from public.enrollments e
          join public.branches b
            on b.id = e.branch_id and b.organization_id = e.organization_id
         where e.organization_id = _org
           and e.applied_at::date between _from and _to
           and (_branch is null or e.branch_id = _branch)
           and public.has_permission(_org, 'enrollments.view', e.branch_id)
           and public.has_permission(_org, 'reports.view', e.branch_id)
         group by b.name, e.status
      ) r;
  end if;
  return jsonb_build_object('kind', _kind, 'from', _from, 'to', _to, 'rows', _rows);
end $$;

revoke execute on function public.advanced_report(uuid, text, date, date, uuid) from public, anon;
grant execute on function public.advanced_report(uuid, text, date, date, uuid) to authenticated, service_role;

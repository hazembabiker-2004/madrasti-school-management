-- =====================================================================
-- MADRASTI · Plan feature gate closure + branch-scope read tightening
-- =====================================================================
-- Closes the self-service plan bypass: organization_features was writable
-- directly by any holder of organizations.manage (the tenant owner), the
-- seeded plans contained no school modules, create_organization (phase
-- 06/11) enabled every available feature regardless of plan, and nothing
-- re-synced features when a plan changed. The gate now lives in the
-- database authority itself:
--   * entitlement = core feature, or listed in the current subscription
--     plan's features (available features only);
--   * effective   = entitlement AND the owner's on/off preference;
--   * has_permission / has_permission_any enforce the effective state, so
--     every RLS policy and RPC built on them is gated centrally;
--   * organization_features is RPC-only (set_organization_feature), and
--     enabling a feature outside the plan is rejected;
--   * subscription / plan changes re-sync feature rows by trigger.
-- Also: rls_auto_enable execute revoked (Supabase advisor WARN x2), and
-- branch-scoped readers no longer see organization-wide persons,
-- memberships, guardians, departments, audit or subscription rows.

-- ---------------------------------------------------------------- entitlement
create or replace function public.plan_entitles_feature(_org uuid, _feature text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.platform_features f
    where f.key = _feature and f.is_available
      and (f.is_core or exists (
        select 1
        from public.subscriptions s
        join public.subscription_plans p on p.id = s.plan_id
        where s.organization_id = _org
          and s.status in ('trialing', 'active', 'past_due')
          and p.features ? _feature))
  )
$$;
revoke execute on function public.plan_entitles_feature(uuid, text) from public, anon;
grant execute on function public.plan_entitles_feature(uuid, text) to authenticated, service_role;

-- Effective state: entitled by plan and not switched off by the owner.
-- A missing preference row means "on" (rows are synced, never required).
create or replace function public.org_feature_enabled(_org uuid, _feature text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.plan_entitles_feature(_org, _feature)
     and coalesce((select ofe.enabled from public.organization_features ofe
                    where ofe.organization_id = _org and ofe.feature_key = _feature), true)
$$;
revoke execute on function public.org_feature_enabled(uuid, text) from public, anon;
grant execute on function public.org_feature_enabled(uuid, text) to authenticated, service_role;

-- Which plan feature a permission belongs to; null = core, always on.
create or replace function public.permission_feature(_perm text) returns text
language sql stable security definer set search_path = public as $$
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
           else null
         end
  from public.permissions p
  where p.key = _perm and p.scope = 'organization'
$$;
revoke execute on function public.permission_feature(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- permission engine
-- Raw RBAC evaluation (phase 01 logic, unchanged). Internal only: role
-- authority checks must use this, because a role may legitimately carry
-- permissions for modules the current plan does not include yet.
create or replace function public.has_permission_raw(_org uuid, _perm text, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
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

-- Public evaluation = RBAC and plan gate. Unknown permissions fail closed.
create or replace function public.has_permission(_org uuid, _perm text, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.roles r where r.id = _role and r.organization_id = _org and r.scope = 'organization')
    and not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = _role and not public.has_permission_raw(_org, rp.permission_key, _branch))
$$;
revoke execute on function public.role_within_authority(uuid, uuid, uuid) from public, anon;
grant execute on function public.role_within_authority(uuid, uuid, uuid) to authenticated, service_role;

-- Suspended organizations / accounts lose direct reads too (same rule as
-- current_membership). my_context() does not use this, so the suspended
-- explanation screen keeps working.
create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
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
-- Ensure a preference row exists for every entitled feature. Existing
-- preferences are never touched: downgrading a plan disables modules via
-- entitlement, upgrading restores the owner's previous on/off choice.
create or replace function public.sync_organization_features(_org uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true
  from public.platform_features f
  where f.is_available and public.plan_entitles_feature(_org, f.key)
  on conflict (organization_id, feature_key) do nothing
$$;
revoke execute on function public.sync_organization_features(uuid) from public, anon, authenticated;

create or replace function public.set_organization_feature(_org uuid, _feature text, _enabled boolean) returns void
language plpgsql security definer set search_path = public as $$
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
  insert into public.organization_features (organization_id, feature_key, enabled, updated_by, updated_at)
  values (_org, _feature, _enabled, auth.uid(), now())
  on conflict (organization_id, feature_key)
  do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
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
-- Seeded plans now include the school modules that exist (union, so any
-- platform customization already stored is preserved). Audit stays a
-- growth/enterprise feature, as seeded in phase 01.
update public.subscription_plans p
   set features = (
     select jsonb_agg(distinct v)
     from jsonb_array_elements_text(
       p.features || '["academics","attendance","grades","timetable","finance"]'::jsonb) as v)
 where p.code in ('starter', 'growth', 'enterprise');

select public.sync_organization_features(o.id) from public.organizations o;

-- ---------------------------------------------------------------- re-sync on plan change
create or replace function public.sync_features_on_subscription_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_organization_features(new.organization_id);
  return null;
end $$;
revoke execute on function public.sync_features_on_subscription_change() from public, anon, authenticated;
drop trigger if exists subscriptions_sync_features on public.subscriptions;
create trigger subscriptions_sync_features
  after insert or update of plan_id, status on public.subscriptions
  for each row execute function public.sync_features_on_subscription_change();

create or replace function public.sync_features_on_plan_change() returns trigger
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists subscription_plans_sync_features on public.subscription_plans;
create trigger subscription_plans_sync_features
  after update of features on public.subscription_plans
  for each row execute function public.sync_features_on_plan_change();

-- ---------------------------------------------------------------- create_organization (phase 11 set, gated)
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
  -- Only the features the chosen plan entitles (plus core), never all.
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
           'timetable.view','timetable.manage'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage',
           'finance.view','finance.invoice','finance.collect'))
      or (_r.key = 'accountant' and p.key in
          ('organizations.view','branches.view','students.view','enrollments.view',
           'finance.view','finance.manage','finance.invoice','finance.collect','finance.correct'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record','grades.view',
           'timetable.view','finance.view','finance.collect'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record',
           'grades.view','grades.record','timetable.view'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view','grades.view','timetable.view','finance.view')));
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

-- ---------------------------------------------------------------- Supabase advisor: rls_auto_enable
-- Platform-installed helper on live Supabase; absent in CI. Revoking API
-- execute does not affect its event-trigger use by the function owner.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------- branch-scope read tightening
-- Guardians follow their students' branches (unlinked guardians are
-- organization-wide only), like persons already did via school helpers.
create or replace function public.can_view_guardian(_guardian uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.guardians g
    join public.student_guardians sg on sg.guardian_id = g.id
    join public.students s on s.id = sg.student_id
    where g.id = _guardian
      and public.has_permission(s.organization_id, 'students.view', s.branch_id))
    or exists (
    select 1 from public.guardians g
    where g.id = _guardian
      and not exists (select 1 from public.student_guardians sg where sg.guardian_id = g.id)
      and public.has_permission(g.organization_id, 'students.view'))
$$;
revoke execute on function public.can_view_guardian(uuid) from public, anon;
grant execute on function public.can_view_guardian(uuid) to authenticated, service_role;

create or replace function public.can_manage_guardian(_guardian uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.guardians g
    join public.student_guardians sg on sg.guardian_id = g.id
    join public.students s on s.id = sg.student_id
    where g.id = _guardian
      and public.has_permission(s.organization_id, 'students.manage', s.branch_id))
    or exists (
    select 1 from public.guardians g
    where g.id = _guardian
      and not exists (select 1 from public.student_guardians sg where sg.guardian_id = g.id)
      and public.has_permission(g.organization_id, 'students.manage'))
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
                         and public.has_permission(organization_id, 'students.view', s.branch_id)))
      or public.has_support_access(organization_id));

-- Persons / memberships / assignments: organization-wide users.view, self,
-- or school-person visibility. A branch-scoped users.view no longer reads
-- every person (national ids included) in the organization.
drop policy if exists persons_read on public.persons;
create policy persons_read on public.persons for select to authenticated
  using ((organization_id in (select public.my_org_ids()) and (public.has_permission(organization_id, 'users.view')
            or id in (select m.person_id from public.organization_memberships m where m.user_id = (select auth.uid()))
            or public.can_view_school_person(id)))
      or public.has_support_access(organization_id));

drop policy if exists memberships_read on public.organization_memberships;
create policy memberships_read on public.organization_memberships for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids()) and public.has_permission(organization_id, 'users.view'))
      or public.has_support_access(organization_id));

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

drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated
  using ((organization_id is not null and organization_id in (select public.my_org_ids())
          and public.has_permission(organization_id, 'audit_logs.view'))
      or ((select public.has_platform_permission('platform.audit_logs.view'))
          and (organization_id is null or entity_type in ('organizations','subscriptions','support_access_grants'))));
drop policy if exists activity_read on public.activity_logs;
create policy activity_read on public.activity_logs for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids())
          and public.has_permission(organization_id, 'audit_logs.view')));

drop policy if exists registration_codes_read on public.registration_codes;
create policy registration_codes_read on public.registration_codes for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and public.has_permission(organization_id, 'registration.view'));

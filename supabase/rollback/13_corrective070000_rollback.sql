-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · corrective070000 · plan gate + phase67 corrective + unified RLS/RBAC closure
-- Reverts migration 20261224070000. NOT a casual down-migration: after real data
-- exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order:
-- 070000, 12, 11, 043100, 043000, 10, 09, 08, 07, 06.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'corrective070000';
-- and, when phase tables/related rows are non-empty, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_GATE_AND_PHASE67_FINDINGS';
-- This rollback reopens closed findings; never expose the result to users.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224070000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _total bigint := 0; _n bigint; _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'corrective070000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''corrective070000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_GATE_AND_PHASE67_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224070000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    null; -- no migration ledger: order guard below still applies
  end if;

  execute $q$select count(*) from public.organization_features where disabled_by_plan$q$ into _n; _total := _total + _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

-- Restore every function the corrective overwrote, exactly as the
-- previous migration in the canonical order left it.
create or replace function public.has_permission(_org uuid, _perm text, _branch uuid default null) returns boolean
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

create or replace function public.has_permission_any(_org uuid, _perm text) returns boolean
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

create or replace function public.role_within_authority(_org uuid, _role uuid, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.roles r where r.id = _role and r.organization_id = _org and r.scope = 'organization')
    and not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = _role and not public.has_permission(_org, rp.permission_key, _branch))
$$;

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
-- 070000 redefined this guard on plan_entitles_feature (past_due grace);
-- restore the phase-06 form before that helper is dropped below.
create or replace function public.organization_feature_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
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
revoke execute on function public.organization_feature_guard()
  from public, anon, authenticated;
create or replace function public.can_view_school_person(_person uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.students s
     where s.person_id = _person
       and public.has_permission(s.organization_id, 'students.view', s.branch_id))
    or exists (
    select 1 from public.guardians g
     join public.student_guardians sg on sg.guardian_id = g.id
     join public.students s on s.id = sg.student_id
     where g.person_id = _person
       and public.has_permission(s.organization_id, 'students.view', s.branch_id))
    or exists (
    select 1 from public.staff_members m
     where m.person_id = _person
       and public.has_permission(m.organization_id, 'staff.view', m.branch_id))
$$;

create or replace function public.can_manage_school_person(_person uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.students s
     where s.person_id = _person
       and public.has_permission(s.organization_id, 'students.manage', s.branch_id))
    or exists (
    select 1 from public.guardians g
     where g.person_id = _person
       and (exists (select 1 from public.student_guardians sg
                     join public.students s on s.id = sg.student_id
                    where sg.guardian_id = g.id
                      and public.has_permission(s.organization_id, 'students.manage', s.branch_id))
            or (not exists (select 1 from public.student_guardians sg where sg.guardian_id = g.id)
                and public.has_permission_any(g.organization_id, 'students.manage'))))
    or exists (
    select 1 from public.staff_members m
     where m.person_id = _person
       and public.has_permission(m.organization_id, 'staff.manage', m.branch_id))
$$;

create or replace function public.guard_enrollment() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _section public.class_sections;
  _student_branch uuid;
  _term_year uuid;
  _max integer;
  _count integer;
  _found boolean;
begin
  select branch_id into _student_branch from public.students
   where id = new.student_id and organization_id = new.organization_id;
  if _student_branch is null then raise exception 'STUDENT_NOT_FOUND'; end if;
  if new.branch_id <> _student_branch then raise exception 'ENROLLMENT_BRANCH_MISMATCH'; end if;

  if new.academic_term_id is not null then
    select academic_year_id into _term_year from public.academic_terms
     where id = new.academic_term_id and organization_id = new.organization_id;
    if _term_year is null or _term_year <> new.academic_year_id then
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

  if new.status = 'enrolled' and (tg_op = 'INSERT' or old.status <> 'enrolled') then
    select count(*) into _count from public.enrollments
     where class_section_id = new.class_section_id and status = 'enrolled' and id <> new.id;
    if _count >= _section.capacity then raise exception 'SECTION_FULL'; end if;

    perform 1 from public.organizations where id = new.organization_id for update;
    select p.max_students, true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id and s.status in ('trialing','active','past_due');
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(distinct student_id) into _count from public.enrollments
     where organization_id = new.organization_id and status = 'enrolled' and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_STUDENTS_REACHED'; end if;
  end if;
  return new;
end $$;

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
create or replace function public.registration_code_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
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
    else _v end
$$;
revoke execute on function public.sanitize_metadata(jsonb) from public, anon, authenticated;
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
  if not exists (select 1 from public.organizations where id = _org and status <> 'archived') then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;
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
create or replace function public.create_student(
  _org uuid, _branch uuid, _full_name text, _full_name_en text default null,
  _gender text default null, _date_of_birth date default null, _national_id text default null,
  _phone text default null, _previous_school text default null,
  _guardian_name text default null, _guardian_phone text default null,
  _guardian_email text default null, _relationship text default 'father',
  _scheme uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _person uuid; _student uuid; _gperson uuid; _guardian uuid;
begin
  if not public.has_permission(_org, 'students.manage', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.branches
                  where id = _branch and organization_id = _org and status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if char_length(btrim(coalesce(_full_name, ''))) < 2 then raise exception 'INVALID_NAME'; end if;
  if _date_of_birth is not null and _date_of_birth > current_date then
    raise exception 'INVALID_BIRTH_DATE';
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
   where f.is_available and (f.is_core or p.features ? f.key);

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
-- Restore policies the corrective replaced.
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'guardians' and policyname = 'guardians_read') then
    execute 'drop policy guardians_read on public.guardians';
  end if;
end $$;
create policy guardians_read on public.guardians for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'students.view'))
      or public.has_support_access(organization_id));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'guardians' and policyname = 'guardians_update') then
    execute 'drop policy guardians_update on public.guardians';
  end if;
end $$;
create policy guardians_update on public.guardians for update to authenticated
  using (public.has_permission_any(organization_id, 'students.manage'))
  with check (public.has_permission_any(organization_id, 'students.manage'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'student_guardians' and policyname = 'student_guardians_read') then
    execute 'drop policy student_guardians_read on public.student_guardians';
  end if;
end $$;
create policy student_guardians_read on public.student_guardians for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'students.view'))
      or public.has_support_access(organization_id));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'registration_codes' and policyname = 'registration_codes_read') then
    execute 'drop policy registration_codes_read on public.registration_codes';
  end if;
end $$;
create policy registration_codes_read on public.registration_codes for select to authenticated
  using (public.has_permission(organization_id, 'registration.view'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'registration_codes' and policyname = 'registration_codes_insert') then
    execute 'drop policy registration_codes_insert on public.registration_codes';
  end if;
end $$;
create policy registration_codes_insert on public.registration_codes for insert to authenticated
  with check (public.has_permission(organization_id, 'registration.generate')
              and used_at is null
              and expires_at > now()
              and expires_at <= now() + interval '366 days');
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'audit_logs' and policyname = 'audit_read') then
    execute 'drop policy audit_read on public.audit_logs';
  end if;
end $$;
create policy audit_read on public.audit_logs for select to authenticated
  using ((organization_id is not null
          and public.has_permission(organization_id, 'audit_logs.view'))
      or ((select public.has_platform_permission('platform.audit_logs.view'))
          and (organization_id is null
               or entity_type in ('organizations', 'subscriptions', 'support_access_grants'))));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'activity_logs' and policyname = 'activity_read') then
    execute 'drop policy activity_read on public.activity_logs';
  end if;
end $$;
create policy activity_read on public.activity_logs for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id is not null
          and public.has_permission(organization_id, 'audit_logs.view')));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'activity_logs' and policyname = 'activity_insert') then
    execute 'drop policy activity_insert on public.activity_logs';
  end if;
end $$;
create policy activity_insert on public.activity_logs for insert to authenticated
  with check (user_id = (select auth.uid())
              and (organization_id is null
                   or public.current_membership(organization_id) is not null)
              and octet_length(metadata::text) <= 2048);
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_roles' and policyname = 'user_roles_read') then
    execute 'drop policy user_roles_read on public.user_roles';
  end if;
end $$;
create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids())
          and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)))
      or (organization_id is null and (select public.has_platform_permission('platform.organizations.view'))));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_permission_overrides' and policyname = 'overrides_read') then
    execute 'drop policy overrides_read on public.user_permission_overrides';
  end if;
end $$;
create policy overrides_read on public.user_permission_overrides for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_branch_access' and policyname = 'branch_access_read') then
    execute 'drop policy branch_access_read on public.user_branch_access';
  end if;
end $$;
create policy branch_access_read on public.user_branch_access for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'user_department_access' and policyname = 'department_access_read') then
    execute 'drop policy department_access_read on public.user_department_access';
  end if;
end $$;
create policy department_access_read on public.user_department_access for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'departments' and policyname = 'departments_read') then
    execute 'drop policy departments_read on public.departments';
  end if;
end $$;
create policy departments_read on public.departments for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'departments.view'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'positions' and policyname = 'positions_read') then
    execute 'drop policy positions_read on public.positions';
  end if;
end $$;
create policy positions_read on public.positions for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'departments.view'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'subscriptions' and policyname = 'subscriptions_read') then
    execute 'drop policy subscriptions_read on public.subscriptions';
  end if;
end $$;
create policy subscriptions_read on public.subscriptions for select to authenticated
  using (public.has_permission_any(organization_id, 'subscriptions.view') or (select public.has_platform_permission('platform.organizations.view')));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'subscription_invoices' and policyname = 'invoices_read') then
    execute 'drop policy invoices_read on public.subscription_invoices';
  end if;
end $$;
create policy invoices_read on public.subscription_invoices for select to authenticated
  using (public.has_permission_any(organization_id, 'subscriptions.view') or (select public.has_platform_permission('platform.organizations.view')));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'usage_metrics' and policyname = 'usage_read') then
    execute 'drop policy usage_read on public.usage_metrics';
  end if;
end $$;
create policy usage_read on public.usage_metrics for select to authenticated
  using (public.has_permission_any(organization_id, 'subscriptions.view') or (select public.has_platform_permission('platform.organizations.view')));
-- organization_features direct writes and activity inserts return to
-- the phase-01/06 grants and policies (this is the security
-- regression the flag above acknowledges).
grant insert (organization_id, feature_key, enabled, updated_by),
      update (enabled, updated_by, updated_at)
  on public.organization_features to authenticated;
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'organization_features' and policyname = 'organization_features_insert') then
    execute 'drop policy organization_features_insert on public.organization_features';
  end if;
end $$;
create policy organization_features_insert on public.organization_features for insert to authenticated
  with check (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
             and tablename = 'organization_features' and policyname = 'organization_features_update') then
    execute 'drop policy organization_features_update on public.organization_features';
  end if;
end $$;
create policy organization_features_update on public.organization_features for update to authenticated
  using (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')))
  with check (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')));
grant insert (organization_id, user_id, activity, metadata) on public.activity_logs to authenticated;


-- ---------------------------------------------------------------------
-- Unified RLS/RBAC closure section (final section of 070000) rollback:
-- restore every function it overwrote to its pre-070000 definition,
-- recreate the direct-write RBAC/support policies and column grants it
-- revoked, restore devices table-level select, and drop its new RPCs,
-- stamp/guard triggers and partial unique index. Read policies it
-- replaced are already restored above to their pre-070000 form, and
-- has_permission_any is already restored above.
-- ---------------------------------------------------------------------

create or replace function public.membership_is_owner(_org uuid, _membership uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.organization_id = _org and ur.membership_id = _membership and r.key = 'owner')
$$;
revoke execute on function public.membership_is_owner(uuid, uuid) from public, anon;
grant execute on function public.membership_is_owner(uuid, uuid) to authenticated, service_role;

create or replace function public.has_permission_in_department(_org uuid, _perm text, _dept uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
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

create or replace function public.can_see_branch(_org uuid, _branch uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.has_permission(_org, 'branches.view', _branch)
    or (public.has_permission_any(_org, 'branches.view') and exists (
      select 1 from public.user_branch_access a
      where a.branch_id = _branch and a.membership_id = public.current_membership(_org)))
$$;
revoke execute on function public.can_see_branch(uuid, uuid) from public, anon;
grant execute on function public.can_see_branch(uuid, uuid) to authenticated, service_role;

create or replace function public.membership_in_caller_scope(_org uuid, _membership uuid, _perm text)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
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
language sql stable security definer set search_path = public, pg_temp as $$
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

create or replace function public.can_attendance(
  _org uuid, _branch uuid, _section uuid, _perm text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.attendance_feature_enabled(_org)
     and (public.has_permission(_org, _perm, _branch)
      or (_perm in ('attendance.view', 'attendance.record')
          and public.has_permission_any(_org, _perm)
          -- A3: has_permission_any ignores branch-scoped denies; an
          -- explicit deny for this section's branch stops the homeroom
          -- path too.
          and not exists (
            select 1 from public.user_permission_overrides o
             where o.membership_id = public.current_membership(_org)
               and o.permission_key = _perm and o.effect = 'deny'
               and (o.expires_at is null or o.expires_at > now())
               and (o.branch_id is null or o.branch_id = _branch))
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
          and public.has_permission_any(_org, _perm)
          -- G3: naming a view-only staffer as teacher grants nothing;
          -- the teacher path always requires grades.record somewhere.
          and public.has_permission_any(_org, 'grades.record')
          -- A3 pattern: has_permission_any ignores branch-scoped denies;
          -- an explicit deny for this branch stops the teacher path too.
          and not exists (
            select 1 from public.user_permission_overrides o
             where o.membership_id = public.current_membership(_org)
               and o.permission_key = _perm and o.effect = 'deny'
               and (o.expires_at is null or o.expires_at > now())
               and (o.branch_id is null or o.branch_id = _branch))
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
          and public.has_permission_any(_org, 'timetable.view')
          -- has_permission_any ignores branch-scoped denies; an explicit
          -- deny for this branch stops the teacher path too (A3 pattern).
          and not exists (
            select 1 from public.user_permission_overrides o
             where o.membership_id = public.current_membership(_org)
               and o.permission_key = 'timetable.view' and o.effect = 'deny'
               and (o.expires_at is null or o.expires_at > now())
               and (o.branch_id is null or o.branch_id = _branch))
          and public.is_timetable_teacher(_org, _entry)))
$$;
revoke execute on function public.can_timetable(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_timetable(uuid, uuid, uuid, text) to authenticated, service_role;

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
  if not public.has_permission_any(_org, 'reports.view') then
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
         group by b.name, e.status
      ) r;
  end if;
  return jsonb_build_object('kind', _kind, 'from', _from, 'to', _to, 'rows', _rows);
end $$;
revoke execute on function public.advanced_report(uuid, text, date, date, uuid) from public, anon;
grant execute on function public.advanced_report(uuid, text, date, date, uuid) to authenticated, service_role;


create policy roles_insert on public.roles for insert to authenticated
  with check (scope = 'organization' and public.has_permission(organization_id, 'roles.create'));
create policy roles_update on public.roles for update to authenticated
  using (not is_system and public.has_permission(organization_id, 'roles.update'))
  with check (not is_system and public.has_permission(organization_id, 'roles.update'));
create policy roles_delete on public.roles for delete to authenticated
  using (not is_system and public.has_permission(organization_id, 'roles.delete')
         and not exists (select 1 from public.user_roles ur where ur.role_id = roles.id));
create policy role_permissions_insert on public.role_permissions for insert to authenticated
  with check (organization_id is not null and public.role_is_editable(role_id)
              and public.has_permission(organization_id, 'roles.assign_permissions')
              and public.has_permission(organization_id, permission_key));
create policy role_permissions_delete on public.role_permissions for delete to authenticated
  using (organization_id is not null and public.role_is_editable(role_id)
         and public.has_permission(organization_id, 'roles.assign_permissions'));
create policy user_roles_insert on public.user_roles for insert to authenticated
  with check (organization_id is not null and scope_type in ('organization','branch','department')
              and public.has_permission(organization_id, 'users.assign_roles', branch_id)
              and public.role_within_authority(organization_id, role_id, branch_id));
create policy user_roles_delete on public.user_roles for delete to authenticated
  using (organization_id is not null
         and public.has_permission(organization_id, 'users.assign_roles', branch_id)
         and public.role_within_authority(organization_id, role_id, branch_id));
create policy overrides_insert on public.user_permission_overrides for insert to authenticated
  with check (public.has_permission(organization_id, 'permissions.manage')
              and membership_id <> public.current_membership(organization_id)
              and (effect = 'grant'
                   or not public.membership_is_owner(organization_id, membership_id))
              and (effect = 'deny' or public.has_permission(organization_id, permission_key, branch_id)));
create policy overrides_delete on public.user_permission_overrides for delete to authenticated
  using (public.has_permission(organization_id, 'permissions.manage')
         and membership_id <> public.current_membership(organization_id)
         and not public.membership_is_owner(organization_id, membership_id));
create policy branch_access_insert on public.user_branch_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles')
              and membership_id <> public.current_membership(organization_id)
              and not public.membership_is_owner(organization_id, membership_id)
              and public.can_see_branch(organization_id, branch_id));
create policy branch_access_delete on public.user_branch_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles')
         and membership_id <> public.current_membership(organization_id)
         and not public.membership_is_owner(organization_id, membership_id));
create policy department_access_insert on public.user_department_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles')
              and membership_id <> public.current_membership(organization_id)
              and not public.membership_is_owner(organization_id, membership_id)
              and exists (select 1 from public.departments d
                          where d.id = department_id and d.organization_id = organization_id
                            and (d.branch_id is null
                                 or public.can_see_branch(organization_id, d.branch_id))));
create policy department_access_delete on public.user_department_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles')
         and membership_id <> public.current_membership(organization_id)
         and not public.membership_is_owner(organization_id, membership_id));
create policy support_access_insert on public.support_access_grants for insert to authenticated
  with check (public.has_permission(organization_id, 'organizations.manage') and granted_by = (select auth.uid()));
create policy support_access_update on public.support_access_grants for update to authenticated
  using (public.has_permission(organization_id, 'organizations.manage'))
  with check (public.has_permission(organization_id, 'organizations.manage'));

grant insert (organization_id, scope, key, name_ar, name_en, description, created_by), update (name_ar, name_en, description), delete on public.roles to authenticated;
grant insert (role_id, permission_key), delete on public.role_permissions to authenticated;
grant insert (organization_id, membership_id, role_id, scope_type, branch_id, department_id), delete on public.user_roles to authenticated;
grant insert (organization_id, membership_id, permission_key, effect, branch_id, reason, expires_at, created_by), delete on public.user_permission_overrides to authenticated;
grant insert (organization_id, membership_id, branch_id, granted_by), delete on public.user_branch_access to authenticated;
grant insert (organization_id, membership_id, department_id, granted_by), delete on public.user_department_access to authenticated;
grant insert (organization_id, grantee_user_id, reason, granted_by, expires_at), update (revoked_at) on public.support_access_grants to authenticated;
revoke select (id, user_id, platform, device_name, app_version, last_seen_at, created_at) on public.devices from authenticated;
grant select on public.devices to authenticated;

do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'user_permission_overrides_stamp_author'
             and tgrelid = 'public.user_permission_overrides'::regclass and not tgisinternal) then
    execute 'drop trigger user_permission_overrides_stamp_author on public.user_permission_overrides';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'user_branch_access_stamp_author'
             and tgrelid = 'public.user_branch_access'::regclass and not tgisinternal) then
    execute 'drop trigger user_branch_access_stamp_author on public.user_branch_access';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'user_department_access_stamp_author'
             and tgrelid = 'public.user_department_access'::regclass and not tgisinternal) then
    execute 'drop trigger user_department_access_stamp_author on public.user_department_access';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'support_access_grants_guard'
             and tgrelid = 'public.support_access_grants'::regclass and not tgisinternal) then
    execute 'drop trigger support_access_grants_guard on public.support_access_grants';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_indexes where schemaname = 'public'
             and indexname = 'support_access_one_active_idx') then
    execute 'drop index public.support_access_one_active_idx';
  end if;
end $$;

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'revoke_support_access_by_id' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'grant_support_access' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'revoke_support_access' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_role' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'update_role' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'delete_role' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'add_role_permission' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'remove_role_permission' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'assign_user_role' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'remove_user_role' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'set_permission_override' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'remove_permission_override' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'grant_branch_access' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'revoke_branch_access' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'grant_department_access' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'revoke_department_access' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'permission_denied_for_caller' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'has_permission_any_not_denied' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'stamp_override_author' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'stamp_access_author' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'support_access_guard' loop
    execute format('drop function %s', r.sig); end loop;
end $$;
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='revoke_support_access_by_id') then raise exception 'ROLLBACK_VERIFY_FAILED: function revoke_support_access_by_id still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='grant_support_access') then raise exception 'ROLLBACK_VERIFY_FAILED: function grant_support_access still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='revoke_support_access') then raise exception 'ROLLBACK_VERIFY_FAILED: function revoke_support_access still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='create_role') then raise exception 'ROLLBACK_VERIFY_FAILED: function create_role still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='update_role') then raise exception 'ROLLBACK_VERIFY_FAILED: function update_role still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='delete_role') then raise exception 'ROLLBACK_VERIFY_FAILED: function delete_role still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='add_role_permission') then raise exception 'ROLLBACK_VERIFY_FAILED: function add_role_permission still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='remove_role_permission') then raise exception 'ROLLBACK_VERIFY_FAILED: function remove_role_permission still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='assign_user_role') then raise exception 'ROLLBACK_VERIFY_FAILED: function assign_user_role still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='remove_user_role') then raise exception 'ROLLBACK_VERIFY_FAILED: function remove_user_role still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='set_permission_override') then raise exception 'ROLLBACK_VERIFY_FAILED: function set_permission_override still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='remove_permission_override') then raise exception 'ROLLBACK_VERIFY_FAILED: function remove_permission_override still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='grant_branch_access') then raise exception 'ROLLBACK_VERIFY_FAILED: function grant_branch_access still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='revoke_branch_access') then raise exception 'ROLLBACK_VERIFY_FAILED: function revoke_branch_access still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='grant_department_access') then raise exception 'ROLLBACK_VERIFY_FAILED: function grant_department_access still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='revoke_department_access') then raise exception 'ROLLBACK_VERIFY_FAILED: function revoke_department_access still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='permission_denied_for_caller') then raise exception 'ROLLBACK_VERIFY_FAILED: function permission_denied_for_caller still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='has_permission_any_not_denied') then raise exception 'ROLLBACK_VERIFY_FAILED: function has_permission_any_not_denied still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='stamp_override_author') then raise exception 'ROLLBACK_VERIFY_FAILED: function stamp_override_author still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='stamp_access_author') then raise exception 'ROLLBACK_VERIFY_FAILED: function stamp_access_author still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='support_access_guard') then raise exception 'ROLLBACK_VERIFY_FAILED: function support_access_guard still exists'; end if;
  if exists (select 1 from pg_indexes where schemaname='public' and indexname='support_access_one_active_idx') then raise exception 'ROLLBACK_VERIFY_FAILED: support_access_one_active_idx still exists'; end if;
end $$;

-- Drop corrective triggers, then its new functions, then the column.
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'subscriptions_sync_features'
             and tgrelid = 'public.subscriptions'::regclass and not tgisinternal) then
    execute 'drop trigger subscriptions_sync_features on public.subscriptions';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'subscription_plans_sync_features'
             and tgrelid = 'public.subscription_plans'::regclass and not tgisinternal) then
    execute 'drop trigger subscription_plans_sync_features on public.subscription_plans';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'class_sections_guard_capacity'
             and tgrelid = 'public.class_sections'::regclass and not tgisinternal) then
    execute 'drop trigger class_sections_guard_capacity on public.class_sections';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'class_sections_guard_invariants'
             and tgrelid = 'public.class_sections'::regclass and not tgisinternal) then
    execute 'drop trigger class_sections_guard_invariants on public.class_sections';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'students_guard_invariants'
             and tgrelid = 'public.students'::regclass and not tgisinternal) then
    execute 'drop trigger students_guard_invariants on public.students';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'staff_members_guard_invariants'
             and tgrelid = 'public.staff_members'::regclass and not tgisinternal) then
    execute 'drop trigger staff_members_guard_invariants on public.staff_members';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'academic_years_guard_terms'
             and tgrelid = 'public.academic_years'::regclass and not tgisinternal) then
    execute 'drop trigger academic_years_guard_terms on public.academic_years';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'departments_guard_invariants'
             and tgrelid = 'public.departments'::regclass and not tgisinternal) then
    execute 'drop trigger departments_guard_invariants on public.departments';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'positions_guard_invariants'
             and tgrelid = 'public.positions'::regclass and not tgisinternal) then
    execute 'drop trigger positions_guard_invariants on public.positions';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'branches_guard_invariants'
             and tgrelid = 'public.branches'::regclass and not tgisinternal) then
    execute 'drop trigger branches_guard_invariants on public.branches';
  end if;
end $$;
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'organizations_guard_locale'
             and tgrelid = 'public.organizations'::regclass and not tgisinternal) then
    execute 'drop trigger organizations_guard_locale on public.organizations';
  end if;
end $$;
-- registration_codes_guard / audit+activity sanitize triggers predate
-- the corrective (phase 06) and stay, now running restored functions.
-- Drop phase functions by exact catalog signature (no CASCADE).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'plan_entitles_feature' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'org_feature_enabled' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'feature_in_current_plan' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'permission_feature' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'has_permission_raw' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'has_permission_any_raw' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_view_guardian' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_manage_guardian' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_section_capacity' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_class_section' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_student' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_staff_member' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_academic_year' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_department' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_position' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_branch' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'repair_starter_role_widening' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'redeem_registration_code' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'guard_organization_locale' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'log_activity' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'valid_contact' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'set_organization_feature' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sync_features_on_subscription_change' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sync_features_on_plan_change' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sync_organization_features' and p.pronargs = 1 loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sync_organization_features' and p.pronargs = 2 loop
    execute format('drop function %s', r.sig); end loop;
end $$;
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'organization_features'
               and column_name = 'disabled_by_plan') then
    execute 'alter table public.organization_features drop column disabled_by_plan';
  end if;
end $$;

do $$
begin

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='plan_entitles_feature') then raise exception 'ROLLBACK_VERIFY_FAILED: function plan_entitles_feature still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='org_feature_enabled') then raise exception 'ROLLBACK_VERIFY_FAILED: function org_feature_enabled still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='feature_in_current_plan') then raise exception 'ROLLBACK_VERIFY_FAILED: function feature_in_current_plan still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='permission_feature') then raise exception 'ROLLBACK_VERIFY_FAILED: function permission_feature still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='has_permission_raw') then raise exception 'ROLLBACK_VERIFY_FAILED: function has_permission_raw still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='has_permission_any_raw') then raise exception 'ROLLBACK_VERIFY_FAILED: function has_permission_any_raw still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='can_view_guardian') then raise exception 'ROLLBACK_VERIFY_FAILED: function can_view_guardian still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='can_manage_guardian') then raise exception 'ROLLBACK_VERIFY_FAILED: function can_manage_guardian still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_section_capacity') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_section_capacity still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_class_section') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_class_section still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_student') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_student still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_staff_member') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_staff_member still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_academic_year') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_academic_year still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_department') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_department still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_position') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_position still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_branch') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_branch still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='repair_starter_role_widening') then raise exception 'ROLLBACK_VERIFY_FAILED: function repair_starter_role_widening still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='redeem_registration_code') then raise exception 'ROLLBACK_VERIFY_FAILED: function redeem_registration_code still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='guard_organization_locale') then raise exception 'ROLLBACK_VERIFY_FAILED: function guard_organization_locale still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='log_activity') then raise exception 'ROLLBACK_VERIFY_FAILED: function log_activity still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='valid_contact') then raise exception 'ROLLBACK_VERIFY_FAILED: function valid_contact still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='set_organization_feature') then raise exception 'ROLLBACK_VERIFY_FAILED: function set_organization_feature still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='sync_features_on_subscription_change') then raise exception 'ROLLBACK_VERIFY_FAILED: function sync_features_on_subscription_change still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='sync_features_on_plan_change') then raise exception 'ROLLBACK_VERIFY_FAILED: function sync_features_on_plan_change still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='sync_organization_features') then raise exception 'ROLLBACK_VERIFY_FAILED: function sync_organization_features still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='sync_organization_features') then raise exception 'ROLLBACK_VERIFY_FAILED: function sync_organization_features still exists'; end if;
  null; -- marker selected after verification below
end $$;

commit;

select 'ROLLBACK_CORRECTIVE070000_OK' as rollback_marker;

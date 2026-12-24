-- =====================================================================
-- MADRASTI · Phase 06/07 vulnerability closure (corrective migration)
-- Stacked on the pre-live SQL integration (PR #39): plan seeds/sync and
-- grants from that stack are assumed, merged phase-06/07 migrations are
-- NOT edited. Every statement is safe to re-run and safe on top of the
-- merged main phase 06 (which already carries persons/registration/
-- activity hardening) as well as on the integration stack.
-- Closes findings F1-F12 of cron-vuln-phase67-report.md:
--   F1 academics feature enforced in the permission engine itself
--   F2 guardians follow their students' branches (PII scope)
--   F3 section capacity on transfer + capacity shrink guard
--   F4 starter-role widening repaired for clearly-custom roles
--   F5 enrollment requires live subscription/year/term/branch/student
--   F6 cross-table invariants on direct updates (section/student/staff/
--      year/department/position/branch)
--   F7 shared/unlinked guardian person edits restricted
--   F8 suspended accounts cannot claim admin or accept invitations
--   F9 registration codes: created_by pinned, longer codes, atomic redeem
--   F10 subscription assignment serialized; org locale/timezone validated
--   F11 activity log is RPC-only with PII-value redaction
--   F12 student/staff creation input, scheme-type and applicant-cap checks
-- =====================================================================

-- ---------------------------------------------------------------- F1/F5 entitlement
-- A subscription only entitles while its period is live; past_due keeps a
-- documented 30-day grace after period_end, then modules close (core stays).
create or replace function public.plan_entitles_feature(_org uuid, _feature text) returns boolean
language sql stable security definer set search_path = public as $$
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
revoke execute on function public.plan_entitles_feature(uuid, text) from public, anon;
grant execute on function public.plan_entitles_feature(uuid, text) to authenticated, service_role;

-- Effective state: entitled by plan and not switched off by the owner.
create or replace function public.org_feature_enabled(_org uuid, _feature text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.plan_entitles_feature(_org, _feature)
     and coalesce((select ofe.enabled from public.organization_features ofe
                    where ofe.organization_id = _org and ofe.feature_key = _feature), true)
$$;
revoke execute on function public.org_feature_enabled(uuid, text) from public, anon;
grant execute on function public.org_feature_enabled(uuid, text) to authenticated, service_role;

-- Keep the phase-06 policy helper on the same live-period rule.
create or replace function public.feature_in_current_plan(_org uuid, _feature_key text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.plan_entitles_feature(_org, _feature_key)
$$;
revoke execute on function public.feature_in_current_plan(uuid, text) from public, anon;
grant execute on function public.feature_in_current_plan(uuid, text)
  to authenticated, service_role;

-- Which plan feature a permission belongs to; null = core, always on.
-- School-core permissions (students/staff/enrollments) ride the academics
-- module, so disabling academics closes the whole phase-07 surface.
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

-- Raw RBAC evaluation (phase-01 logic, unchanged). Internal only: role
-- authority checks use this, because a role may legitimately carry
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

-- The gate itself: every RLS policy and RPC built on has_permission /
-- has_permission_any now also requires the permission's module to be
-- entitled and switched on. This is the single enforcement point.
create or replace function public.has_permission(_org uuid, _perm text, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission_raw(_org, _perm, _branch)
     and coalesce(public.permission_feature(_perm) is null
                  or public.org_feature_enabled(_org, public.permission_feature(_perm)), false)
$$;
revoke execute on function public.has_permission(uuid, text, uuid) from public, anon;
grant execute on function public.has_permission(uuid, text, uuid) to authenticated, service_role;

create or replace function public.has_permission_any(_org uuid, _perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission_any_raw(_org, _perm)
     and coalesce(public.permission_feature(_perm) is null
                  or public.org_feature_enabled(_org, public.permission_feature(_perm)), false)
$$;
revoke execute on function public.has_permission_any(uuid, text) from public, anon;
grant execute on function public.has_permission_any(uuid, text) to authenticated, service_role;

create or replace function public.role_within_authority(_org uuid, _role uuid, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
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

-- ---------------------------------------------------------------- F2/F7 guardian scope
-- Guardians follow their students' branches. An unlinked guardian is
-- organization-level data: only an organization-wide students permission
-- reaches it, never a single-branch grant.
create or replace function public.can_view_guardian(_guardian uuid) returns boolean
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists class_sections_guard_capacity on public.class_sections;
create trigger class_sections_guard_capacity
  before update of capacity on public.class_sections
  for each row execute function public.guard_section_capacity();

-- ---------------------------------------------------------------- F6 cross-table invariants
-- Direct updates keep the same invariants the enrollment guard assumes.
create or replace function public.guard_class_section() returns trigger
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists class_sections_guard_invariants on public.class_sections;
create trigger class_sections_guard_invariants
  before insert or update on public.class_sections
  for each row execute function public.guard_class_section();

create or replace function public.guard_student() returns trigger
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists students_guard_invariants on public.students;
create trigger students_guard_invariants
  before update on public.students
  for each row execute function public.guard_student();

create or replace function public.guard_staff_member() returns trigger
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists staff_members_guard_invariants on public.staff_members;
create trigger staff_members_guard_invariants
  before insert or update on public.staff_members
  for each row execute function public.guard_staff_member();

create or replace function public.guard_academic_year() returns trigger
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists academic_years_guard_terms on public.academic_years;
create constraint trigger academic_years_guard_terms
  after update of starts_on, ends_on on public.academic_years
  deferrable initially deferred
  for each row execute function public.guard_academic_year();

create or replace function public.guard_department() returns trigger
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists departments_guard_invariants on public.departments;
create trigger departments_guard_invariants
  before update of branch_id on public.departments
  for each row execute function public.guard_department();

create or replace function public.guard_position() returns trigger
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists positions_guard_invariants on public.positions;
create trigger positions_guard_invariants
  before update of department_id on public.positions
  for each row execute function public.guard_position();

create or replace function public.guard_branch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('inactive','archived') and old.status = 'active'
     and exists (select 1 from public.enrollments e
                  where e.branch_id = new.id and e.status = 'enrolled') then
    raise exception 'BRANCH_HAS_ENROLLMENTS';
  end if;
  return new;
end $$;
revoke execute on function public.guard_branch() from public, anon, authenticated;
drop trigger if exists branches_guard_invariants on public.branches;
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
language plpgsql security definer set search_path = public as $$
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
select public.repair_starter_role_widening();

-- ---------------------------------------------------------------- F8 suspended accounts
-- A suspended account must never consume the one-time platform claim or
-- activate memberships: both fail before any write, so setup stays open
-- for the operator to reactivate or re-allowlist.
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
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists registration_codes_guard on public.registration_codes;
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
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
drop trigger if exists organizations_guard_locale on public.organizations;
create trigger organizations_guard_locale
  before insert or update of timezone, locale, country_code, currency_code
  on public.organizations
  for each row execute function public.guard_organization_locale();

-- ---------------------------------------------------------------- F11 activity log
-- Metadata is sanitized by key AND by value shape: an email or phone
-- number hiding under an innocent key like "note" is redacted too.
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
    when 'string' then
      case when (_v #>> '{}') ~* '[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+'
             or (_v #>> '{}') ~ '^\+?[0-9][0-9 ()-]{6,19}$'
           then to_jsonb('[redacted]'::text) else _v end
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
drop trigger if exists audit_logs_sanitize on public.audit_logs;
create trigger audit_logs_sanitize before insert on public.audit_logs
  for each row execute function public.sanitize_metadata_guard();
drop trigger if exists activity_logs_sanitize on public.activity_logs;
create trigger activity_logs_sanitize before insert or update on public.activity_logs
  for each row execute function public.sanitize_metadata_guard();

-- Clients no longer insert activity rows directly (free-form activity +
-- metadata was an injection channel into the audit readers' view); the
-- one RPC pins the actor, the membership, the size and the sanitizer.
revoke insert on public.activity_logs from authenticated;
drop policy if exists activity_insert on public.activity_logs;
create or replace function public.log_activity(_org uuid, _activity text, _metadata jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer set search_path = public as $$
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
language sql immutable set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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
language plpgsql security definer set search_path = public as $$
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

-- F10 (continued): a downgrade must not erase the owner's preference.
-- sync marks plan-disabled rows; a later upgrade re-enables exactly
-- those, while an owner's own toggle (disabled_by_plan = false) survives.
alter table public.organization_features
  add column if not exists disabled_by_plan boolean not null default false;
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

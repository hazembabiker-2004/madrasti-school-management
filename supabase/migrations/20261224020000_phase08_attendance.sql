-- =====================================================================
-- MADRASTI · Phase 08 · Attendance
-- Daily and per-period attendance sessions for class sections, student
-- marks (present/absent/late/excused), day close + approval, and audited
-- corrections after close. Writes go through security-definer RPCs only;
-- authenticated users get SELECT under RLS, never direct table writes.
-- Tenant isolation follows phase 01/07: organization_id everywhere,
-- composite foreign keys, RBAC permission engine with branch scope, plus
-- a homeroom-teacher path (the section's homeroom staff member, linked
-- through membership person_id) for view/record on their own section.
-- =====================================================================

-- ---------------------------------------------------------------- permissions
insert into public.permissions (key, module, scope, name_ar, name_en, sort_order) values
  ('attendance.view','attendance','organization','عرض الحضور والغياب','View attendance',150),
  ('attendance.record','attendance','organization','تسجيل الحضور والغياب','Record attendance',151),
  ('attendance.approve','attendance','organization','اعتماد الحضور','Approve attendance',152),
  ('attendance.correct','attendance','organization','تصحيح الحضور بعد الإغلاق','Correct attendance after close',153)
on conflict (key) do nothing;

insert into public.platform_features (key, name_ar, name_en, is_core, is_available, sort_order)
values ('attendance','الحضور والغياب','Attendance',false,true,13)
on conflict (key) do update set is_available = true;
-- A1: the seeded plans carry the school modules (academics from phase 07,
-- attendance here), matching how earlier school modules were seeded into
-- every plan by their phase migrations. Without this the phase-06 guard
-- (FEATURE_NOT_IN_PLAN) rejects the seeds below and create_organization
-- could never enable either module on a seeded plan. Custom plans are
-- untouched: their tenants keep the plan gate exactly as before.
update public.subscription_plans
   set features = features || '["academics"]'::jsonb
 where code in ('starter', 'growth', 'enterprise')
   and not (features ? 'academics');
update public.subscription_plans
   set features = features || '["attendance"]'::jsonb
 where code in ('starter', 'growth', 'enterprise')
   and not (features ? 'attendance');
-- Existing tenants: enabled only when their current plan includes it
-- (phase-06 plan filter); others get a disabled row they can enable
-- after upgrading. The guard trigger rejects out-of-plan enables.
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, 'attendance', exists (
    select 1 from public.subscriptions sub
    join public.subscription_plans p on p.id = sub.plan_id
    where sub.organization_id = o.id
      and sub.status in ('trialing', 'active', 'past_due')
      and sub.period_end >= current_date
      and p.features ? 'attendance')
  from public.organizations o
on conflict (organization_id, feature_key) do nothing;
-- Same plan-gated backfill for academics, for tenants created before
-- phase 07 (or whose row is missing); an existing disabled row is kept.
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, 'academics', exists (
    select 1 from public.subscriptions sub
    join public.subscription_plans p on p.id = sub.plan_id
    where sub.organization_id = o.id
      and sub.status in ('trialing', 'active', 'past_due')
      and sub.period_end >= current_date
      and p.features ? 'academics')
  from public.organizations o
on conflict (organization_id, feature_key) do nothing;

-- ---------------------------------------------------------------- tables
create table public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  class_section_id uuid not null,
  academic_year_id uuid not null,
  academic_term_id uuid,
  session_date date not null,
  session_type text not null default 'daily' check (session_type in ('daily','period')),
  period_number integer check (period_number is null or period_number between 1 and 12),
  subject_id uuid,
  teacher_staff_id uuid,
  status text not null default 'open' check (status in ('open','closed','approved')),
  opened_by uuid,
  closed_by uuid,
  closed_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  reopened_by uuid,
  reopened_at timestamptz,
  reopen_reason text check (reopen_reason is null or char_length(btrim(reopen_reason)) between 3 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((session_type = 'daily') = (period_number is null)),
  check (status <> 'closed' or closed_at is not null),
  check (status <> 'approved' or (closed_at is not null and approved_at is not null)),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, class_section_id) references public.class_sections(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, academic_term_id) references public.academic_terms(organization_id, id),
  foreign key (organization_id, subject_id) references public.subjects(organization_id, id),
  foreign key (organization_id, teacher_staff_id) references public.staff_members(organization_id, id),
  foreign key (organization_id, opened_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, closed_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, approved_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, reopened_by) references public.organization_memberships(organization_id, id)
);
-- One session per section/day/type/period.
create unique index attendance_sessions_one_idx
  on public.attendance_sessions
    (organization_id, class_section_id, session_date, session_type, coalesce(period_number, 0));
create index attendance_sessions_org_date_idx
  on public.attendance_sessions (organization_id, session_date desc, branch_id, status);
create index attendance_sessions_section_date_idx
  on public.attendance_sessions (organization_id, class_section_id, session_date desc);

create table public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  session_id uuid not null,
  student_id uuid not null,
  enrollment_id uuid,
  -- null = on the roster but not marked yet.
  status text check (status is null or status in ('present','absent','late','excused')),
  minutes_late integer check (minutes_late is null or minutes_late between 1 and 600),
  note text check (note is null or char_length(note) <= 500),
  marked_by uuid,
  marked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status = 'late' or minutes_late is null),
  unique (organization_id, session_id, student_id),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, session_id) references public.attendance_sessions(organization_id, id) on delete cascade,
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, enrollment_id) references public.enrollments(organization_id, id),
  foreign key (organization_id, marked_by) references public.organization_memberships(organization_id, id)
);
create index attendance_records_session_idx
  on public.attendance_records (organization_id, session_id, status);
create index attendance_records_student_idx
  on public.attendance_records (organization_id, student_id, created_at desc);

-- Immutable correction trail for marks changed after a session closes.
create table public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  session_id uuid not null,
  record_id uuid not null,
  student_id uuid not null,
  old_status text check (old_status is null or old_status in ('present','absent','late','excused')),
  new_status text not null check (new_status in ('present','absent','late','excused')),
  old_minutes_late integer,
  new_minutes_late integer check (new_minutes_late is null or new_minutes_late between 1 and 600),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  corrected_by uuid,
  created_at timestamptz not null default now(),
  check (new_status = 'late' or new_minutes_late is null),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, session_id) references public.attendance_sessions(organization_id, id),
  foreign key (organization_id, record_id) references public.attendance_records(organization_id, id),
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, corrected_by) references public.organization_memberships(organization_id, id)
);
create index attendance_corrections_session_idx
  on public.attendance_corrections (organization_id, session_id, created_at desc);

-- ---------------------------------------------------------------- access helpers
-- The caller is the homeroom teacher of this section: their active
-- membership person is the section's homeroom staff member.
create or replace function public.is_homeroom_teacher(_org uuid, _section uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
      from public.class_sections cs
      join public.staff_members sm
        on sm.id = cs.homeroom_staff_id and sm.organization_id = cs.organization_id
      join public.organization_memberships m
        on m.organization_id = cs.organization_id and m.person_id = sm.person_id
     where cs.id = _section and cs.organization_id = _org
       and cs.status = 'active'
       and sm.status = 'active'
       -- A3: a homeroom teacher pinned to another branch gets no path
       -- into this section (mirrors the teacher check in open below).
       and (sm.branch_id is null or sm.branch_id = cs.branch_id)
       and m.id = public.current_membership(_org))
$$;

-- A6: the attendance module must be enabled for the tenant; disabling it
-- in organization settings stops reads (RLS via can_attendance) and every
-- RPC below. Expired-subscription handling stays the global F5 rule.
create or replace function public.attendance_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'attendance' and f.enabled)
$$;

-- Another active member could perform _perm in _branch (role scope or
-- grant override, minus denies). Separation of duties (A5) applies only
-- when such a holder exists, so a sole-manager school never deadlocks
-- (same pattern as grades_other_holder in phase 09).
create or replace function public.attendance_other_holder(
  _org uuid, _branch uuid, _perm text, _exclude uuid
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.organization_memberships m
     where m.organization_id = _org and m.status = 'active'
       and m.id is distinct from _exclude
       and not exists (select 1 from public.user_permission_overrides o
                        where o.membership_id = m.id
                          and o.permission_key = _perm and o.effect = 'deny'
                          and (o.expires_at is null or o.expires_at > now())
                          and (o.branch_id is null or o.branch_id = _branch))
       and (exists (select 1 from public.user_permission_overrides o
                     where o.membership_id = m.id
                       and o.permission_key = _perm and o.effect = 'grant'
                       and (o.expires_at is null or o.expires_at > now())
                       and (o.branch_id is null or o.branch_id = _branch))
         or exists (select 1 from public.user_roles ur
                     join public.role_permissions rp on rp.role_id = ur.role_id
                    where ur.membership_id = m.id
                      and rp.permission_key = _perm
                      and (ur.scope_type = 'organization'
                        or (ur.scope_type = 'branch' and ur.branch_id = _branch)
                        or (ur.scope_type = 'department' and exists (
                              select 1 from public.departments d
                               where d.id = ur.department_id
                                 and d.branch_id = _branch))))))
$$;

-- Add newly enrolled students to an open session roster (A4: late
-- enrolments join the sheet instead of being silently skipped).
-- Internal only: no execute grant; called by the definer RPCs below.
create or replace function public.refresh_attendance_roster(_session uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.attendance_records (organization_id, session_id, student_id, enrollment_id)
  select s.organization_id, s.id, e.student_id, e.id
    from public.attendance_sessions s
    join public.enrollments e
      on e.organization_id = s.organization_id
     and e.class_section_id = s.class_section_id
     and e.academic_year_id = s.academic_year_id and e.status = 'enrolled'
   where s.id = _session and s.status = 'open'
  on conflict (organization_id, session_id, student_id) do nothing
$$;
revoke execute on function public.refresh_attendance_roster(uuid) from public, anon, authenticated;

-- Branch-scoped RBAC permission, or (view/record only) the homeroom
-- teacher of the section holding the permission at any scope. The
-- feature gate (A6) applies to both paths, so reads stop too.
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

-- ---------------------------------------------------------------- RPCs
-- Open (or fetch) a session and snapshot the section roster of enrolled
-- students as unmarked records. Idempotent for the same section/day/period.
create or replace function public.open_attendance_session(
  _org uuid, _section uuid, _date date,
  _type text default 'daily', _period integer default null,
  _subject uuid default null, _teacher uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _sec public.class_sections;
  _year public.academic_years;
  _term uuid;
  _session uuid;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into _sec from public.class_sections
   where id = _section and organization_id = _org;
  if not found then raise exception 'SECTION_NOT_FOUND'; end if;
  if not public.can_attendance(_org, _sec.branch_id, _section, 'attendance.record') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _sec.status <> 'active' then raise exception 'SECTION_INACTIVE'; end if;
  if _type not in ('daily','period')
     or (_type = 'daily') <> (_period is null)
     or (_period is not null and (_period < 1 or _period > 12))
     or (_type = 'period' and (_subject is null or _teacher is null)) then
    raise exception 'INVALID_SESSION';
  end if;
  if _date is null or _date > current_date + 1 then raise exception 'INVALID_SESSION_DATE'; end if;
  -- A8: backfill beyond 31 days needs the approve permission.
  if _date < current_date - 31
     and not public.has_permission(_org, 'attendance.approve', _sec.branch_id) then
    raise exception 'INVALID_SESSION_DATE';
  end if;
  if not exists (select 1 from public.branches b
                  where b.id = _sec.branch_id and b.organization_id = _org
                    and b.status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  select * into _year from public.academic_years
   where id = _sec.academic_year_id and organization_id = _org;
  if _year.status <> 'active' then raise exception 'ACADEMIC_YEAR_INACTIVE'; end if;
  if _date < _year.starts_on or _date > _year.ends_on then
    raise exception 'SESSION_OUTSIDE_YEAR';
  end if;
  select id into _term from public.academic_terms
   where organization_id = _org and academic_year_id = _year.id
     and _date between starts_on and ends_on
   order by sort_order limit 1;
  if _subject is not null and not exists (
    select 1 from public.subjects s
     where s.id = _subject and s.organization_id = _org and s.status = 'active'
       and (s.grade_level_id is null or s.grade_level_id = _sec.grade_level_id)) then
    raise exception 'SUBJECT_NOT_FOUND';
  end if;
  if _teacher is not null and not exists (
    select 1 from public.staff_members sm
     where sm.id = _teacher and sm.organization_id = _org and sm.status = 'active'
       and (sm.branch_id is null or sm.branch_id = _sec.branch_id)) then
    raise exception 'TEACHER_NOT_FOUND';
  end if;

  -- A2: lock the existing row so a concurrent close/approve cannot race
  -- the roster refresh below.
  select id into _session from public.attendance_sessions
   where organization_id = _org and class_section_id = _section
     and session_date = _date and session_type = _type
     and coalesce(period_number, 0) = coalesce(_period, 0)
   for update;
  if _session is not null then
    -- A9: refreshing an open sheet updates subject/teacher when provided.
    update public.attendance_sessions
       set subject_id = coalesce(_subject, subject_id),
           teacher_staff_id = coalesce(_teacher, teacher_staff_id)
     where id = _session and status = 'open';
    -- A4: fetching an open session refreshes the roster snapshot with
    -- students enrolled since it was opened.
    perform public.refresh_attendance_roster(_session);
    return _session;
  end if;

  -- A2: two concurrent opens: the loser gets the winner's session
  -- (idempotent) instead of a unique-violation error.
  insert into public.attendance_sessions
    (organization_id, branch_id, class_section_id, academic_year_id, academic_term_id,
     session_date, session_type, period_number, subject_id, teacher_staff_id, opened_by)
  values (_org, _sec.branch_id, _section, _year.id, _term,
          _date, _type, _period, _subject, _teacher, _membership)
  on conflict (organization_id, class_section_id, session_date, session_type,
               coalesce(period_number, 0)) do nothing
  returning id into _session;
  if _session is null then
    select id into _session from public.attendance_sessions
     where organization_id = _org and class_section_id = _section
       and session_date = _date and session_type = _type
       and coalesce(period_number, 0) = coalesce(_period, 0)
     for update;
  end if;

  perform public.refresh_attendance_roster(_session);
  return _session;
end $$;

-- Bulk-save marks for an open session. _marks: jsonb array of
-- {student_id, status|null, minutes_late|null, note|null}. Every student
-- must be enrolled in the session's section/year; late needs minutes.
create or replace function public.save_attendance(_session uuid, _marks jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _s public.attendance_sessions;
  _membership uuid;
  _mark jsonb;
  _student uuid;
  _status text;
  _minutes integer;
  _enrollment uuid;
  _count integer := 0;
  _seen uuid[] := '{}';
begin
  -- A2: serialize against close/approve/reopen/correct on this session.
  select * into _s from public.attendance_sessions where id = _session for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  _membership := public.current_membership(_s.organization_id);
  if _membership is null
     or not public.can_attendance(_s.organization_id, _s.branch_id, _s.class_section_id, 'attendance.record') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _s.status <> 'open' then raise exception 'SESSION_NOT_OPEN'; end if;
  if _marks is null or jsonb_typeof(_marks) <> 'array' or jsonb_array_length(_marks) > 500 then
    raise exception 'INVALID_MARKS';
  end if;

  for _mark in select value from jsonb_array_elements(_marks) loop
    begin
      _student := (_mark ->> 'student_id')::uuid;
      -- A9: a malformed minutes_late is INVALID_MARKS, not a raw cast error.
      _minutes := nullif(_mark ->> 'minutes_late', '')::integer;
    exception when others then
      raise exception 'INVALID_MARKS';
    end;
    -- A9: the same student twice in one payload is rejected, not
    -- last-wins with an inflated count.
    if _student = any (_seen) then raise exception 'INVALID_MARKS'; end if;
    _seen := _seen || _student;
    _status := nullif(_mark ->> 'status', '');
    if _status is not null and _status not in ('present','absent','late','excused') then
      raise exception 'INVALID_MARKS';
    end if;
    if _status = 'late' and (_minutes is null or _minutes < 1 or _minutes > 600) then
      raise exception 'MINUTES_LATE_REQUIRED';
    end if;
    if _status <> 'late' then _minutes := null; end if;
    if char_length(coalesce(_mark ->> 'note', '')) > 500 then raise exception 'INVALID_MARKS'; end if;

    select e.id into _enrollment from public.enrollments e
     where e.organization_id = _s.organization_id and e.student_id = _student
       and e.class_section_id = _s.class_section_id
       and e.academic_year_id = _s.academic_year_id and e.status = 'enrolled';
    -- A4: a student on the session's roster snapshot stays markable even
    -- if they withdrew/transferred after opening (keeping the original
    -- enrollment_id), so the sheet can always be completed and closed;
    -- strangers are still rejected.
    if _enrollment is null then
      select r.enrollment_id into _enrollment from public.attendance_records r
       where r.session_id = _session and r.student_id = _student;
      if not found then raise exception 'STUDENT_NOT_IN_SECTION'; end if;
    end if;

    insert into public.attendance_records
      (organization_id, session_id, student_id, enrollment_id, status, minutes_late, note,
       marked_by, marked_at)
    values (_s.organization_id, _session, _student, _enrollment, _status, _minutes,
            nullif(btrim(coalesce(_mark ->> 'note', '')), ''), _membership,
            case when _status is null then null else now() end)
    on conflict (organization_id, session_id, student_id) do update
      set status = excluded.status, minutes_late = excluded.minutes_late,
          note = excluded.note, enrollment_id = excluded.enrollment_id,
          marked_by = excluded.marked_by, marked_at = excluded.marked_at;
    _count := _count + 1;
  end loop;
  return _count;
end $$;

-- Close the day: every roster student must be marked first.
create or replace function public.close_attendance_session(_session uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _s public.attendance_sessions; _membership uuid; _total integer; _unmarked integer;
begin
  select * into _s from public.attendance_sessions where id = _session for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  _membership := public.current_membership(_s.organization_id);
  if _membership is null
     or not public.can_attendance(_s.organization_id, _s.branch_id, _s.class_section_id, 'attendance.record') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _s.status <> 'open' then raise exception 'SESSION_NOT_OPEN'; end if;
  -- A4: a student enrolled after opening joins before the completeness
  -- count, so the sheet cannot close over an unmarked late enrollee.
  perform public.refresh_attendance_roster(_session);
  select count(*), count(*) filter (where status is null) into _total, _unmarked
    from public.attendance_records where session_id = _session;
  if _total = 0 then raise exception 'ATTENDANCE_EMPTY'; end if;
  if _unmarked > 0 then raise exception 'ATTENDANCE_INCOMPLETE'; end if;
  update public.attendance_sessions
     set status = 'closed', closed_by = _membership, closed_at = now()
   where id = _session and status = 'open';
  if not found then raise exception 'SESSION_NOT_OPEN'; end if;
end $$;

-- Approve a closed session (branch-scoped attendance.approve; the homeroom
-- path never approves its own sheet).
create or replace function public.approve_attendance_session(_session uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _s public.attendance_sessions; _membership uuid;
begin
  select * into _s from public.attendance_sessions where id = _session for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  _membership := public.current_membership(_s.organization_id);
  if _membership is null or not public.attendance_feature_enabled(_s.organization_id)
     or not public.has_permission(_s.organization_id, 'attendance.approve', _s.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _s.status <> 'closed' then raise exception 'SESSION_NOT_CLOSED'; end if;
  -- A5 separation of duties: approver differs from who closed, unless
  -- no other active member could approve (sole-manager exception).
  if _s.closed_by = _membership
     and public.attendance_other_holder(_s.organization_id, _s.branch_id,
                                        'attendance.approve', _membership) then
    raise exception 'APPROVER_MUST_DIFFER';
  end if;
  update public.attendance_sessions
     set status = 'approved', approved_by = _membership, approved_at = now()
   where id = _session and status = 'closed';
  if not found then raise exception 'SESSION_NOT_CLOSED'; end if;
end $$;

-- Reopen a closed (not yet approved) session for fixing marks.
create or replace function public.reopen_attendance_session(_session uuid, _reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _s public.attendance_sessions; _membership uuid;
begin
  select * into _s from public.attendance_sessions where id = _session for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  _membership := public.current_membership(_s.organization_id);
  if _membership is null or not public.attendance_feature_enabled(_s.organization_id)
     or not (public.has_permission(_s.organization_id, 'attendance.approve', _s.branch_id)
             or public.has_permission(_s.organization_id, 'attendance.correct', _s.branch_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _s.status = 'approved' then raise exception 'SESSION_APPROVED'; end if;
  if _s.status <> 'closed' then raise exception 'SESSION_NOT_CLOSED'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 3
     or char_length(btrim(_reason)) > 500 then
    raise exception 'REOPEN_REASON_REQUIRED';
  end if;
  update public.attendance_sessions
     set status = 'open', closed_by = null, closed_at = null,
         reopened_by = _membership, reopened_at = now(), reopen_reason = btrim(_reason)
   where id = _session and status = 'closed';
  if not found then raise exception 'SESSION_NOT_CLOSED'; end if;
end $$;

-- Correct one mark after close/approval, with a mandatory reason kept in
-- the immutable corrections trail (plus the generic audit trigger).
create or replace function public.correct_attendance_record(
  _record uuid, _status text, _reason text,
  _minutes integer default null, _note text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _r public.attendance_records;
  _s public.attendance_sessions;
  _membership uuid;
  _correction uuid;
  _session_id uuid;
begin
  select session_id into _session_id from public.attendance_records where id = _record;
  if not found then raise exception 'RECORD_NOT_FOUND'; end if;
  -- A2: lock the session before the record (same order as save/close),
  -- so a correction cannot race a reopen back to 'open'.
  select * into _s from public.attendance_sessions where id = _session_id for update;
  select * into _r from public.attendance_records where id = _record for update;
  _membership := public.current_membership(_s.organization_id);
  if _membership is null or not public.attendance_feature_enabled(_s.organization_id)
     or not public.has_permission(_s.organization_id, 'attendance.correct', _s.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _s.status = 'open' then raise exception 'SESSION_STILL_OPEN'; end if;
  if _status not in ('present','absent','late','excused') then raise exception 'INVALID_MARKS'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 3
     or char_length(btrim(_reason)) > 500 then
    raise exception 'CORRECTION_REASON_REQUIRED';
  end if;
  if char_length(coalesce(_note, '')) > 500 then raise exception 'INVALID_MARKS'; end if;
  -- A5 separation of duties: corrector differs from who approved,
  -- unless no other active member could correct (sole-manager exception).
  if _s.approved_by is not null and _s.approved_by = _membership
     and public.attendance_other_holder(_s.organization_id, _s.branch_id,
                                        'attendance.correct', _membership) then
    raise exception 'CORRECTOR_MUST_DIFFER';
  end if;
  if _status = 'late' and (_minutes is null or _minutes < 1 or _minutes > 600) then
    raise exception 'MINUTES_LATE_REQUIRED';
  end if;
  if _status <> 'late' then _minutes := null; end if;

  insert into public.attendance_corrections
    (organization_id, session_id, record_id, student_id, old_status, new_status,
     old_minutes_late, new_minutes_late, reason, corrected_by)
  values (_s.organization_id, _s.id, _r.id, _r.student_id, _r.status, _status,
          _r.minutes_late, _minutes, btrim(_reason), _membership)
  returning id into _correction;

  update public.attendance_records
     set status = _status, minutes_late = _minutes,
         note = case when _note is null then note else nullif(btrim(_note), '') end,
         marked_by = _membership, marked_at = now()
   where id = _record;
  return _correction;
end $$;

-- Delete an open session whose roster is empty, freeing the slot (A9).
create or replace function public.delete_attendance_session(_session uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _s public.attendance_sessions;
begin
  select * into _s from public.attendance_sessions where id = _session for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  if public.current_membership(_s.organization_id) is null
     or not public.can_attendance(_s.organization_id, _s.branch_id, _s.class_section_id, 'attendance.record') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _s.status <> 'open' then raise exception 'SESSION_NOT_OPEN'; end if;
  if exists (select 1 from public.attendance_records where session_id = _session) then
    raise exception 'ATTENDANCE_NOT_EMPTY';
  end if;
  delete from public.attendance_sessions where id = _session and status = 'open';
end $$;

-- Per-student summary over a date range. Only sessions the caller may view
-- are counted, so branch/homeroom scope holds inside the aggregate too.
create or replace function public.attendance_summary(
  _org uuid, _from date, _to date,
  _branch uuid default null, _section uuid default null
) returns table (
  student_id uuid, present_count bigint, absent_count bigint,
  late_count bigint, excused_count bigint, marked_count bigint,
  attendance_rate numeric
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public.current_membership(_org) is null
     or not public.attendance_feature_enabled(_org)
     or not public.has_permission_any(_org, 'attendance.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _from is null or _to is null or _to < _from or _to - _from > 366 then
    raise exception 'INVALID_PERIOD';
  end if;
  return query
    select r.student_id,
           count(*) filter (where r.status = 'present'),
           count(*) filter (where r.status = 'absent'),
           count(*) filter (where r.status = 'late'),
           count(*) filter (where r.status = 'excused'),
           count(*) filter (where r.status is not null),
           case when count(*) filter (where r.status is not null) = 0 then null
                else round(100.0 * count(*) filter (where r.status in ('present','late'))
                           / count(*) filter (where r.status is not null), 1) end
      from public.attendance_records r
      join public.attendance_sessions s on s.id = r.session_id
     where s.organization_id = _org
       and s.session_date between _from and _to
       and (_branch is null or s.branch_id = _branch)
       and (_section is null or s.class_section_id = _section)
       and s.status in ('closed', 'approved')
       and public.can_attendance(_org, s.branch_id, s.class_section_id, 'attendance.view')
     group by r.student_id;
end $$;

revoke execute on function public.is_homeroom_teacher(uuid, uuid) from public, anon;
grant execute on function public.is_homeroom_teacher(uuid, uuid) to authenticated, service_role;
revoke execute on function public.can_attendance(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_attendance(uuid, uuid, uuid, text) to authenticated, service_role;
revoke execute on function public.attendance_feature_enabled(uuid) from public, anon;
grant execute on function public.attendance_feature_enabled(uuid) to authenticated, service_role;
revoke execute on function public.attendance_other_holder(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.open_attendance_session(uuid, uuid, date, text, integer, uuid, uuid) from public, anon;
grant execute on function public.open_attendance_session(uuid, uuid, date, text, integer, uuid, uuid) to authenticated, service_role;
revoke execute on function public.save_attendance(uuid, jsonb) from public, anon;
grant execute on function public.save_attendance(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.close_attendance_session(uuid) from public, anon;
grant execute on function public.close_attendance_session(uuid) to authenticated, service_role;
revoke execute on function public.approve_attendance_session(uuid) from public, anon;
grant execute on function public.approve_attendance_session(uuid) to authenticated, service_role;
revoke execute on function public.reopen_attendance_session(uuid, text) from public, anon;
grant execute on function public.reopen_attendance_session(uuid, text) to authenticated, service_role;
revoke execute on function public.delete_attendance_session(uuid) from public, anon;
grant execute on function public.delete_attendance_session(uuid) to authenticated, service_role;
revoke execute on function public.correct_attendance_record(uuid, text, text, integer, text) from public, anon;
grant execute on function public.correct_attendance_record(uuid, text, text, integer, text) to authenticated, service_role;
revoke execute on function public.attendance_summary(uuid, date, date, uuid, uuid) from public, anon;
grant execute on function public.attendance_summary(uuid, date, date, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- triggers + RLS
do $$
declare t text;
begin
  foreach t in array array['attendance_sessions','attendance_records','attendance_corrections']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $$;
create trigger attendance_sessions_set_updated_at before update on public.attendance_sessions
  for each row execute function public.set_updated_at();
create trigger attendance_records_set_updated_at before update on public.attendance_records
  for each row execute function public.set_updated_at();

-- Read-only for authenticated; every write is an RPC above. Strip any
-- default privileges first so anon/public get nothing (phase-07 pattern).
revoke all on public.attendance_sessions, public.attendance_records,
  public.attendance_corrections from public, anon, authenticated;
grant select on public.attendance_sessions, public.attendance_records,
  public.attendance_corrections to authenticated;

create policy attendance_sessions_read on public.attendance_sessions for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.can_attendance(organization_id, branch_id, class_section_id, 'attendance.view'))
      or public.has_support_access(organization_id));
create policy attendance_records_read on public.attendance_records for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and exists (select 1 from public.attendance_sessions s
                       where s.id = session_id and s.organization_id = organization_id
                         and public.can_attendance(organization_id, s.branch_id,
                                                   s.class_section_id, 'attendance.view')))
      or public.has_support_access(organization_id));
-- A7: correction reasons may carry medical/family detail: approve/correct
-- holders only, not every attendance.view holder; feature gate applies.
create policy attendance_corrections_read on public.attendance_corrections for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.attendance_feature_enabled(organization_id)
          and exists (select 1 from public.attendance_sessions s
                       where s.id = session_id and s.organization_id = organization_id
                         and (public.has_permission(organization_id, 'attendance.approve', s.branch_id)
                              or public.has_permission(organization_id, 'attendance.correct', s.branch_id))))
      or public.has_support_access(organization_id));

-- ---------------------------------------------------------------- starter roles
insert into public.role_permissions (role_id, permission_key, organization_id)
select r.id, p.key, r.organization_id
  from public.roles r
  join public.permissions p on p.scope = 'organization' and p.module = 'attendance'
 where r.scope = 'organization' and r.organization_id is not null and (
   r.key in ('owner','admin','academic_admin','branch_manager')
   or (r.key = 'registrar' and p.key in ('attendance.view','attendance.record'))
   or (r.key = 'teacher' and p.key in ('attendance.view','attendance.record'))
   or (r.key = 'viewer' and p.key = 'attendance.view'))
on conflict (role_id, permission_key) do nothing;

-- New tenants: same starter set as phase 07 plus attendance permissions.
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
  -- Phase-06 guard: only core or in-plan features start enabled
  -- (attendance included only when the plan carries it).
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
           'attendance.view','attendance.record','attendance.approve','attendance.correct'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view')));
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

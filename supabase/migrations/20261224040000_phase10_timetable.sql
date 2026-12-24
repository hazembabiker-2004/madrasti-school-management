-- =====================================================================
-- MADRASTI · Phase 10 · Weekly timetable
-- Rooms and weekly entries (section + subject + teacher + room per
-- day/period inside a term). Conflicts are impossible in the database
-- itself: partial unique indexes forbid two active entries sharing a
-- section slot, a teacher slot, or a room slot in the same term, and
-- the RPCs pre-check to raise precise Arabic-mappable error codes.
-- Writes go through security-definer RPCs only; authenticated users
-- get SELECT under RLS. Tenant isolation follows phase 01/07-09:
-- organization_id everywhere, composite foreign keys, RBAC with
-- branch scope, plus a teacher path (the entry's teacher staff member,
-- linked through membership person_id) for viewing their own lessons.
-- Re-founded on int9 (phase-09 pattern): the timetable feature must be
-- enabled for the tenant (reads and writes stop when it is off), the
-- seeded plans carry the feature and existing tenants are seeded
-- conditionally on their current plan, create_organization stays
-- package-gated, default table privileges are revoked before the
-- read-only grant, an explicit branch deny stops the teacher path,
-- slot writes serialize on an advisory lock so conflict codes stay
-- precise under races, and actor columns reference memberships.
-- QA/T8-T10 closure: a deactivated subject/teacher/room/section that an
-- entry already references stays savable unchanged (only new references
-- must be active); the free-text note is not readable by plain
-- timetable.view (column grant excludes it, timetable_entry_note serves
-- branch managers and the entry's teacher); existence oracles are
-- closed by answering FORBIDDEN for missing/foreign/archived rows on
-- write RPCs; cross-table invariants are trigger-enforced for every
-- writer, and clock times come as a pair or not at all.
-- Day of week: 0 = Sunday .. 6 = Saturday (Sudan school week starts
-- Sunday); period 1..12.
-- =====================================================================

-- ---------------------------------------------------------------- permissions
insert into public.permissions (key, module, scope, name_ar, name_en, sort_order) values
  ('timetable.view','timetable','organization','عرض الجدول الدراسي','View timetable',170),
  ('timetable.manage','timetable','organization','إدارة الجدول الدراسي','Manage timetable',171)
on conflict (key) do nothing;

insert into public.platform_features (key, name_ar, name_en, is_core, is_available, sort_order)
values ('timetable','الجدول الدراسي','Timetable',false,true,15)
on conflict (key) do update set is_available = true;
-- Package gate (phase-08/09 pattern): the seeded plans carry the school
-- modules, timetable included, so the phase-06 guard
-- (FEATURE_NOT_IN_PLAN) accepts the seed below and create_organization
-- can enable timetable on a seeded plan. Custom plans are untouched.
update public.subscription_plans
   set features = features || '["timetable"]'::jsonb
 where code in ('starter', 'growth', 'enterprise')
   and not (features ? 'timetable');
-- Existing tenants: enabled only when their current plan includes it;
-- others get a disabled row they can enable after upgrading.
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, 'timetable', exists (
    select 1 from public.subscriptions sub
    join public.subscription_plans p on p.id = sub.plan_id
    where sub.organization_id = o.id
      and sub.status in ('trialing', 'active', 'past_due')
      and sub.period_end >= current_date
      and p.features ? 'timetable')
  from public.organizations o
on conflict (organization_id, feature_key) do nothing;

-- ---------------------------------------------------------------- tables
create table public.timetable_rooms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  capacity integer check (capacity is null or capacity between 1 and 2000),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, branch_id, code),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, created_by)
    references public.organization_memberships(organization_id, id)
);
create index timetable_rooms_org_branch_idx
  on public.timetable_rooms (organization_id, branch_id, status);

create table public.timetable_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  class_section_id uuid not null,
  subject_id uuid not null,
  teacher_staff_id uuid,
  room_id uuid,
  academic_year_id uuid not null,
  academic_term_id uuid not null,
  day_of_week integer not null check (day_of_week between 0 and 6),
  period integer not null check (period between 1 and 12),
  starts_at time,
  ends_at time,
  note text check (note is null or char_length(note) <= 300),
  status text not null default 'active' check (status in ('active','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((starts_at is null) = (ends_at is null) and (starts_at is null or ends_at > starts_at)),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, class_section_id) references public.class_sections(organization_id, id),
  foreign key (organization_id, subject_id) references public.subjects(organization_id, id),
  foreign key (organization_id, teacher_staff_id) references public.staff_members(organization_id, id),
  foreign key (organization_id, room_id) references public.timetable_rooms(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, academic_term_id) references public.academic_terms(organization_id, id),
  foreign key (organization_id, created_by)
    references public.organization_memberships(organization_id, id)
);
-- The three conflict rules, enforced for every write path.
create unique index timetable_section_slot_idx
  on public.timetable_entries (organization_id, class_section_id, academic_term_id, day_of_week, period)
  where status = 'active';
create unique index timetable_teacher_slot_idx
  on public.timetable_entries (organization_id, teacher_staff_id, academic_term_id, day_of_week, period)
  where status = 'active' and teacher_staff_id is not null;
create unique index timetable_room_slot_idx
  on public.timetable_entries (organization_id, room_id, academic_term_id, day_of_week, period)
  where status = 'active' and room_id is not null;
create index timetable_entries_term_branch_idx
  on public.timetable_entries (organization_id, academic_term_id, branch_id, day_of_week, period);

-- ---------------------------------------------------------------- access helpers
-- The timetable module must be enabled for the tenant; disabling it in
-- organization settings stops reads and every RPC below (phase-09 G6).
create or replace function public.timetable_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'timetable' and f.enabled)
$$;

-- The caller is the teacher of this entry.
create or replace function public.is_timetable_teacher(_org uuid, _entry uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
      from public.timetable_entries e
      join public.staff_members sm
        on sm.id = e.teacher_staff_id and sm.organization_id = e.organization_id
      join public.organization_memberships m
        on m.organization_id = e.organization_id and m.person_id = sm.person_id
      join public.class_sections cs
        on cs.id = e.class_section_id and cs.organization_id = e.organization_id
     where e.id = _entry and e.organization_id = _org
       and e.status = 'active'
       and cs.status = 'active'
       and sm.status = 'active'
       -- A teacher pinned to another branch gets no path into this entry.
       and (sm.branch_id is null or sm.branch_id = e.branch_id)
       and m.id = public.current_membership(_org))
$$;

-- Branch-scoped RBAC permission, or (view only) the entry's teacher
-- holding timetable.view at any scope.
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

-- ---------------------------------------------------------------- RPCs
-- Create or update a room in a branch the caller manages.
create or replace function public.save_timetable_room(
  _org uuid, _id uuid, _branch uuid, _name text, _code text, _capacity integer
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _room uuid; _existing public.timetable_rooms%rowtype;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.timetable_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if not public.has_permission(_org, 'timetable.manage', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _id is not null then
    -- Lock the row and require manage on its current branch too, so a
    -- manager of one branch cannot hijack another branch's room.
    select * into _existing from public.timetable_rooms
     where id = _id and organization_id = _org for update;
    -- Missing, archived and foreign-branch rooms answer identically.
    if _existing.id is null or _existing.status = 'archived'
       or not public.has_permission(_org, 'timetable.manage', _existing.branch_id) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if _existing.branch_id <> _branch and exists (
        select 1 from public.timetable_entries e
         where e.organization_id = _org and e.room_id = _id
           and e.status = 'active') then
      raise exception 'ROOM_IN_USE';
    end if;
  end if;
  if char_length(btrim(coalesce(_name, ''))) not between 1 and 80
     or coalesce(_code, '') !~ '^[A-Za-z0-9_-]{1,20}$'
     or (_capacity is not null and _capacity not between 1 and 2000) then
    raise exception 'INVALID_ROOM';
  end if;
  if not exists (select 1 from public.branches
                  where id = _branch and organization_id = _org and status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _id is null then
    insert into public.timetable_rooms (organization_id, branch_id, name, code, capacity, created_by)
    values (_org, _branch, btrim(_name), upper(btrim(_code)), _capacity, _membership)
    returning id into _room;
  else
    update public.timetable_rooms
       set branch_id = _branch, name = btrim(_name), code = upper(btrim(_code)),
           capacity = _capacity
     where id = _id and organization_id = _org and status <> 'archived'
    returning id into _room;
    if _room is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  end if;
  return _room;
exception when unique_violation then
  raise exception 'ROOM_CODE_TAKEN';
when deadlock_detected then
  raise exception 'TIMETABLE_CONFLICT';
end $$;

create or replace function public.set_timetable_room_status(_room uuid, _status text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.timetable_rooms%rowtype;
begin
  select * into _r from public.timetable_rooms where id = _room for update;
  if _r.id is null
     or not public.has_permission(_r.organization_id, 'timetable.manage', _r.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.timetable_feature_enabled(_r.organization_id) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _status is null or _status not in ('active','inactive','archived') then
    raise exception 'INVALID_STATUS';
  end if;
  -- A room with live lessons cannot be deactivated/archived under them.
  if _status <> 'active' and exists (
      select 1 from public.timetable_entries e
       where e.organization_id = _r.organization_id and e.room_id = _room
         and e.status = 'active') then
    raise exception 'ROOM_IN_USE';
  end if;
  update public.timetable_rooms set status = _status where id = _room;
end $$;

-- Assign (or reassign) one weekly slot. Pre-checks raise precise
-- conflict codes; the unique indexes remain the final guard.
create or replace function public.save_timetable_entry(
  _org uuid, _id uuid, _section uuid, _subject uuid, _teacher uuid, _room uuid,
  _term uuid, _day integer, _period integer,
  _starts time default null, _ends time default null, _note text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _sec public.class_sections%rowtype;
  _existing public.timetable_entries%rowtype;
  _term_row public.academic_terms%rowtype;
  _entry uuid;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.timetable_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  select * into _sec from public.class_sections
   where id = _section and organization_id = _org;
  -- Missing and foreign-branch sections answer identically (no oracle).
  if _sec.id is null
     or not public.has_permission(_org, 'timetable.manage', _sec.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _id is not null then
    -- Lock the row and require manage on its current branch too;
    -- missing, archived and foreign-branch entries answer identically.
    select * into _existing from public.timetable_entries
     where id = _id and organization_id = _org for update;
    if _existing.id is null or _existing.status <> 'active'
       or not public.has_permission(_org, 'timetable.manage', _existing.branch_id) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  -- A section deactivated after assignment stays savable unchanged.
  if _sec.status <> 'active'
     and not (_existing.id is not null and _existing.class_section_id = _section) then
    raise exception 'SECTION_INACTIVE';
  end if;
  -- Lifecycle (phase-09 G8 pattern): no entries in an inactive branch,
  -- a non-active academic year, or a closed/archived term.
  if not exists (select 1 from public.branches b
                  where b.id = _sec.branch_id and b.organization_id = _org
                    and b.status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if not exists (select 1 from public.academic_years y
                  where y.id = _sec.academic_year_id
                    and y.organization_id = _org and y.status = 'active') then
    raise exception 'ACADEMIC_YEAR_INACTIVE';
  end if;
  if _day is null or _day not between 0 and 6 or _period is null or _period not between 1 and 12
     or ((_starts is null) <> (_ends is null))
     or (_starts is not null and _ends is not null and _ends <= _starts)
     or char_length(coalesce(_note, '')) > 300 then
    raise exception 'INVALID_SLOT';
  end if;
  select * into _term_row from public.academic_terms
   where id = _term and organization_id = _org;
  if _term_row.id is null then raise exception 'TERM_NOT_FOUND'; end if;
  if _term_row.academic_year_id <> _sec.academic_year_id then
    raise exception 'TERM_YEAR_MISMATCH';
  end if;
  if _term_row.status in ('closed', 'archived') then
    raise exception 'TERM_CLOSED';
  end if;
  -- Serialize slot writes for this term/day/period so the conflict
  -- pre-checks below stay precise under concurrent assigns; the
  -- partial unique indexes remain the final guard for every path.
  perform pg_advisory_xact_lock(
    hashtext('timetable:' || _org::text || ':' || _term::text
             || ':' || _day::text || ':' || _period::text));
  -- References deactivated after assignment stay savable while they are
  -- unchanged; assigning a deactivated reference anew still fails.
  if not exists (select 1 from public.subjects
                  where id = _subject and organization_id = _org
                    and (status = 'active'
                         or (_existing.id is not null and _existing.subject_id = _subject))
                    and (grade_level_id is null or grade_level_id = _sec.grade_level_id
                         or (_existing.id is not null and _existing.subject_id = _subject))) then
    raise exception 'SUBJECT_NOT_FOUND';
  end if;
  if _teacher is not null and not exists (
       select 1 from public.staff_members
        where id = _teacher and organization_id = _org
          and (status = 'active'
               or (_existing.id is not null and _existing.teacher_staff_id = _teacher))
          and (branch_id is null or branch_id = _sec.branch_id
               or (_existing.id is not null and _existing.teacher_staff_id = _teacher))) then
    raise exception 'TEACHER_NOT_FOUND';
  end if;
  if _room is not null and not exists (
       select 1 from public.timetable_rooms
        where id = _room and organization_id = _org
          and (status = 'active'
               or (_existing.id is not null and _existing.room_id = _room))
          and (branch_id = _sec.branch_id
               or (_existing.id is not null and _existing.room_id = _room))) then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if exists (select 1 from public.timetable_entries
              where organization_id = _org and status = 'active'
                and class_section_id = _section and academic_term_id = _term
                and day_of_week = _day
                and (period = _period
                     or (_starts is not null and _ends is not null
                         and starts_at is not null and ends_at is not null
                         and starts_at < _ends and _starts < ends_at))
                and (_id is null or id <> _id)) then
    raise exception 'TIMETABLE_SECTION_CONFLICT';
  end if;
  if _teacher is not null and exists (select 1 from public.timetable_entries
              where organization_id = _org and status = 'active'
                and teacher_staff_id = _teacher and academic_term_id = _term
                and day_of_week = _day
                and (period = _period
                     or (_starts is not null and _ends is not null
                         and starts_at is not null and ends_at is not null
                         and starts_at < _ends and _starts < ends_at))
                and (_id is null or id <> _id)) then
    raise exception 'TIMETABLE_TEACHER_CONFLICT';
  end if;
  if _room is not null and exists (select 1 from public.timetable_entries
              where organization_id = _org and status = 'active'
                and room_id = _room and academic_term_id = _term
                and day_of_week = _day
                and (period = _period
                     or (_starts is not null and _ends is not null
                         and starts_at is not null and ends_at is not null
                         and starts_at < _ends and _starts < ends_at))
                and (_id is null or id <> _id)) then
    raise exception 'TIMETABLE_ROOM_CONFLICT';
  end if;
  if _id is null then
    insert into public.timetable_entries (
      organization_id, branch_id, class_section_id, subject_id, teacher_staff_id,
      room_id, academic_year_id, academic_term_id, day_of_week, period,
      starts_at, ends_at, note, created_by)
    values (_org, _sec.branch_id, _section, _subject, _teacher, _room,
            _sec.academic_year_id, _term, _day, _period, _starts, _ends,
            nullif(btrim(coalesce(_note, '')), ''), _membership)
    returning id into _entry;
  else
    update public.timetable_entries
       set class_section_id = _section, subject_id = _subject,
           teacher_staff_id = _teacher, room_id = _room,
           academic_year_id = _sec.academic_year_id, academic_term_id = _term,
           branch_id = _sec.branch_id, day_of_week = _day, period = _period,
           starts_at = _starts, ends_at = _ends,
           note = nullif(btrim(coalesce(_note, '')), ''), status = 'active'
     where id = _id and organization_id = _org
    returning id into _entry;
    if _entry is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  end if;
  return _entry;
exception when unique_violation then
  raise exception 'TIMETABLE_CONFLICT';
when deadlock_detected then
  raise exception 'TIMETABLE_CONFLICT';
end $$;

-- Drag-and-drop move: same entry, new day/period, same conflict rules.
create or replace function public.move_timetable_entry(_entry uuid, _day integer, _period integer)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _e public.timetable_entries%rowtype;
begin
  select * into _e from public.timetable_entries where id = _entry for update;
  if _e.id is null or _e.status <> 'active'
     or not public.has_permission(_e.organization_id, 'timetable.manage', _e.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.save_timetable_entry(
    _e.organization_id, _e.id, _e.class_section_id, _e.subject_id,
    _e.teacher_staff_id, _e.room_id, _e.academic_term_id, _day, _period,
    _e.starts_at, _e.ends_at, _e.note);
end $$;

create or replace function public.remove_timetable_entry(_entry uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _e public.timetable_entries%rowtype;
begin
  select * into _e from public.timetable_entries where id = _entry for update;
  if _e.id is null or _e.status <> 'active'
     or not public.has_permission(_e.organization_id, 'timetable.manage', _e.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.timetable_feature_enabled(_e.organization_id) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  update public.timetable_entries set status = 'archived' where id = _entry;
end $$;

-- The note may carry sensitive remarks: plain timetable.view never
-- reads it (column grant below excludes it). Branch managers and the
-- entry's own teacher fetch it here; everyone else, and missing or
-- archived entries, answer FORBIDDEN identically.
create or replace function public.timetable_entry_note(_entry uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _e public.timetable_entries%rowtype;
begin
  select * into _e from public.timetable_entries where id = _entry;
  if _e.id is null or _e.status <> 'active'
     or not public.timetable_feature_enabled(_e.organization_id)
     or not (public.has_permission(_e.organization_id, 'timetable.manage', _e.branch_id)
             or (public.can_timetable(_e.organization_id, _e.branch_id, _e.id, 'timetable.view')
                 and public.is_timetable_teacher(_e.organization_id, _e.id))
             or public.has_support_access(_e.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return _e.note;
end $$;

revoke execute on function public.timetable_entry_note(uuid) from public, anon;
grant execute on function public.timetable_entry_note(uuid) to authenticated, service_role;
-- Helper execute grants stay: RLS policies evaluate them as the caller,
-- and each answers only about the caller's own membership.
revoke execute on function public.timetable_feature_enabled(uuid) from public, anon;
grant execute on function public.timetable_feature_enabled(uuid) to authenticated, service_role;
revoke execute on function public.is_timetable_teacher(uuid, uuid) from public, anon;
grant execute on function public.is_timetable_teacher(uuid, uuid) to authenticated, service_role;
revoke execute on function public.can_timetable(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_timetable(uuid, uuid, uuid, text) to authenticated, service_role;
revoke execute on function public.save_timetable_room(uuid, uuid, uuid, text, text, integer) from public, anon;
grant execute on function public.save_timetable_room(uuid, uuid, uuid, text, text, integer) to authenticated, service_role;
revoke execute on function public.set_timetable_room_status(uuid, text) from public, anon;
grant execute on function public.set_timetable_room_status(uuid, text) to authenticated, service_role;
revoke execute on function public.save_timetable_entry(uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, time, time, text) from public, anon;
grant execute on function public.save_timetable_entry(uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, time, time, text) to authenticated, service_role;
revoke execute on function public.move_timetable_entry(uuid, integer, integer) from public, anon;
grant execute on function public.move_timetable_entry(uuid, integer, integer) to authenticated, service_role;
revoke execute on function public.remove_timetable_entry(uuid) from public, anon;
grant execute on function public.remove_timetable_entry(uuid) to authenticated, service_role;

-- Cross-table invariants for every writer (RPC, service_role, future
-- migrations): branch/year/term/room/teacher/subject must agree with
-- the section. Status is deliberately not checked here so historical
-- rows referencing since-deactivated entities remain writable.
create or replace function public.timetable_entry_invariants() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _sec public.class_sections%rowtype;
begin
  select * into _sec from public.class_sections
   where id = new.class_section_id and organization_id = new.organization_id;
  if _sec.id is null or new.branch_id <> _sec.branch_id
     or new.academic_year_id <> _sec.academic_year_id
     or not exists (select 1 from public.academic_terms t
                     where t.id = new.academic_term_id
                       and t.organization_id = new.organization_id
                       and t.academic_year_id = _sec.academic_year_id)
     or not exists (select 1 from public.subjects s
                     where s.id = new.subject_id
                       and s.organization_id = new.organization_id
                       and (s.grade_level_id is null
                            or s.grade_level_id = _sec.grade_level_id
                            or (tg_op = 'UPDATE' and old.subject_id = new.subject_id)))
     or (new.teacher_staff_id is not null and not exists (
           select 1 from public.staff_members sm
            where sm.id = new.teacher_staff_id
              and sm.organization_id = new.organization_id
              and (sm.branch_id is null or sm.branch_id = _sec.branch_id
                   or (tg_op = 'UPDATE' and old.teacher_staff_id = new.teacher_staff_id))))
     or (new.room_id is not null and not exists (
           select 1 from public.timetable_rooms r
            where r.id = new.room_id
              and r.organization_id = new.organization_id
              and (r.branch_id = _sec.branch_id
                   or (tg_op = 'UPDATE' and old.room_id = new.room_id)))) then
    raise exception 'TIMETABLE_INVARIANT' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.timetable_entry_invariants() from public, anon, authenticated;
create trigger timetable_entries_invariants
  before insert or update on public.timetable_entries
  for each row execute function public.timetable_entry_invariants();

-- A room in use cannot change branch under its lessons, any writer.
create or replace function public.timetable_room_invariants() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.branch_id <> old.branch_id and exists (
      select 1 from public.timetable_entries e
       where e.organization_id = old.organization_id and e.room_id = old.id
         and e.status = 'active') then
    raise exception 'ROOM_IN_USE' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.timetable_room_invariants() from public, anon, authenticated;
create trigger timetable_rooms_invariants
  before update of branch_id on public.timetable_rooms
  for each row execute function public.timetable_room_invariants();

-- ---------------------------------------------------------------- triggers + RLS
do $$
declare t text;
begin
  foreach t in array array['timetable_rooms','timetable_entries']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end $$;

-- Read-only for authenticated; every write is an RPC above. Revoke
-- first so live default privileges cannot widen anon/authenticated
-- beyond select (prelive grants pattern).
revoke all on public.timetable_rooms, public.timetable_entries
  from public, anon, authenticated;
-- Column grants: note and created_by are not readable by plain view.
grant select (id, organization_id, branch_id, name, code, capacity, status,
              created_at, updated_at)
  on public.timetable_rooms to authenticated;
grant select (id, organization_id, branch_id, class_section_id, subject_id,
              teacher_staff_id, room_id, academic_year_id, academic_term_id,
              day_of_week, period, starts_at, ends_at, status,
              created_at, updated_at)
  on public.timetable_entries to authenticated;

create policy timetable_rooms_read on public.timetable_rooms for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.timetable_feature_enabled(organization_id)
          and public.has_permission(organization_id, 'timetable.view', branch_id))
      or public.has_support_access(organization_id));
create policy timetable_entries_read on public.timetable_entries for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.can_timetable(organization_id, branch_id, id, 'timetable.view'))
      or public.has_support_access(organization_id));

-- ---------------------------------------------------------------- starter roles
-- Widen only provable starter roles (phase-09 G11 pattern): a custom
-- role reusing a starter key with different names is untouched.
insert into public.role_permissions (role_id, permission_key, organization_id)
select r.id, p.key, r.organization_id
  from public.roles r
  join public.permissions p on p.scope = 'organization' and p.module = 'timetable'
  join (values
    ('owner', 'مالك المؤسسة', 'Organization owner'),
    ('admin', 'مدير النظام', 'Administrator'),
    ('academic_admin', 'مدير الشؤون الأكاديمية', 'Academic administrator'),
    ('branch_manager', 'مدير فرع', 'Branch manager'),
    ('registrar', 'مسؤول التسجيل', 'Registrar'),
    ('teacher', 'معلم', 'Teacher'),
    ('viewer', 'مطّلع', 'Viewer')) as starter(key, name_ar, name_en)
    on starter.key = r.key
   and (r.is_system
        or (r.name_ar = starter.name_ar and r.name_en = starter.name_en))
 where r.scope = 'organization' and r.organization_id is not null and (
   r.key in ('owner','admin','academic_admin','branch_manager')
   or (r.key in ('teacher','registrar','viewer') and p.key = 'timetable.view'))
on conflict (role_id, permission_key) do nothing;

-- New tenants: same starter set as phase 09 plus timetable
-- permissions, with the phase-08/09 package-gated feature seeding.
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
  -- Only core or in-plan features start enabled (timetable included
  -- only when the plan carries it).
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
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record','grades.view',
           'timetable.view'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record',
           'grades.view','grades.record','timetable.view'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view','grades.view','timetable.view')));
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

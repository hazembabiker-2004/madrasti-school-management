-- =====================================================================
-- MADRASTI · Phase 07 · School core
-- Academic years/terms, stages/grade levels/class sections, subjects,
-- students/guardians, staff (teachers/employees) and enrollment/admission.
-- Canonical migration source: supabase/migrations/ (docs/database-security.md).
-- Tenant isolation follows the phase-01 pattern: organization_id on every
-- row, composite (organization_id, id) foreign keys so cross-tenant links
-- are rejected by the database itself, column-level grants, RLS policies
-- keyed on the RBAC permission engine, and audit triggers.
-- =====================================================================

-- ---------------------------------------------------------------- permissions
insert into public.permissions (key, module, scope, name_ar, name_en, sort_order) values
  ('academics.view','academics','organization','عرض الهيكل الأكاديمي','View academic structure',110),
  ('academics.manage','academics','organization','إدارة الهيكل الأكاديمي','Manage academic structure',111),
  ('students.view','students','organization','عرض الطلاب وأولياء الأمور','View students and guardians',120),
  ('students.manage','students','organization','إدارة الطلاب وأولياء الأمور','Manage students and guardians',121),
  ('staff.view','staff','organization','عرض المعلمين والموظفين','View teachers and staff',130),
  ('staff.manage','staff','organization','إدارة المعلمين والموظفين','Manage teachers and staff',131),
  ('enrollments.view','enrollments','organization','عرض التسجيل والقبول','View enrollment and admission',140),
  ('enrollments.manage','enrollments','organization','إدارة التسجيل والقبول','Manage enrollment and admission',141)
on conflict (key) do nothing;

-- The academics module becomes available; existing tenants get it enabled
-- (owners can toggle it off in subscription/module settings).
update public.platform_features set is_available = true where key = 'academics';
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, 'academics', true from public.organizations o
on conflict (organization_id, feature_key) do nothing;

-- ---------------------------------------------------------------- academic calendar
create table public.academic_years (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  code text not null check (code ~ '^[A-Za-z0-9_-]{2,20}$'),
  starts_on date not null,
  ends_on date not null,
  status text not null default 'planned' check (status in ('planned','active','closed','archived')),
  is_current boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on > starts_on),
  check (not is_current or status = 'active'),
  unique (organization_id, code),
  unique (organization_id, id)
);
create unique index academic_years_one_current_idx
  on public.academic_years (organization_id) where is_current;
create index academic_years_org_status_idx
  on public.academic_years (organization_id, status, starts_on desc);

create table public.academic_terms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  academic_year_id uuid not null,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  starts_on date not null,
  ends_on date not null,
  status text not null default 'planned' check (status in ('planned','active','closed','archived')),
  sort_order integer not null default 0 check (sort_order between 0 and 100),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on > starts_on),
  unique (organization_id, academic_year_id, code),
  unique (organization_id, id),
  foreign key (organization_id, academic_year_id)
    references public.academic_years(organization_id, id) on delete cascade
);
create index academic_terms_org_year_idx
  on public.academic_terms (organization_id, academic_year_id, sort_order);

-- A term must sit inside its academic year.
create or replace function public.guard_term_dates() returns trigger
language plpgsql security definer set search_path = public as $$
declare _y public.academic_years;
begin
  select * into _y from public.academic_years
   where id = new.academic_year_id and organization_id = new.organization_id;
  if not found then raise exception 'ACADEMIC_YEAR_NOT_FOUND'; end if;
  if new.starts_on < _y.starts_on or new.ends_on > _y.ends_on then
    raise exception 'TERM_OUTSIDE_YEAR';
  end if;
  return new;
end $$;
create trigger academic_terms_guard_dates
  before insert or update of starts_on, ends_on, academic_year_id on public.academic_terms
  for each row execute function public.guard_term_dates();

-- ---------------------------------------------------------------- structure
create table public.education_stages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  name_en text,
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  sort_order integer not null default 0 check (sort_order between 0 and 100),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id)
);

create table public.grade_levels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  stage_id uuid,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  name_en text,
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  sort_order integer not null default 0 check (sort_order between 0 and 100),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, stage_id)
    references public.education_stages(organization_id, id)
);
create index grade_levels_org_stage_idx
  on public.grade_levels (organization_id, stage_id, sort_order);

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  stage_id uuid,
  grade_level_id uuid,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  name_en text,
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  weekly_periods integer check (weekly_periods is null or weekly_periods between 1 and 40),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, stage_id)
    references public.education_stages(organization_id, id),
  foreign key (organization_id, grade_level_id)
    references public.grade_levels(organization_id, id)
);
create index subjects_org_grade_idx
  on public.subjects (organization_id, grade_level_id, status);

-- ---------------------------------------------------------------- people
-- Students, guardians and staff are roles a person plays in one tenant;
-- the person row stays the single identity (and identifier target).
create table public.guardians (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  person_id uuid not null,
  occupation text check (occupation is null or char_length(occupation) <= 120),
  address text check (address is null or char_length(address) <= 300),
  status text not null default 'active' check (status in ('active','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, person_id),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, person_id) references public.persons(organization_id, id)
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  person_id uuid not null,
  branch_id uuid not null,
  status text not null default 'applicant'
    check (status in ('applicant','enrolled','suspended','graduated','withdrawn','archived')),
  admission_date date,
  previous_school text check (previous_school is null or char_length(previous_school) <= 160),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, person_id),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, person_id) references public.persons(organization_id, id),
  foreign key (organization_id, branch_id) references public.branches(organization_id, id)
);
create index students_org_branch_status_idx
  on public.students (organization_id, branch_id, status, created_at desc);

create table public.student_guardians (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  student_id uuid not null,
  guardian_id uuid not null,
  relationship text not null default 'other'
    check (relationship in ('father','mother','brother','sister','grandfather','grandmother','uncle','aunt','other')),
  is_primary boolean not null default false,
  can_pickup boolean not null default true,
  lives_with boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, student_id, guardian_id),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, student_id) references public.students(organization_id, id) on delete cascade,
  foreign key (organization_id, guardian_id) references public.guardians(organization_id, id) on delete cascade
);
create unique index student_guardians_one_primary_idx
  on public.student_guardians (organization_id, student_id) where is_primary;
create index student_guardians_guardian_idx
  on public.student_guardians (organization_id, guardian_id);

create table public.staff_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  person_id uuid not null,
  branch_id uuid,
  department_id uuid,
  position_id uuid,
  staff_type text not null default 'teacher'
    check (staff_type in ('teacher','employee','administrator','other')),
  status text not null default 'active'
    check (status in ('active','on_leave','suspended','archived')),
  hire_date date,
  qualification text check (qualification is null or char_length(qualification) <= 160),
  specialization text check (specialization is null or char_length(specialization) <= 160),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, person_id),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, person_id) references public.persons(organization_id, id),
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, department_id) references public.departments(organization_id, id),
  foreign key (organization_id, position_id) references public.positions(organization_id, id)
);
create index staff_org_branch_status_idx
  on public.staff_members (organization_id, branch_id, status, created_at desc);

create table public.class_sections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  grade_level_id uuid not null,
  academic_year_id uuid not null,
  homeroom_staff_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  capacity integer not null default 40 check (capacity between 1 and 500),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, academic_year_id, branch_id, grade_level_id, code),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, grade_level_id) references public.grade_levels(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, homeroom_staff_id) references public.staff_members(organization_id, id)
);
create index class_sections_org_year_branch_idx
  on public.class_sections (organization_id, academic_year_id, branch_id, grade_level_id);

-- ---------------------------------------------------------------- enrollment / admission
create table public.enrollments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  student_id uuid not null,
  academic_year_id uuid not null,
  academic_term_id uuid,
  class_section_id uuid,
  branch_id uuid not null,
  status text not null default 'applied'
    check (status in ('applied','accepted','enrolled','waitlisted','rejected','withdrawn','completed')),
  applied_at timestamptz not null default now(),
  decided_at timestamptz,
  enrolled_at timestamptz,
  notes text check (notes is null or char_length(notes) <= 1000),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'enrolled' or class_section_id is not null),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, academic_term_id) references public.academic_terms(organization_id, id),
  foreign key (organization_id, class_section_id) references public.class_sections(organization_id, id),
  foreign key (organization_id, branch_id) references public.branches(organization_id, id)
);
-- One live enrollment per student per academic year.
create unique index enrollments_one_live_idx
  on public.enrollments (organization_id, student_id, academic_year_id)
  where status in ('applied','accepted','enrolled','waitlisted');
create index enrollments_org_year_status_idx
  on public.enrollments (organization_id, academic_year_id, status, created_at desc);
create index enrollments_section_idx
  on public.enrollments (organization_id, class_section_id, status);

-- Enrollment integrity: section/term/student must agree on year and branch,
-- transitions follow the admission lifecycle, section capacity and the
-- plan student limit are enforced by the database, not the interface.
create or replace function public.guard_enrollment() returns trigger
language plpgsql security definer set search_path = public as $$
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

  -- Capacity binds on admission and on transfer into another section
  -- (the section row lock above serializes both against shrink too).
  if new.status = 'enrolled' and (tg_op = 'INSERT' or old.status <> 'enrolled'
      or old.class_section_id is distinct from new.class_section_id) then
    select count(*) into _count from public.enrollments
     where class_section_id = new.class_section_id and status = 'enrolled' and id <> new.id;
    if _count >= _section.capacity then raise exception 'SECTION_FULL'; end if;
  end if;

  if new.status = 'enrolled' and (tg_op = 'INSERT' or old.status <> 'enrolled') then

    perform 1 from public.organizations where id = new.organization_id for update;
    select p.max_students, true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id and s.status in ('trialing','active','past_due');
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    -- Distinct other students: re-enrolling a student who is still
    -- enrolled in another year does not consume a second seat.
    select count(distinct student_id) into _count from public.enrollments
     where organization_id = new.organization_id and status = 'enrolled'
       and student_id <> new.student_id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_STUDENTS_REACHED'; end if;
  end if;
  return new;
end $$;
create trigger enrollments_guard
  before insert or update on public.enrollments
  for each row execute function public.guard_enrollment();

-- Capacity may not shrink below the students already enrolled; the
-- row lock held by this update serializes against guard_enrollment,
-- which locks the section row before counting seats.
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
create trigger class_sections_guard_capacity
  before update of capacity on public.class_sections
  for each row execute function public.guard_section_capacity();

-- Keep the student status in step with a confirmed enrollment.
create or replace function public.sync_student_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'enrolled' then
    update public.students set status = 'enrolled', admission_date = coalesce(admission_date, current_date)
     where id = new.student_id and status in ('applicant','suspended','withdrawn');
  elsif new.status = 'withdrawn' and tg_op = 'UPDATE' and old.status = 'enrolled' then
    update public.students set status = 'withdrawn'
     where id = new.student_id and status = 'enrolled'
       and not exists (select 1 from public.enrollments e
                        where e.student_id = new.student_id and e.status = 'enrolled' and e.id <> new.id);
  elsif new.status = 'completed' then
    update public.students set status = 'graduated'
     where id = new.student_id and status = 'enrolled'
       and not exists (select 1 from public.enrollments e
                        where e.student_id = new.student_id and e.status = 'enrolled' and e.id <> new.id);
  end if;
  return null;
end $$;
create trigger enrollments_sync_student
  after insert or update of status on public.enrollments
  for each row execute function public.sync_student_status();

-- ---------------------------------------------------------------- person visibility
-- School staff must see and maintain the person rows behind students,
-- guardians and staff without holding the general users.* permissions.
-- Security-definer helpers keep the persons policies free of RLS recursion.
create or replace function public.can_view_school_person(_person uuid) returns boolean
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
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

-- Reconciled with the phase-06 PII closure: the users.view/users.update
-- row scope (organization-wide, or the branches/departments the caller
-- holds it in, or oneself) is kept exactly as phase 06 set it, and the
-- school path only adds persons behind students/guardians/staff in the
-- caller's branch scope. The phase-06 least-privilege column grants are
-- untouched, so email, gender, date_of_birth, national_id and created_by
-- stay unreadable through the API for school staff too; only the granted
-- name/phone/status columns are visible, and only name/phone updatable.
drop policy persons_read on public.persons;
create policy persons_read on public.persons for select to authenticated
  using (public.person_in_caller_scope(organization_id, id, 'users.view')
      or public.can_view_school_person(id)
      or public.has_support_access(organization_id));

drop policy persons_update on public.persons;
create policy persons_update on public.persons for update to authenticated
  using (public.person_in_caller_scope(organization_id, id, 'users.update')
      or public.can_manage_school_person(id))
  with check (public.person_in_caller_scope(organization_id, id, 'users.update')
      or public.can_manage_school_person(id));

-- ---------------------------------------------------------------- trusted creation
-- Person rows are never inserted directly through the API; creating a
-- student/staff record (and an optional guardian) is one checked operation.
-- An optional identifier scheme issues the registration number in the same
-- transaction (registration.generate is re-checked by generate_identifier).
create or replace function public.create_student(
  _org uuid, _branch uuid, _full_name text, _full_name_en text default null,
  _gender text default null, _date_of_birth date default null, _national_id text default null,
  _phone text default null, _previous_school text default null,
  _guardian_name text default null, _guardian_phone text default null,
  _guardian_email text default null, _relationship text default 'father',
  _scheme uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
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

revoke execute on function public.create_student(uuid,uuid,text,text,text,date,text,text,text,text,text,text,text,uuid) from public, anon;
grant execute on function public.create_student(uuid,uuid,text,text,text,date,text,text,text,text,text,text,text,uuid) to authenticated, service_role;
revoke execute on function public.create_staff_member(uuid,uuid,text,text,text,uuid,uuid,text,text,text,date,text,text,uuid) from public, anon;
grant execute on function public.create_staff_member(uuid,uuid,text,text,text,uuid,uuid,text,text,text,date,text,text,uuid) to authenticated, service_role;
revoke execute on function public.can_view_school_person(uuid) from public, anon;
grant execute on function public.can_view_school_person(uuid) to authenticated, service_role;
revoke execute on function public.can_manage_school_person(uuid) from public, anon;
grant execute on function public.can_manage_school_person(uuid) to authenticated, service_role;
revoke execute on function public.guard_term_dates() from public, anon, authenticated;
revoke execute on function public.guard_enrollment() from public, anon, authenticated;
revoke execute on function public.sync_student_status() from public, anon, authenticated;

-- ---------------------------------------------------------------- triggers
do $$
declare t text;
begin
  foreach t in array array['academic_years','academic_terms','education_stages','grade_levels',
    'subjects','guardians','students','student_guardians','staff_members','class_sections','enrollments']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- grants (least privilege)
-- Strip any default privileges first so only the grants below apply and
-- anon gets nothing on school tables.
revoke all on public.academic_years, public.academic_terms, public.education_stages,
  public.grade_levels, public.subjects, public.guardians, public.students,
  public.student_guardians, public.staff_members, public.class_sections,
  public.enrollments from public, anon, authenticated;
grant select on public.academic_years, public.academic_terms, public.education_stages,
  public.grade_levels, public.subjects, public.guardians, public.students,
  public.student_guardians, public.staff_members, public.class_sections,
  public.enrollments to authenticated;
grant insert (organization_id, name, code, starts_on, ends_on, status, is_current, created_by),
      update (name, code, starts_on, ends_on, status, is_current) on public.academic_years to authenticated;
grant insert (organization_id, academic_year_id, name, code, starts_on, ends_on, status, sort_order, created_by),
      update (academic_year_id, name, code, starts_on, ends_on, status, sort_order) on public.academic_terms to authenticated;
grant insert (organization_id, name, name_en, code, sort_order, status, created_by),
      update (name, name_en, code, sort_order, status) on public.education_stages to authenticated;
grant insert (organization_id, stage_id, name, name_en, code, sort_order, status, created_by),
      update (stage_id, name, name_en, code, sort_order, status) on public.grade_levels to authenticated;
grant insert (organization_id, stage_id, grade_level_id, name, name_en, code, weekly_periods, status, created_by),
      update (stage_id, grade_level_id, name, name_en, code, weekly_periods, status) on public.subjects to authenticated;
grant update (occupation, address, status) on public.guardians to authenticated;
grant update (branch_id, status, admission_date, previous_school, notes) on public.students to authenticated;
grant insert (organization_id, student_id, guardian_id, relationship, is_primary, can_pickup, lives_with, created_by),
      update (relationship, is_primary, can_pickup, lives_with), delete on public.student_guardians to authenticated;
grant update (branch_id, department_id, position_id, staff_type, status, hire_date, qualification, specialization)
  on public.staff_members to authenticated;
grant insert (organization_id, branch_id, grade_level_id, academic_year_id, homeroom_staff_id, name, code, capacity, status, created_by),
      update (branch_id, grade_level_id, academic_year_id, homeroom_staff_id, name, code, capacity, status)
  on public.class_sections to authenticated;
grant insert (organization_id, student_id, academic_year_id, academic_term_id, class_section_id, branch_id, status, notes, created_by),
      update (academic_term_id, class_section_id, status, notes) on public.enrollments to authenticated;

-- ---------------------------------------------------------------- RLS policies
create policy academic_years_read on public.academic_years for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'academics.view'))
      or public.has_support_access(organization_id));
create policy academic_years_insert on public.academic_years for insert to authenticated
  with check (public.has_permission(organization_id, 'academics.manage'));
create policy academic_years_update on public.academic_years for update to authenticated
  using (public.has_permission(organization_id, 'academics.manage'))
  with check (public.has_permission(organization_id, 'academics.manage'));

create policy academic_terms_read on public.academic_terms for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'academics.view'))
      or public.has_support_access(organization_id));
create policy academic_terms_insert on public.academic_terms for insert to authenticated
  with check (public.has_permission(organization_id, 'academics.manage'));
create policy academic_terms_update on public.academic_terms for update to authenticated
  using (public.has_permission(organization_id, 'academics.manage'))
  with check (public.has_permission(organization_id, 'academics.manage'));

create policy education_stages_read on public.education_stages for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'academics.view'))
      or public.has_support_access(organization_id));
create policy education_stages_insert on public.education_stages for insert to authenticated
  with check (public.has_permission(organization_id, 'academics.manage'));
create policy education_stages_update on public.education_stages for update to authenticated
  using (public.has_permission(organization_id, 'academics.manage'))
  with check (public.has_permission(organization_id, 'academics.manage'));

create policy grade_levels_read on public.grade_levels for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'academics.view'))
      or public.has_support_access(organization_id));
create policy grade_levels_insert on public.grade_levels for insert to authenticated
  with check (public.has_permission(organization_id, 'academics.manage'));
create policy grade_levels_update on public.grade_levels for update to authenticated
  using (public.has_permission(organization_id, 'academics.manage'))
  with check (public.has_permission(organization_id, 'academics.manage'));

create policy subjects_read on public.subjects for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'academics.view'))
      or public.has_support_access(organization_id));
create policy subjects_insert on public.subjects for insert to authenticated
  with check (public.has_permission(organization_id, 'academics.manage'));
create policy subjects_update on public.subjects for update to authenticated
  using (public.has_permission(organization_id, 'academics.manage'))
  with check (public.has_permission(organization_id, 'academics.manage'));

create policy class_sections_read on public.class_sections for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and (public.has_permission(organization_id, 'academics.view', branch_id)
               or public.has_permission(organization_id, 'enrollments.view', branch_id)))
      or public.has_support_access(organization_id));
create policy class_sections_insert on public.class_sections for insert to authenticated
  with check (public.has_permission(organization_id, 'academics.manage', branch_id));
create policy class_sections_update on public.class_sections for update to authenticated
  using (public.has_permission(organization_id, 'academics.manage', branch_id))
  with check (public.has_permission(organization_id, 'academics.manage', branch_id));

create policy guardians_read on public.guardians for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'students.view'))
      or public.has_support_access(organization_id));
create policy guardians_update on public.guardians for update to authenticated
  using (public.has_permission_any(organization_id, 'students.manage'))
  with check (public.has_permission_any(organization_id, 'students.manage'));

create policy students_read on public.students for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and (public.has_permission(organization_id, 'students.view', branch_id)
               or public.has_permission(organization_id, 'enrollments.view', branch_id)))
      or public.has_support_access(organization_id));
create policy students_update on public.students for update to authenticated
  using (public.has_permission(organization_id, 'students.manage', branch_id))
  with check (public.has_permission(organization_id, 'students.manage', branch_id));

create policy student_guardians_read on public.student_guardians for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'students.view'))
      or public.has_support_access(organization_id));
create policy student_guardians_insert on public.student_guardians for insert to authenticated
  with check (exists (select 1 from public.students s
                       where s.id = student_id and s.organization_id = organization_id
                         and public.has_permission(organization_id, 'students.manage', s.branch_id)));
create policy student_guardians_update on public.student_guardians for update to authenticated
  using (exists (select 1 from public.students s
                  where s.id = student_id and s.organization_id = organization_id
                    and public.has_permission(organization_id, 'students.manage', s.branch_id)))
  with check (exists (select 1 from public.students s
                       where s.id = student_id and s.organization_id = organization_id
                         and public.has_permission(organization_id, 'students.manage', s.branch_id)));
create policy student_guardians_delete on public.student_guardians for delete to authenticated
  using (exists (select 1 from public.students s
                  where s.id = student_id and s.organization_id = organization_id
                    and public.has_permission(organization_id, 'students.manage', s.branch_id)));

create policy staff_read on public.staff_members for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission(organization_id, 'staff.view', branch_id))
      or public.has_support_access(organization_id));
create policy staff_update on public.staff_members for update to authenticated
  using (public.has_permission(organization_id, 'staff.manage', branch_id))
  with check (public.has_permission(organization_id, 'staff.manage', branch_id));

create policy enrollments_read on public.enrollments for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.has_permission(organization_id, 'enrollments.view', branch_id))
      or public.has_support_access(organization_id));
create policy enrollments_insert on public.enrollments for insert to authenticated
  with check (public.has_permission(organization_id, 'enrollments.manage', branch_id)
              and status in ('applied','waitlisted','accepted'));
create policy enrollments_update on public.enrollments for update to authenticated
  using (public.has_permission(organization_id, 'enrollments.manage', branch_id))
  with check (public.has_permission(organization_id, 'enrollments.manage', branch_id));

-- ---------------------------------------------------------------- starter roles
-- Existing tenants: widen the starter roles and add academic roles.
-- Custom roles are untouched; owners keep every organization permission.
insert into public.role_permissions (role_id, permission_key, organization_id)
select r.id, p.key, r.organization_id
  from public.roles r
  join public.permissions p on p.scope = 'organization'
 where r.scope = 'organization' and r.organization_id is not null and (
   r.key = 'owner'
   or (r.key = 'admin' and p.key not in ('organizations.manage', 'subscriptions.manage'))
   or (r.key = 'branch_manager' and p.key in
       ('academics.view','students.view','students.manage','staff.view','staff.manage',
        'enrollments.view','enrollments.manage'))
   or (r.key = 'registrar' and p.key in
       ('academics.view','students.view','students.manage','enrollments.view','enrollments.manage'))
   or (r.key = 'viewer' and p.key in
       ('academics.view','students.view','staff.view','enrollments.view')))
on conflict (role_id, permission_key) do nothing;

insert into public.roles (organization_id, scope, key, name_ar, name_en, is_system)
select o.id, 'organization', v.key, v.name_ar, v.name_en, false
  from public.organizations o
  cross join (values
    ('academic_admin', 'مدير الشؤون الأكاديمية', 'Academic administrator'),
    ('teacher', 'معلم', 'Teacher')) as v(key, name_ar, name_en)
on conflict (organization_id, key) do nothing;

insert into public.role_permissions (role_id, permission_key, organization_id)
select r.id, p.key, r.organization_id
  from public.roles r
  join public.permissions p on p.scope = 'organization'
 where r.scope = 'organization' and (
   (r.key = 'academic_admin' and p.key in
     ('organizations.view','branches.view','departments.view','users.view','registration.view',
      'registration.generate','academics.view','academics.manage','students.view','students.manage',
      'staff.view','staff.manage','enrollments.view','enrollments.manage'))
   or (r.key = 'teacher' and p.key in
     ('organizations.view','branches.view','departments.view','academics.view','students.view',
      'staff.view','enrollments.view')))
on conflict (role_id, permission_key) do nothing;

-- Staff registration-number scheme for tenants that do not have one yet.
insert into public.identifier_schemes (organization_id, name, entity_type, prefix, include_year, sequence_length)
select o.id, 'أرقام تسجيل الموظفين', 'staff', 'EMP', true, 5
  from public.organizations o
 where not exists (select 1 from public.identifier_schemes s
                    where s.organization_id = o.id and s.entity_type = 'staff');

-- New tenants get the same starter set (phase-06 guards preserved).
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
  -- Phase-06 guard: only core or in-plan features start enabled.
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
           'staff.view','staff.manage','enrollments.view','enrollments.manage'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view')));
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

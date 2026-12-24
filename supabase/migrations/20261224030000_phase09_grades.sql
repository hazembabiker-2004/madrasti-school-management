-- =====================================================================
-- MADRASTI · Phase 09 · Grades, results and report cards
-- Assessments (quiz/test/exam/assignment/project) per section + subject +
-- term, weighted components, dense score entry, close -> approve ->
-- publish lifecycle, and audited corrections after close. Writes go
-- through security-definer RPCs only; authenticated users get SELECT
-- under RLS, never direct table writes. Tenant isolation follows
-- phase 01/07/08: organization_id everywhere, composite foreign keys,
-- RBAC with branch scope, plus a subject-teacher path (the assessment's
-- teacher staff member, linked through membership person_id) for
-- view/record on their own assessments. Approval, publishing and
-- corrections are branch-scoped permissions only, so a teacher never
-- approves or publishes their own sheet. The grades feature must be
-- enabled for the tenant (G6), unpublished sheets are readable only by
-- record/approve/publish/correct holders or the subject teacher and
-- correction reasons only by approve/correct holders (G7), and
-- separation of duties (G5, phase-08 PR #42 pattern) blocks
-- self-approval/self-publishing/self-correction whenever another
-- eligible member exists, so a sole manager is never wedged.
-- Results aggregate published assessments only: each subject percent is
-- the weight-normalized mean of score/max_score, so component weights
-- need not sum to 100 for a partial term to stay meaningful.
-- =====================================================================

-- ---------------------------------------------------------------- permissions
insert into public.permissions (key, module, scope, name_ar, name_en, sort_order) values
  ('grades.view','grades','organization','عرض الدرجات والنتائج','View grades and results',160),
  ('grades.record','grades','organization','إدخال الدرجات','Record grades',161),
  ('grades.approve','grades','organization','اعتماد الدرجات','Approve grades',162),
  ('grades.publish','grades','organization','نشر النتائج','Publish results',163),
  ('grades.correct','grades','organization','تصحيح الدرجات بعد الإغلاق','Correct grades after close',164)
on conflict (key) do nothing;

insert into public.platform_features (key, name_ar, name_en, is_core, is_available, sort_order)
values ('grades','الدرجات والنتائج','Grades and results',false,true,14)
on conflict (key) do update set is_available = true;
-- Package gate (phase-08 A1 pattern): the seeded plans carry the school
-- modules, grades included, so the phase-06 guard (FEATURE_NOT_IN_PLAN)
-- accepts the seed below and create_organization can enable grades on a
-- seeded plan. Custom plans are untouched.
update public.subscription_plans
   set features = features || '["grades"]'::jsonb
 where code in ('starter', 'growth', 'enterprise')
   and not (features ? 'grades');
-- Existing tenants: enabled only when their current plan includes it;
-- others get a disabled row they can enable after upgrading.
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, 'grades', exists (
    select 1 from public.subscriptions sub
    join public.subscription_plans p on p.id = sub.plan_id
    where sub.organization_id = o.id
      and sub.status in ('trialing', 'active', 'past_due')
      and sub.period_end >= current_date
      and p.features ? 'grades')
  from public.organizations o
on conflict (organization_id, feature_key) do nothing;

-- ---------------------------------------------------------------- tables
create table public.grade_assessments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  class_section_id uuid not null,
  subject_id uuid not null,
  academic_year_id uuid not null,
  academic_term_id uuid not null,
  teacher_staff_id uuid,
  title text not null check (char_length(btrim(title)) between 2 and 120),
  kind text not null default 'test'
    check (kind in ('quiz','test','exam','assignment','project','other')),
  max_score numeric(8,2) not null check (max_score > 0 and max_score <= 1000),
  weight numeric(6,2) not null default 100 check (weight > 0 and weight <= 100),
  assessment_date date not null default current_date,
  status text not null default 'open'
    check (status in ('open','closed','approved','published','archived')),
  created_by uuid,
  closed_by uuid,
  closed_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  published_by uuid,
  published_at timestamptz,
  reopened_by uuid,
  reopened_at timestamptz,
  reopen_reason text check (reopen_reason is null
    or char_length(btrim(reopen_reason)) between 3 and 500),
  archived_by uuid,
  archived_at timestamptz,
  archive_reason text check (archive_reason is null
    or char_length(btrim(archive_reason)) between 3 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status = 'open' or status = 'archived' or closed_at is not null),
  check (status not in ('approved','published') or approved_at is not null),
  check (status <> 'published' or published_at is not null),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, class_section_id) references public.class_sections(organization_id, id),
  foreign key (organization_id, subject_id) references public.subjects(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, academic_term_id) references public.academic_terms(organization_id, id),
  foreign key (organization_id, teacher_staff_id) references public.staff_members(organization_id, id),
  foreign key (organization_id, created_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, closed_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, approved_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, published_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, reopened_by) references public.organization_memberships(organization_id, id),
  foreign key (organization_id, archived_by) references public.organization_memberships(organization_id, id)
);
-- G8: one live sheet per section/subject/term/title/kind/date; a double
-- click or retry cannot double-weight a component in the results.
create unique index grade_assessments_no_duplicate_idx
  on public.grade_assessments
    (organization_id, class_section_id, subject_id, academic_term_id,
     lower(btrim(title)), kind, assessment_date)
  where status <> 'archived';
create index grade_assessments_section_term_idx
  on public.grade_assessments (organization_id, class_section_id, academic_term_id, subject_id, status);
create index grade_assessments_org_date_idx
  on public.grade_assessments (organization_id, assessment_date desc, branch_id, status);

create table public.grade_scores (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  assessment_id uuid not null,
  student_id uuid not null,
  enrollment_id uuid,
  -- null status = on the roster but not marked yet; absent/excused carry
  -- no score and are excluded from result averages (excused) or counted
  -- as zero only when the school records a real zero score instead.
  status text check (status is null or status in ('scored','absent','excused')),
  score numeric(8,2) check (score is null or score >= 0),
  note text check (note is null or char_length(note) <= 500),
  marked_by uuid,
  marked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'scored') = (score is not null)),
  unique (organization_id, assessment_id, student_id),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, assessment_id) references public.grade_assessments(organization_id, id) on delete cascade,
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, enrollment_id) references public.enrollments(organization_id, id),
  foreign key (organization_id, marked_by) references public.organization_memberships(organization_id, id)
);
create index grade_scores_assessment_idx
  on public.grade_scores (organization_id, assessment_id, status);
create index grade_scores_student_idx
  on public.grade_scores (organization_id, student_id, created_at desc);

-- Score ceiling is a cross-table rule, enforced for every write path.
create or replace function public.guard_grade_score() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _max numeric;
begin
  -- for share (ported from the #66 integrity slice, absent from the
  -- unified chain): a concurrent max_score shrink cannot slip under
  -- this check; the shrink waits until this transaction commits.
  select max_score into _max from public.grade_assessments
   where id = new.assessment_id and organization_id = new.organization_id
   for share;
  if _max is null then raise exception 'ASSESSMENT_NOT_FOUND'; end if;
  if new.score is not null and new.score > _max then
    raise exception 'SCORE_ABOVE_MAX';
  end if;
  return new;
end $$;
create trigger grade_scores_guard_max
  before insert or update of score, assessment_id on public.grade_scores
  for each row execute function public.guard_grade_score();

-- Immutable correction trail for scores changed after an assessment closes.
create table public.grade_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  assessment_id uuid not null,
  score_id uuid not null,
  student_id uuid not null,
  old_status text check (old_status is null or old_status in ('scored','absent','excused')),
  new_status text not null check (new_status in ('scored','absent','excused')),
  old_score numeric(8,2),
  new_score numeric(8,2) check (new_score is null or new_score >= 0),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  corrected_by uuid,
  created_at timestamptz not null default now(),
  check ((new_status = 'scored') = (new_score is not null)),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, assessment_id) references public.grade_assessments(organization_id, id),
  foreign key (organization_id, score_id) references public.grade_scores(organization_id, id),
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, corrected_by) references public.organization_memberships(organization_id, id)
);
create index grade_corrections_assessment_idx
  on public.grade_corrections (organization_id, assessment_id, created_at desc);

-- ---------------------------------------------------------------- access helpers
-- G6: the grades module must be enabled for the tenant; disabling it in
-- organization settings stops reads and every RPC below.
create or replace function public.grades_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'grades' and f.enabled)
$$;

-- Another active member could perform _perm in _branch (role scope or
-- grant override, minus denies). Separation of duties applies only
-- then, so a sole manager keeps a documented working path (G5).
create or replace function public.grades_other_holder(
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

-- The caller is the subject teacher of this assessment.
create or replace function public.is_assessment_teacher(_org uuid, _assessment uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
      from public.grade_assessments a
      join public.staff_members sm
        on sm.id = a.teacher_staff_id and sm.organization_id = a.organization_id
      join public.organization_memberships m
        on m.organization_id = a.organization_id and m.person_id = sm.person_id
      join public.class_sections cs
        on cs.id = a.class_section_id and cs.organization_id = a.organization_id
     where a.id = _assessment and a.organization_id = _org
       and cs.status = 'active'
       and sm.status = 'active'
       -- A3 pattern: a subject teacher pinned to another branch gets no
       -- path into this assessment.
       and (sm.branch_id is null or sm.branch_id = a.branch_id)
       and m.id = public.current_membership(_org))
$$;

-- Branch-scoped RBAC permission, or (view/record only) the subject
-- teacher holding the permission at any scope.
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

-- G7: published sheets are readable with grades.view; anything not yet
-- published only by record/approve/publish/correct holders in the
-- branch, or the subject teacher. Publishing is the secrecy boundary.
create or replace function public.can_read_grades(
  _org uuid, _branch uuid, _assessment uuid, _status text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.grades_feature_enabled(_org)
     and ((_status = 'published'
           and public.can_grades(_org, _branch, _assessment, 'grades.view'))
       or public.can_grades(_org, _branch, _assessment, 'grades.record')
       or public.has_permission(_org, 'grades.approve', _branch)
       or public.has_permission(_org, 'grades.publish', _branch)
       or public.has_permission(_org, 'grades.correct', _branch))
$$;

-- ---------------------------------------------------------------- RPCs
-- Create an assessment for a section/subject/term and snapshot the
-- enrolled roster as unmarked score rows.
create or replace function public.create_grade_assessment(
  _org uuid, _section uuid, _subject uuid, _term uuid,
  _title text, _kind text, _max_score numeric, _weight numeric,
  _date date default current_date, _teacher uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _sec public.class_sections;
  _term_row public.academic_terms;
  _assessment uuid;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null or not public.grades_feature_enabled(_org) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _sec from public.class_sections
   where id = _section and organization_id = _org;
  if not found then raise exception 'SECTION_NOT_FOUND'; end if;
  if not public.has_permission(_org, 'grades.record', _sec.branch_id) then
    -- A subject teacher may create their own assessment when they hold
    -- grades.record somewhere and name themselves as the teacher.
    -- G3: self-creation is pinned to the teacher's own branch (an
    -- org-wide staff row does not self-grant every branch) and an
    -- explicit branch deny stops it, mirroring can_grades (A3).
    if not (public.has_permission_any(_org, 'grades.record') and _teacher is not null
            and not exists (select 1 from public.user_permission_overrides o
                             where o.membership_id = _membership
                               and o.permission_key = 'grades.record'
                               and o.effect = 'deny'
                               and (o.expires_at is null or o.expires_at > now())
                               and (o.branch_id is null or o.branch_id = _sec.branch_id))
            and exists (select 1 from public.staff_members sm
                          join public.organization_memberships m
                            on m.organization_id = sm.organization_id and m.person_id = sm.person_id
                         where sm.id = _teacher and sm.organization_id = _org
                           and sm.status = 'active' and m.id = _membership
                           and sm.branch_id = _sec.branch_id)) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if _sec.status <> 'active' then raise exception 'SECTION_INACTIVE'; end if;
  -- G8 lifecycle: no new sheets in an inactive branch, a non-active
  -- academic year, or a closed/archived term.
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
  if char_length(btrim(coalesce(_title, ''))) < 2
     or char_length(btrim(coalesce(_title, ''))) > 120 then
    raise exception 'INVALID_ASSESSMENT';
  end if;
  if _kind is null or _kind not in ('quiz','test','exam','assignment','project','other') then
    raise exception 'INVALID_ASSESSMENT';
  end if;
  if _max_score is null or _max_score <= 0 or _max_score > 1000
     or _max_score <> round(_max_score, 2) then
    raise exception 'INVALID_MAX_SCORE';
  end if;
  if _weight is null or _weight <= 0 or _weight > 100
     or _weight <> round(_weight, 2) then
    raise exception 'INVALID_WEIGHT';
  end if;
  if not exists (select 1 from public.subjects s
                  where s.id = _subject and s.organization_id = _org and s.status = 'active'
                    and (s.grade_level_id is null or s.grade_level_id = _sec.grade_level_id)) then
    raise exception 'SUBJECT_NOT_FOUND';
  end if;
  select * into _term_row from public.academic_terms
   where id = _term and organization_id = _org;
  if not found then raise exception 'TERM_NOT_FOUND'; end if;
  if _term_row.academic_year_id <> _sec.academic_year_id then
    raise exception 'TERM_YEAR_MISMATCH';
  end if;
  if _term_row.status in ('closed', 'archived') then
    raise exception 'TERM_CLOSED';
  end if;
  if _date is null or _date < _term_row.starts_on or _date > _term_row.ends_on then
    raise exception 'ASSESSMENT_OUTSIDE_TERM';
  end if;
  if _teacher is not null and not exists (
    select 1 from public.staff_members sm
     where sm.id = _teacher and sm.organization_id = _org and sm.status = 'active'
       and (sm.branch_id is null or sm.branch_id = _sec.branch_id)) then
    raise exception 'TEACHER_NOT_FOUND';
  end if;

  if exists (select 1 from public.grade_assessments a
              where a.organization_id = _org
                and a.class_section_id = _section and a.subject_id = _subject
                and a.academic_term_id = _term and a.status <> 'archived'
                and lower(btrim(a.title)) = lower(btrim(_title))
                and a.kind = _kind and a.assessment_date = _date) then
    raise exception 'ASSESSMENT_DUPLICATE';
  end if;
  begin
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id, academic_year_id,
       academic_term_id, teacher_staff_id, title, kind, max_score, weight,
       assessment_date, created_by)
    values (_org, _sec.branch_id, _section, _subject, _sec.academic_year_id,
            _term, _teacher, btrim(_title), _kind, _max_score, _weight, _date, _membership)
    returning id into _assessment;
  exception when unique_violation then
    raise exception 'ASSESSMENT_DUPLICATE';
  end;

  insert into public.grade_scores (organization_id, assessment_id, student_id, enrollment_id)
  select _org, _assessment, e.student_id, e.id
    from public.enrollments e
   where e.organization_id = _org and e.class_section_id = _section
     and e.academic_year_id = _sec.academic_year_id and e.status = 'enrolled'
  on conflict (organization_id, assessment_id, student_id) do nothing;
  return _assessment;
end $$;

-- Bulk-save scores for an open assessment. _scores: jsonb array of
-- {student_id, status|null, score|null, note|null}.
create or replace function public.save_grade_scores(_assessment uuid, _scores jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _a public.grade_assessments;
  _membership uuid;
  _row jsonb;
  _student uuid;
  _status text;
  _score numeric;
  _enrollment uuid;
  _count integer := 0;
  _seen uuid[] := '{}';
begin
  select * into _a from public.grade_assessments where id = _assessment for update;
  if not found then raise exception 'ASSESSMENT_NOT_FOUND'; end if;
  _membership := public.current_membership(_a.organization_id);
  if _membership is null
     or not public.can_grades(_a.organization_id, _a.branch_id, _assessment, 'grades.record') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _a.status <> 'open' then raise exception 'ASSESSMENT_NOT_OPEN'; end if;
  if _scores is null or jsonb_typeof(_scores) <> 'array' or jsonb_array_length(_scores) > 500 then
    raise exception 'INVALID_SCORES';
  end if;
  -- G4: refresh the snapshot inside the lock so late enrollees join
  -- the sheet at save time too, not only at close.
  insert into public.grade_scores (organization_id, assessment_id, student_id, enrollment_id)
  select _a.organization_id, _assessment, e.student_id, e.id
    from public.enrollments e
   where e.organization_id = _a.organization_id
     and e.class_section_id = _a.class_section_id
     and e.academic_year_id = _a.academic_year_id and e.status = 'enrolled'
  on conflict (organization_id, assessment_id, student_id) do nothing;

  for _row in select value from jsonb_array_elements(_scores) loop
    begin
      _student := (_row ->> 'student_id')::uuid;
      _score := nullif(_row ->> 'score', '')::numeric;
    exception when others then
      raise exception 'INVALID_SCORES';
    end;
    if _student = any (_seen) then raise exception 'INVALID_SCORES'; end if;
    _seen := _seen || _student;
    _status := nullif(_row ->> 'status', '');
    if _status is not null and _status not in ('scored','absent','excused') then
      raise exception 'INVALID_SCORES';
    end if;
    if _status = 'scored' and _score is null then raise exception 'SCORE_REQUIRED'; end if;
    if _status <> 'scored' then _score := null; end if;
    if _score is not null and _score <> round(_score, 2) then
      raise exception 'INVALID_SCORES';
    end if;
    if _score is not null and (_score < 0 or _score > _a.max_score) then
      raise exception 'SCORE_ABOVE_MAX';
    end if;
    if char_length(coalesce(_row ->> 'note', '')) > 500 then raise exception 'INVALID_SCORES'; end if;

    select e.id into _enrollment from public.enrollments e
     where e.organization_id = _a.organization_id and e.student_id = _student
       and e.class_section_id = _a.class_section_id
       and e.academic_year_id = _a.academic_year_id and e.status = 'enrolled';
    if _enrollment is null then
      -- A4 pattern: a snapshot student who withdrew after creation stays
      -- markable (keeping the original enrollment), so an open sheet can
      -- always be completed; a stranger is still rejected.
      select gs.enrollment_id into _enrollment from public.grade_scores gs
       where gs.assessment_id = _assessment and gs.student_id = _student;
      if not found then raise exception 'STUDENT_NOT_IN_SECTION'; end if;
    end if;

    insert into public.grade_scores
      (organization_id, assessment_id, student_id, enrollment_id, status, score, note,
       marked_by, marked_at)
    values (_a.organization_id, _assessment, _student, _enrollment, _status, _score,
            nullif(btrim(coalesce(_row ->> 'note', '')), ''), _membership,
            case when _status is null then null else now() end)
    on conflict (organization_id, assessment_id, student_id) do update
      set status = excluded.status, score = excluded.score, note = excluded.note,
          enrollment_id = coalesce(excluded.enrollment_id, public.grade_scores.enrollment_id),
          marked_by = excluded.marked_by, marked_at = excluded.marked_at;
    _count := _count + 1;
  end loop;
  return _count;
end $$;

-- Close entry: every roster student must be marked first.
create or replace function public.close_grade_assessment(_assessment uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.grade_assessments; _membership uuid; _total integer; _unmarked integer;
begin
  select * into _a from public.grade_assessments where id = _assessment for update;
  if not found then raise exception 'ASSESSMENT_NOT_FOUND'; end if;
  _membership := public.current_membership(_a.organization_id);
  if _membership is null
     or not public.can_grades(_a.organization_id, _a.branch_id, _assessment, 'grades.record') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _a.status <> 'open' then raise exception 'ASSESSMENT_NOT_OPEN'; end if;
  -- G4/A4 pattern: refresh the snapshot inside the lock so a student who
  -- enrolled after creation joins the sheet and blocks closing until
  -- marked, instead of being silently dropped from the results.
  insert into public.grade_scores (organization_id, assessment_id, student_id, enrollment_id)
  select _a.organization_id, _assessment, e.student_id, e.id
    from public.enrollments e
   where e.organization_id = _a.organization_id
     and e.class_section_id = _a.class_section_id
     and e.academic_year_id = _a.academic_year_id and e.status = 'enrolled'
  on conflict (organization_id, assessment_id, student_id) do nothing;
  select count(*), count(*) filter (where status is null) into _total, _unmarked
    from public.grade_scores where assessment_id = _assessment;
  if _total = 0 then raise exception 'GRADES_EMPTY'; end if;
  if _unmarked > 0 then raise exception 'GRADES_INCOMPLETE'; end if;
  update public.grade_assessments
     set status = 'closed', closed_by = _membership, closed_at = now()
   where id = _assessment and status = 'open';
  if not found then raise exception 'ASSESSMENT_NOT_OPEN'; end if;
end $$;

create or replace function public.approve_grade_assessment(_assessment uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.grade_assessments; _membership uuid;
begin
  select * into _a from public.grade_assessments where id = _assessment for update;
  if not found then raise exception 'ASSESSMENT_NOT_FOUND'; end if;
  _membership := public.current_membership(_a.organization_id);
  if _membership is null or not public.grades_feature_enabled(_a.organization_id)
     or not public.has_permission(_a.organization_id, 'grades.approve', _a.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _a.status <> 'closed' then raise exception 'ASSESSMENT_NOT_CLOSED'; end if;
  -- G5 separation of duties (PR #42 pattern, sole-manager safe).
  if _a.closed_by = _membership
     and public.grades_other_holder(_a.organization_id, _a.branch_id,
                                    'grades.approve', _membership) then
    raise exception 'APPROVER_MUST_DIFFER';
  end if;
  if exists (select 1 from public.grade_scores
              where assessment_id = _assessment and status is null) then
    raise exception 'GRADES_INCOMPLETE';
  end if;
  update public.grade_assessments
     set status = 'approved', approved_by = _membership, approved_at = now()
   where id = _assessment and status = 'closed';
  if not found then raise exception 'ASSESSMENT_NOT_CLOSED'; end if;
end $$;

create or replace function public.publish_grade_assessment(_assessment uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.grade_assessments; _membership uuid;
begin
  select * into _a from public.grade_assessments where id = _assessment for update;
  if not found then raise exception 'ASSESSMENT_NOT_FOUND'; end if;
  _membership := public.current_membership(_a.organization_id);
  if _membership is null or not public.grades_feature_enabled(_a.organization_id)
     or not public.has_permission(_a.organization_id, 'grades.publish', _a.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _a.status <> 'approved' then raise exception 'ASSESSMENT_NOT_APPROVED'; end if;
  if _a.approved_by = _membership
     and public.grades_other_holder(_a.organization_id, _a.branch_id,
                                    'grades.publish', _membership) then
    raise exception 'PUBLISHER_MUST_DIFFER';
  end if;
  if exists (select 1 from public.grade_scores
              where assessment_id = _assessment and status is null) then
    raise exception 'GRADES_INCOMPLETE';
  end if;
  update public.grade_assessments
     set status = 'published', published_by = _membership, published_at = now()
   where id = _assessment and status = 'approved';
  if not found then raise exception 'ASSESSMENT_NOT_APPROVED'; end if;
end $$;

-- Reopen a closed (not yet approved) assessment for fixing scores.
-- G5: a reason is mandatory and kept on the row, so post-close edits
-- never happen without a recorded why.
create or replace function public.reopen_grade_assessment(
  _assessment uuid, _reason text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.grade_assessments; _membership uuid;
begin
  select * into _a from public.grade_assessments where id = _assessment for update;
  if not found then raise exception 'ASSESSMENT_NOT_FOUND'; end if;
  _membership := public.current_membership(_a.organization_id);
  if _membership is null or not public.grades_feature_enabled(_a.organization_id)
     or not (public.has_permission(_a.organization_id, 'grades.approve', _a.branch_id)
             or public.has_permission(_a.organization_id, 'grades.correct', _a.branch_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _a.status in ('approved','published') then raise exception 'ASSESSMENT_APPROVED'; end if;
  if _a.status <> 'closed' then raise exception 'ASSESSMENT_NOT_CLOSED'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 3
     or char_length(btrim(_reason)) > 500 then
    raise exception 'REOPEN_REASON_REQUIRED';
  end if;
  update public.grade_assessments
     set status = 'open', closed_by = null, closed_at = null,
         reopened_by = _membership, reopened_at = now(),
         reopen_reason = btrim(_reason)
   where id = _assessment and status = 'closed';
  if not found then raise exception 'ASSESSMENT_NOT_CLOSED'; end if;
end $$;

-- G8 exit for an empty or mistaken open/closed sheet: archive it with
-- a reason instead of leaving it open forever. Approved/published
-- sheets are final and cannot be archived away.
create or replace function public.archive_grade_assessment(
  _assessment uuid, _reason text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.grade_assessments; _membership uuid;
begin
  select * into _a from public.grade_assessments where id = _assessment for update;
  if not found then raise exception 'ASSESSMENT_NOT_FOUND'; end if;
  _membership := public.current_membership(_a.organization_id);
  if _membership is null or not public.grades_feature_enabled(_a.organization_id)
     or not (public.has_permission(_a.organization_id, 'grades.approve', _a.branch_id)
             or public.has_permission(_a.organization_id, 'grades.correct', _a.branch_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _a.status in ('approved','published') then raise exception 'ASSESSMENT_APPROVED'; end if;
  if _a.status = 'archived' then raise exception 'ASSESSMENT_NOT_OPEN'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 3
     or char_length(btrim(_reason)) > 500 then
    raise exception 'ARCHIVE_REASON_REQUIRED';
  end if;
  update public.grade_assessments
     set status = 'archived', archived_by = _membership,
         archived_at = now(), archive_reason = btrim(_reason)
   where id = _assessment and status in ('open','closed');
  if not found then raise exception 'ASSESSMENT_NOT_OPEN'; end if;
end $$;

-- Correct one score after close/approval/publish, with a mandatory
-- reason kept in the immutable corrections trail.
create or replace function public.correct_grade_score(
  _score_row uuid, _status text, _reason text,
  _score numeric default null, _note text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _r public.grade_scores;
  _a public.grade_assessments;
  _membership uuid;
  _correction uuid;
  _assessment_id uuid;
begin
  select assessment_id into _assessment_id from public.grade_scores where id = _score_row;
  if not found then raise exception 'RECORD_NOT_FOUND'; end if;
  -- Lock order matches save/close: assessment row before score row.
  select * into _a from public.grade_assessments where id = _assessment_id for update;
  select * into _r from public.grade_scores where id = _score_row for update;
  _membership := public.current_membership(_a.organization_id);
  if _membership is null or not public.grades_feature_enabled(_a.organization_id)
     or not public.has_permission(_a.organization_id, 'grades.correct', _a.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _a.status = 'open' then raise exception 'ASSESSMENT_STILL_OPEN'; end if;
  -- G5: the approver does not silently rewrite what they approved
  -- when another corrector exists (sole-manager safe).
  if _a.approved_by = _membership
     and public.grades_other_holder(_a.organization_id, _a.branch_id,
                                    'grades.correct', _membership) then
    raise exception 'CORRECTOR_MUST_DIFFER';
  end if;
  if _a.status = 'archived' then raise exception 'ASSESSMENT_NOT_OPEN'; end if;
  if _status is null or _status not in ('scored','absent','excused') then
    raise exception 'INVALID_SCORES';
  end if;
  if char_length(btrim(coalesce(_reason, ''))) < 3 then raise exception 'CORRECTION_REASON_REQUIRED'; end if;
  if char_length(btrim(coalesce(_reason, ''))) > 500
     or char_length(coalesce(_note, '')) > 500
     or (_score is not null and _score <> round(_score, 2)) then
    raise exception 'INVALID_SCORES';
  end if;
  if _status = 'scored' and _score is null then raise exception 'SCORE_REQUIRED'; end if;
  if _status <> 'scored' then _score := null; end if;
  if _score is not null and (_score < 0 or _score > _a.max_score) then
    raise exception 'SCORE_ABOVE_MAX';
  end if;

  insert into public.grade_corrections
    (organization_id, assessment_id, score_id, student_id, old_status, new_status,
     old_score, new_score, reason, corrected_by)
  values (_a.organization_id, _a.id, _r.id, _r.student_id, _r.status, _status,
          _r.score, _score, btrim(_reason), _membership)
  returning id into _correction;

  update public.grade_scores
     set status = _status, score = _score,
         note = coalesce(nullif(btrim(coalesce(_note, '')), ''), note),
         marked_by = _membership, marked_at = now()
   where id = _score_row;
  return _correction;
end $$;

-- Published results for one section + term: per student and subject, the
-- weight-normalized percent over scored components. Absent components
-- count as zero; excused components drop out of both sums. Only
-- assessments the caller may view are aggregated.
create or replace function public.grade_results(
  _org uuid, _section uuid, _term uuid
) returns table (
  student_id uuid, subject_id uuid, percent numeric,
  scored_count bigint, absent_count bigint, excused_count bigint,
  total_weight numeric
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public.current_membership(_org) is null
     or not public.grades_feature_enabled(_org)
     or not public.has_permission_any(_org, 'grades.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query
    select s.student_id, a.subject_id,
           case when sum(a.weight) filter (where s.status in ('scored','absent')) = 0 then null
                else round(100.0 * sum(case when s.status = 'scored'
                                            then s.score / a.max_score * a.weight else 0 end)
                           / sum(a.weight) filter (where s.status in ('scored','absent')), 2) end,
           count(*) filter (where s.status = 'scored'),
           count(*) filter (where s.status = 'absent'),
           count(*) filter (where s.status = 'excused'),
           coalesce(sum(a.weight) filter (where s.status in ('scored','absent')), 0)
      from public.grade_scores s
      join public.grade_assessments a on a.id = s.assessment_id
     where a.organization_id = _org
       and a.class_section_id = _section
       and a.academic_term_id = _term
       and a.status = 'published'
       and public.can_grades(_org, a.branch_id, a.id, 'grades.view')
     group by s.student_id, a.subject_id;
end $$;

revoke execute on function public.is_assessment_teacher(uuid, uuid) from public, anon;
grant execute on function public.is_assessment_teacher(uuid, uuid) to authenticated, service_role;
revoke execute on function public.can_grades(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_grades(uuid, uuid, uuid, text) to authenticated, service_role;
revoke execute on function public.create_grade_assessment(uuid, uuid, uuid, uuid, text, text, numeric, numeric, date, uuid) from public, anon;
grant execute on function public.create_grade_assessment(uuid, uuid, uuid, uuid, text, text, numeric, numeric, date, uuid) to authenticated, service_role;
revoke execute on function public.save_grade_scores(uuid, jsonb) from public, anon;
grant execute on function public.save_grade_scores(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.close_grade_assessment(uuid) from public, anon;
grant execute on function public.close_grade_assessment(uuid) to authenticated, service_role;
revoke execute on function public.approve_grade_assessment(uuid) from public, anon;
grant execute on function public.approve_grade_assessment(uuid) to authenticated, service_role;
revoke execute on function public.publish_grade_assessment(uuid) from public, anon;
grant execute on function public.publish_grade_assessment(uuid) to authenticated, service_role;
revoke execute on function public.reopen_grade_assessment(uuid, text) from public, anon;
grant execute on function public.reopen_grade_assessment(uuid, text) to authenticated, service_role;
revoke execute on function public.archive_grade_assessment(uuid, text) from public, anon;
grant execute on function public.archive_grade_assessment(uuid, text) to authenticated, service_role;
revoke execute on function public.can_read_grades(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.can_read_grades(uuid, uuid, uuid, text) to authenticated, service_role;
revoke execute on function public.grades_feature_enabled(uuid) from public, anon;
grant execute on function public.grades_feature_enabled(uuid) to authenticated, service_role;
revoke execute on function public.grades_other_holder(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.correct_grade_score(uuid, text, text, numeric, text) from public, anon;
grant execute on function public.correct_grade_score(uuid, text, text, numeric, text) to authenticated, service_role;
revoke execute on function public.grade_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.grade_results(uuid, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- triggers + RLS
do $$
declare t text;
begin
  foreach t in array array['grade_assessments','grade_scores','grade_corrections']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $$;
create trigger grade_assessments_set_updated_at before update on public.grade_assessments
  for each row execute function public.set_updated_at();
create trigger grade_scores_set_updated_at before update on public.grade_scores
  for each row execute function public.set_updated_at();

-- Read-only for authenticated; every write is an RPC above. Strip any
-- default privileges first so anon/public get nothing (phase-07/08 pattern).
revoke all on public.grade_assessments, public.grade_scores,
  public.grade_corrections from public, anon, authenticated;
grant select on public.grade_assessments, public.grade_scores,
  public.grade_corrections to authenticated;
revoke execute on function public.guard_grade_score() from public, anon, authenticated;

create policy grade_assessments_read on public.grade_assessments for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.can_read_grades(organization_id, branch_id, id, status))
      or public.has_support_access(organization_id));
create policy grade_scores_read on public.grade_scores for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and exists (select 1 from public.grade_assessments a
                       where a.id = assessment_id and a.organization_id = organization_id
                         and public.can_read_grades(organization_id, a.branch_id, a.id, a.status)))
      or public.has_support_access(organization_id));
-- Correction reasons may carry medical/family detail: approve/correct
-- holders only, not every grades.view holder (G7, phase-08 A7 pattern).
create policy grade_corrections_read on public.grade_corrections for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.grades_feature_enabled(organization_id)
          and exists (select 1 from public.grade_assessments a
                       where a.id = assessment_id and a.organization_id = organization_id
                         and (public.has_permission(organization_id, 'grades.approve', a.branch_id)
                              or public.has_permission(organization_id, 'grades.correct', a.branch_id))))
      or public.has_support_access(organization_id));

-- ---------------------------------------------------------------- starter roles
-- G11: widen only provable starter roles. A custom role reusing a
-- starter key with different names is untouched (phase-67 F4 pattern);
-- same-key + same-name roles are indistinguishable from starters.
insert into public.role_permissions (role_id, permission_key, organization_id)
select r.id, p.key, r.organization_id
  from public.roles r
  join public.permissions p on p.scope = 'organization' and p.module = 'grades'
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
   or (r.key = 'teacher' and p.key in ('grades.view','grades.record'))
   or (r.key = 'registrar' and p.key = 'grades.view')
   or (r.key = 'viewer' and p.key = 'grades.view'))
on conflict (role_id, permission_key) do nothing;

-- New tenants: same starter set as phase 08 plus grades permissions,
-- with the phase-08 package-gated feature seeding.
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
  -- (grades included only when the plan carries it).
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
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record','grades.view'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record',
           'grades.view','grades.record'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view','grades.view')));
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

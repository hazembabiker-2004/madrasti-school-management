-- =====================================================================
-- MADRASTI · Team-150 final wave · Back-end/Supabase SQL A corrective
-- =====================================================================
-- One corrective migration after 20261224100000 closing, in SQL only:
--   BE-G2-07 / BE-G3-09  enforce_plan_limits period + 30-day grace
--   BE-G2-01             attendance refused into closed/archived term
--   BE-G3-08             academic year/term transition guards, atomic
--                        current-year switch and current-year archive
--   BE-G2-05             guardian link: active guardian + caller scope
--   BE-G2-09 / V-02      sanitize_metadata allowlist (audit-producer
--                        keys only, strict value shapes, total-digit
--                        accounting across keys and arrays)
--   V-06 / V-07          lifecycle row locks in attendance/enrollment,
--                        archived terms never shadow the active term,
--                        closed/archived year+term dates are frozen
--   FE-G3-10 (DB half)   enrolled without a class section refused
--   FE-G2-02 (SQL half)  expiring_subscriptions excludes expired rows
-- No merged migration is edited. Every statement is safe to re-run.
-- Nothing here creates a table. Rollback:
-- supabase/rollback/17_team150_sql_a_rollback.sql (security regression:
-- it reopens every finding above; forward-fix is preferred).
-- =====================================================================

-- ---------------------------------------------------------------- BE-G2-07/BE-G3-09
-- Plan limits follow the same live-period rule as guard_enrollment and
-- plan_entitles_feature (070000 F1/F5): trialing/active only while
-- period_end >= current_date; past_due keeps the documented 30-day
-- grace (period_end >= current_date - 30). An expired-period
-- subscription can no longer add branches or members up to the limit.
create or replace function public.enforce_plan_limits() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _max integer; _count integer; _found boolean;
begin
  perform 1 from public.organizations where id = new.organization_id for update;
  if tg_table_name = 'branches' then
    if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
    select coalesce(s.max_branches_override, p.max_branches), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id
       and ((s.status in ('trialing','active') and s.period_end >= current_date)
         or (s.status = 'past_due' and s.period_end >= current_date - 30));
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.branches where organization_id = new.organization_id and status = 'active' and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_BRANCHES_REACHED'; end if;
  else
    if new.status not in ('invited','active') or (tg_op = 'UPDATE' and old.status in ('invited','active')) then return new; end if;
    select coalesce(s.max_users_override, p.max_users), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id
       and ((s.status in ('trialing','active') and s.period_end >= current_date)
         or (s.status = 'past_due' and s.period_end >= current_date - 30));
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.organization_memberships
     where organization_id = new.organization_id and status in ('invited','active') and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_USERS_REACHED'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.enforce_plan_limits() from public, anon, authenticated;

-- ---------------------------------------------------------------- FE-G2-02
-- "Expiring" means expiring soon, not already expired: the count is
-- bounded below by current_date as well as above by current_date + 30.
create or replace function public.platform_dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.has_platform_permission('platform.organizations.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'total_organizations', (select count(*) from public.organizations),
    'active_organizations', (select count(*) from public.organizations where status = 'active'),
    'suspended_organizations', (select count(*) from public.organizations where status = 'suspended'),
    'archived_organizations', (select count(*) from public.organizations where status = 'archived'),
    'active_subscriptions', (select count(*) from public.subscriptions where status in ('active','trialing')),
    'expiring_subscriptions', (select count(*) from public.subscriptions
        where status in ('active','trialing')
          and period_end >= current_date and period_end <= current_date + 30),
    'total_users', (select count(*) from public.user_accounts),
    'growth', (
      select jsonb_agg(jsonb_build_object('month', to_char(g.m, 'YYYY-MM'), 'count',
               (select count(*) from public.organizations o where date_trunc('month', o.created_at) = g.m)) order by g.m)
      from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') as g(m))
  );
end $$;

-- ---------------------------------------------------------------- BE-G2-09
-- Metadata sanitization is an ALLOWLIST, not a denylist (V-02). The
-- only legitimate producer is audit_row_change, whose descriptive
-- fields are exactly: changed[], status_from, name, code, key,
-- status, permission_key, role_id, membership_id, scope_type,
-- branch_id, plan_id, effect, period_end. Every other key is dropped
-- outright (a key name can itself be PII), a non-object root becomes
-- {}, and each allowlisted value must match its operational shape:
-- enum-like status/scope/effect, dotted permission_key, strict
-- code/key patterns with NO digit exemption (a phone under "code" is
-- redacted; only an academic-year range 2026-2027 keeps its digits),
-- exact UUIDs for id keys, an exact date for period_end, column-name
-- items for changed[], and an entity name (<=120 chars, no e-mail,
-- no credential keywords, fewer than 7 digits in TOTAL across the
-- whole string, Arabic-Indic digits normalized first -- so
-- "Ahmed 0912x345x678" cannot hide a phone behind separators).
-- Digits are also totalled across the kept free-form values and
-- across changed[] items: splitting a phone (even the 9-digit
-- subscriber part) over several keys or array items reaches the
-- same 7-digit ceiling and redacts every digit-bearing value.
-- Digit counting normalizes Arabic-Indic, Eastern Arabic, fullwidth,
-- Devanagari and Bengali digits first, so a phone written in another
-- digit script cannot slip the count. Nested
-- objects/arrays under scalar keys and non-string scalars are
-- redacted; there is no recursion into attacker-shaped structure.
-- Residual, by design: "name" is the audit trail's entity name
-- (organization/branch/role/plan), so a plain two-word name under
-- that exact key is indistinguishable from a legitimate entity name
-- and survives; every other name-shaped key (name_ar, full_name,
-- Arabic name keys, note, ...) is dropped.
create or replace function public.sanitize_metadata_at(_v jsonb, _key text) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  _out jsonb := '{}'::jsonb;
  _r record;
  _s text;
  _digits text;
  _value_digits integer;
  _free_digits integer := 0;
  _ok boolean;
  _changed jsonb;
  _item jsonb;
  _changed_digits integer;
begin
  -- _key is retained for signature compatibility with the earlier
  -- recursive helper; the allowlist is root-only and never recurses.
  if jsonb_typeof(_v) <> 'object' then
    return '{}'::jsonb;
  end if;
  for _r in select key, value from jsonb_each(_v) loop
    if _r.key not in ('changed', 'status_from', 'name', 'code', 'key',
                      'status', 'permission_key', 'role_id',
                      'membership_id', 'scope_type', 'branch_id',
                      'plan_id', 'effect', 'period_end') then
      continue;
    end if;
    if _r.key = 'changed' then
      _ok := jsonb_typeof(_r.value) = 'array'
             and jsonb_array_length(_r.value) <= 64;
      _changed := '[]'::jsonb;
      _changed_digits := 0;
      if _ok then
        for _item in select value from jsonb_array_elements(_r.value) loop
          if jsonb_typeof(_item) <> 'string'
             or (_item #>> '{}') !~ '^[a-z][a-z0-9_]{0,63}$' then
            _ok := false;
            exit;
          end if;
          _changed_digits := _changed_digits
            + length(regexp_replace(_item #>> '{}', '[^0-9]', '', 'g'));
          _changed := _changed || jsonb_build_array(_item #>> '{}');
        end loop;
      end if;
      if _ok and _changed_digits < 7 then
        _out := _out || jsonb_build_object('changed', _changed);
        _free_digits := _free_digits + _changed_digits;
      else
        _out := _out || jsonb_build_object('changed', '[redacted]');
      end if;
      continue;
    end if;
    if jsonb_typeof(_r.value) <> 'string' then
      _out := _out || jsonb_build_object(_r.key, '[redacted]');
      continue;
    end if;
    _s := _r.value #>> '{}';
    _digits := translate(_s, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９०१२३४५६७८९০১২৩৪৫৬৭৮৯',
                      '01234567890123456789012345678901234567890123456789');
    _value_digits := length(regexp_replace(_digits, '[^0-9]', '', 'g'));
    if _r.key = 'name' then
      _ok := char_length(btrim(_s)) between 1 and 120
             and _value_digits < 7
             and _s !~ '[@＠[:cntrl:]]'
             and translate(_s, E'\u200b\u200c\u200d\u200e\u200f\ufeff', '') = _s
             and _s !~ '://'
             and _s !~ '[A-Za-z0-9_-]{24,}'
             and _s !~* '(password|passwd|token|secret|authorization|bearer|api[_ -]?key|cookie|session|passport|salary|phone|mobile|whatsapp|e-?mail)'
             and _s !~ '(كلمة المرور|رقم الهاتف|الهاتف|الجوال|العنوان|تاريخ الميلاد|الراتب|جواز السفر|الرقم الوطني|البريد الإلكتروني|واتساب)';
    elsif _r.key = 'code' then
      _ok := _s ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
             and (_value_digits < 7 or _s ~ '^\d{4}-\d{4}$');
    elsif _r.key = 'key' then
      _ok := _s ~ '^[a-z][a-z0-9_.]{1,59}$' and _value_digits < 7;
    elsif _r.key = 'permission_key' then
      _ok := _s ~ '^[a-z][a-z_.]{2,59}$';
    elsif _r.key in ('status', 'status_from', 'scope_type', 'effect') then
      _ok := _s ~ '^[a-z][a-z_]{1,31}$';
    elsif _r.key in ('role_id', 'membership_id', 'branch_id', 'plan_id') then
      _ok := _s ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
    else  -- period_end: a real calendar date, not date-shaped digits
      _ok := _s ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
             and substring(_s from 9 for 2)::integer <= case
                   when substring(_s from 6 for 2) in ('04', '06', '09', '11') then 30
                   when substring(_s from 6 for 2) = '02' then
                     case when (substring(_s from 1 for 4)::integer % 4 = 0
                                and substring(_s from 1 for 4)::integer % 100 <> 0)
                               or substring(_s from 1 for 4)::integer % 400 = 0
                          then 29 else 28 end
                   else 31 end;
    end if;
    if _ok then
      _out := _out || jsonb_build_object(_r.key, _s);
      -- UUIDs and the operational date carry digits by design and are
      -- excluded; every other kept value contributes to the split-PII
      -- total (an academic-year code range is likewise operational).
      if _r.key in ('name', 'code', 'key', 'permission_key', 'status',
                    'status_from', 'scope_type', 'effect')
         and _s !~ '^\d{4}-\d{4}$' then
        _free_digits := _free_digits + _value_digits;
      end if;
    else
      _out := _out || jsonb_build_object(_r.key, '[redacted]');
    end if;
  end loop;
  if _free_digits >= 7 then
    -- A phone/national-id split across keys or changed[] items:
    -- redact every digit-bearing free-form value, keep the rest.
    for _r in select key, value from jsonb_each(_out) loop
      if _r.key = 'changed' and jsonb_typeof(_r.value) = 'array'
         and length(regexp_replace(_r.value::text, '[^0-9]', '', 'g')) > 0 then
        _out := jsonb_set(_out, array['changed'], to_jsonb('[redacted]'::text));
      elsif _r.key in ('name', 'code', 'key', 'permission_key', 'status',
                       'status_from', 'scope_type', 'effect')
            and jsonb_typeof(_r.value) = 'string'
            and (_r.value #>> '{}') !~ '^\d{4}-\d{4}$'
            and length(regexp_replace(
                  translate(_r.value #>> '{}',
                            '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９०१२३४५६७८९০১২৩৪৫৬৭৮৯',
                            '01234567890123456789012345678901234567890123456789'),
                  '[^0-9]', '', 'g')) > 0 then
        _out := jsonb_set(_out, array[_r.key], to_jsonb('[redacted]'::text));
      end if;
    end loop;
  end if;
  return _out;
end $$;
revoke execute on function public.sanitize_metadata_at(jsonb, text)
  from public, anon, authenticated;

create or replace function public.sanitize_metadata(_v jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select public.sanitize_metadata_at(_v, null)
$$;
revoke execute on function public.sanitize_metadata(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- BE-G2-05
-- Linking a guardian requires managing the student's branch AND
-- managing the guardian itself: can_manage_guardian is true only for
-- an organization-wide students.manage, or when the caller manages
-- every branch the guardian is already linked into (an unlinked
-- guardian is organization-level data and needs the org-wide grant).
-- The guardian must also be active and in the same organization, and
-- the student must not be archived. A branch manager who merely
-- knows a cross-branch or archived guardian UUID can no longer link
-- it (can_pickup included) and gain visibility through the new link.
-- Delete (unlink) is unchanged: removing a link only reduces access.
drop policy if exists student_guardians_insert on public.student_guardians;
create policy student_guardians_insert on public.student_guardians for insert to authenticated
  with check (exists (select 1 from public.students s
                       where s.id = student_id and s.organization_id = organization_id
                         and s.status <> 'archived'
                         and public.has_permission(organization_id, 'students.manage', s.branch_id))
              and exists (select 1 from public.guardians g
                           where g.id = guardian_id
                             and g.organization_id = organization_id
                             and g.status = 'active')
              and public.can_manage_guardian(guardian_id));
drop policy if exists student_guardians_update on public.student_guardians;
create policy student_guardians_update on public.student_guardians for update to authenticated
  using (exists (select 1 from public.students s
                  where s.id = student_id and s.organization_id = organization_id
                    and public.has_permission(organization_id, 'students.manage', s.branch_id)))
  with check (exists (select 1 from public.students s
                       where s.id = student_id and s.organization_id = organization_id
                         and s.status <> 'archived'
                         and public.has_permission(organization_id, 'students.manage', s.branch_id))
              and exists (select 1 from public.guardians g
                           where g.id = guardian_id
                             and g.organization_id = organization_id
                             and g.status = 'active')
              and public.can_manage_guardian(guardian_id));

-- ---------------------------------------------------------------- BE-G3-08
-- Academic year lifecycle: planned -> active/closed/archived,
-- active -> closed/archived, closed -> archived, archived is
-- terminal. Closed/archived years are never revived in place (a new
-- year is created instead). Closing or archiving the current year
-- clears is_current in the same row write, so archiving the current
-- year is one atomic update instead of a check-constraint failure.
-- Making a year current atomically clears the previous current year
-- under the organization row lock, so concurrent switches serialize
-- and the one-current unique index is never the error surface.
create or replace function public.guard_academic_year_transition() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- V-07: history is not rewritten -- a closed/archived year's dates
  -- are frozen (the transition into closed/archived may still adjust
  -- them in the same write, while old.status is not yet closed).
  if tg_op = 'UPDATE' and old.status in ('closed', 'archived')
     and (new.starts_on <> old.starts_on or new.ends_on <> old.ends_on) then
    raise exception 'ACADEMIC_YEAR_DATES_FROZEN';
  end if;
  if tg_op = 'UPDATE' and new.status <> old.status and not (
       (old.status = 'planned' and new.status in ('active', 'closed', 'archived'))
       or (old.status = 'active' and new.status in ('closed', 'archived'))
       or (old.status = 'closed' and new.status = 'archived')) then
    raise exception 'INVALID_ACADEMIC_YEAR_TRANSITION';
  end if;
  if new.status in ('closed', 'archived') then
    new.is_current := false;
  end if;
  if new.is_current and (tg_op = 'INSERT' or not old.is_current) then
    perform 1 from public.organizations where id = new.organization_id for update;
    update public.academic_years set is_current = false
     where organization_id = new.organization_id and id <> new.id and is_current;
  end if;
  return new;
end $$;
revoke execute on function public.guard_academic_year_transition()
  from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'academic_years_guard_transition'
               and tgrelid = 'public.academic_years'::regclass and not tgisinternal) then
    execute 'drop trigger academic_years_guard_transition on public.academic_years';
  end if;
end $$;
create trigger academic_years_guard_transition
  before insert or update of status, is_current, starts_on, ends_on
  on public.academic_years
  for each row execute function public.guard_academic_year_transition();

-- Academic term lifecycle mirrors the year lifecycle. A term may
-- become active only inside an active year, a planned/active term may
-- not be created in (or moved into) a closed/archived year, and
-- non-archived terms of one year may not overlap in dates (the year
-- row lock serializes concurrent term writes). Historical
-- closed/archived terms may still be recorded inside a closed year.
create or replace function public.guard_academic_term_transition() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _year_status text;
begin
  select status into _year_status from public.academic_years
   where id = new.academic_year_id and organization_id = new.organization_id
   for update;
  if not found then raise exception 'ACADEMIC_YEAR_NOT_FOUND'; end if;
  if tg_op = 'UPDATE' and old.status in ('closed', 'archived')
     and (new.starts_on <> old.starts_on or new.ends_on <> old.ends_on) then
    raise exception 'ACADEMIC_TERM_DATES_FROZEN';
  end if;
  if tg_op = 'UPDATE' and new.status <> old.status and not (
       (old.status = 'planned' and new.status in ('active', 'closed', 'archived'))
       or (old.status = 'active' and new.status in ('closed', 'archived'))
       or (old.status = 'closed' and new.status = 'archived')) then
    raise exception 'INVALID_ACADEMIC_TERM_TRANSITION';
  end if;
  if new.status = 'active' and _year_status <> 'active'
     and (tg_op = 'INSERT' or old.status <> 'active'
          or old.academic_year_id <> new.academic_year_id) then
    raise exception 'ACADEMIC_YEAR_INACTIVE';
  end if;
  if new.status in ('planned', 'active') and _year_status in ('closed', 'archived')
     and (tg_op = 'INSERT' or old.academic_year_id <> new.academic_year_id) then
    raise exception 'ACADEMIC_YEAR_CLOSED';
  end if;
  if new.status <> 'archived' and exists (
       select 1 from public.academic_terms t
        where t.organization_id = new.organization_id
          and t.academic_year_id = new.academic_year_id
          and t.id <> new.id and t.status <> 'archived'
          and new.starts_on <= t.ends_on and t.starts_on <= new.ends_on) then
    raise exception 'TERM_OVERLAP';
  end if;
  return new;
end $$;
revoke execute on function public.guard_academic_term_transition()
  from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'academic_terms_guard_transition'
               and tgrelid = 'public.academic_terms'::regclass and not tgisinternal) then
    execute 'drop trigger academic_terms_guard_transition on public.academic_terms';
  end if;
end $$;
create trigger academic_terms_guard_transition
  before insert or update of status, academic_year_id, starts_on, ends_on
  on public.academic_terms
  for each row execute function public.guard_academic_term_transition();

-- ---------------------------------------------------------------- BE-G2-01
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
  _term_status text;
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
  -- V-06: lock the year, then the term (the same order the term
  -- guard takes), so a concurrent close/archive either lands first
  -- and is seen here, or waits until this session exists.
  select * into _year from public.academic_years
   where id = _sec.academic_year_id and organization_id = _org
   for update;
  if _year.status <> 'active' then raise exception 'ACADEMIC_YEAR_INACTIVE'; end if;
  if _date < _year.starts_on or _date > _year.ends_on then
    raise exception 'SESSION_OUTSIDE_YEAR';
  end if;
  -- V-07: an archived term overlapping the date never shadows a live
  -- one; prefer the active term, then sort_order. A date covered
  -- only by an archived term still refuses (BE-G2-01), as does a
  -- closed term below; a true gap between terms stays term-less.
  select id, status into _term, _term_status from public.academic_terms
   where organization_id = _org and academic_year_id = _year.id
     and status <> 'archived'
     and _date between starts_on and ends_on
   order by (status = 'active') desc, sort_order limit 1
   for update;
  if _term is null and exists (
       select 1 from public.academic_terms
        where organization_id = _org and academic_year_id = _year.id
          and status = 'archived'
          and _date between starts_on and ends_on) then
    raise exception 'TERM_CLOSED';
  end if;
  -- BE-G2-01: a session is never assigned to (or fetched into) a
  -- closed/archived term, matching the grades/timetable/finance
  -- TERM_CLOSED guards. Checked before the idempotent fetch below so
  -- closing a term also stops roster refresh through this RPC.
  if _term_status in ('closed', 'archived') then
    raise exception 'TERM_CLOSED';
  end if;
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
revoke execute on function public.open_attendance_session(uuid, uuid, date, text, integer, uuid, uuid) from public, anon;
grant execute on function public.open_attendance_session(uuid, uuid, date, text, integer, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- FE-G3-10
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
   where id = new.student_id and organization_id = new.organization_id
   for update;
  if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
  if new.branch_id <> _student.branch_id then raise exception 'ENROLLMENT_BRANCH_MISMATCH'; end if;
  -- FE-G3-10: enrolled without a class section is refused here with a
  -- named error (the phase-07 table check remains as a backstop, and
  -- this migration adds a named constraint for the same rule).
  if new.status = 'enrolled' and new.class_section_id is null then
    raise exception 'SECTION_REQUIRED';
  end if;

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
    -- V-06: year -> term -> branch row locks (section already locked
    -- above; the term guard takes year before term too), re-reading
    -- the term under lock so a concurrent close cannot slip past.
    select status into _year_status from public.academic_years
     where id = new.academic_year_id and organization_id = new.organization_id
     for update;
    if _year_status is null then raise exception 'ACADEMIC_YEAR_NOT_FOUND'; end if;
    if _year_status in ('closed','archived') then raise exception 'ACADEMIC_YEAR_CLOSED'; end if;
    if _term.id is not null then
      select * into _term from public.academic_terms
       where id = _term.id and organization_id = new.organization_id
       for update;
      if _term.status in ('closed','archived') then
        raise exception 'ACADEMIC_TERM_CLOSED';
      end if;
    end if;
    select status into _branch_status from public.branches
     where id = new.branch_id and organization_id = new.organization_id
     for update;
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
do $$ begin
  if not exists (select 1 from pg_constraint
                  where conname = 'enrollments_enrolled_section_required'
                    and conrelid = 'public.enrollments'::regclass) then
    execute 'alter table public.enrollments '
         || 'add constraint enrollments_enrolled_section_required '
         || 'check (status <> ''enrolled'' or class_section_id is not null)';
  end if;
end $$;

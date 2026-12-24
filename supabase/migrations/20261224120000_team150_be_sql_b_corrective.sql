-- =====================================================================
-- MADRASTI · Team-150 final wave · BE SQL B corrective (120000)
-- Sequenced after the proposed BE SQL A corrective (110000); if A
-- lands with different definitions of the functions below, rebase
-- this file on A and re-verify before applying. Local/design only in
-- this change: nothing here has been applied to the live project.
--
-- Closes, from the team-150 final verification wave:
--   BE-G1-05  my_permissions now returns denied_branch_ids, so an
--             org-wide grant with a branch deny no longer renders
--             actions in the denied branch (session/org/Expo logic
--             updated in the same change). org_wide keeps its exact
--             database meaning: has_permission(_org, key, null).
--   BE-G3-05  timetable clock-overlap race across periods: the
--             advisory lock now covers the whole term/day (not one
--             period) and a trigger re-checks overlap under the same
--             lock for every write path.
--   BE-G4-01  set_fee_item_status answers FEE_ITEM_NOT_FOUND for a
--             real item the caller cannot manage, exactly like an
--             invented id (no UUID oracle).
--   BE-G4-02  idempotency compares the full canonical payload
--             (stored md5 fingerprint; full stored-row comparison
--             for pre-migration rows) for invoices and payments.
--   BE-G4-06  notifications.view is enforced server-side inside
--             notification_visible (the single read rule behind RLS,
--             my_notifications, unread count and mark-read), with one
--             documented exception: a personal invitation_received
--             notification stays visible to its recipient, who may
--             not hold any role permission yet.
--   BE-G4-07  notification snapshots settle and expire: emit upserts
--             the latest snapshot with a per-kind expiry, source
--             events (payment/cancel/reopen/correction/unpublish/
--             invitation consumed) expire or refresh their alerts,
--             visibility re-checks the source module feature, and
--             due-installment generation is unstarved (no LIMIT 500)
--             on the organization's own timezone date.
--   V-04         due generation: try-lock (no queueing behind a
--                running generation) and the settlement sweep is
--                scoped to branches the caller holds finance.view in.
--   V-05         invitation_received is really visible to its invited
--                recipient (confirmed e-mail bound), through
--                notification_visible and the four read RPCs.
--   V-06         timetable/invoice lifecycle rows are locked
--                (year -> term, student -> year -> term -> discounts)
--                before their status is trusted.
-- =====================================================================

-- ---------------------------------------------------------------- BE-G1-05
-- Return type changes, so drop and recreate (grants re-asserted).
drop function if exists public.my_permissions(uuid);
create or replace function public.my_permissions(_org uuid)
returns table (
  permission_key text, org_wide boolean,
  branch_ids uuid[], denied_branch_ids uuid[]
)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.key,
         public.has_permission(_org, p.key),
         coalesce((select array_agg(b.id order by b.id)
                     from public.branches b
                    where b.organization_id = _org
                      and public.has_permission(_org, p.key, b.id)),
                  '{}'::uuid[]),
         coalesce((select array_agg(b.id order by b.id)
                     from public.branches b
                    where b.organization_id = _org
                      and public.permission_denied_for_caller(_org, p.key, b.id)
                      and not public.has_permission(_org, p.key, b.id)),
                  '{}'::uuid[])
  from public.permissions p
  where p.scope = 'organization' and public.has_permission_any(_org, p.key)
$$;
revoke execute on function public.my_permissions(uuid) from public, anon;
grant execute on function public.my_permissions(uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------- BE-G3-05
-- Defense in depth for every writer (RPC, service_role, future
-- migrations): an active entry with clock times may not overlap
-- another active entry for the same section, teacher or room in the
-- same term/day, whatever the period numbers say. The day-wide
-- advisory lock serializes the check against concurrent writers;
-- save_timetable_entry takes the same lock before its pre-checks so
-- its specific conflict codes stay precise. Pre-existing overlaps
-- (only possible through the pre-fix race) are not rewritten here;
-- audit them before live apply (see rollback header note).
create or replace function public.timetable_no_clock_overlap() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'active' and new.starts_at is not null and new.ends_at is not null then
    perform pg_advisory_xact_lock(
      hashtext('timetable:' || new.organization_id::text || ':'
               || new.academic_term_id::text || ':' || new.day_of_week::text));
    if exists (select 1 from public.timetable_entries e
                where e.organization_id = new.organization_id
                  and e.status = 'active'
                  and e.academic_term_id = new.academic_term_id
                  and e.day_of_week = new.day_of_week
                  and e.id <> new.id
                  and e.starts_at is not null and e.ends_at is not null
                  and e.starts_at < new.ends_at and new.starts_at < e.ends_at
                  and (e.class_section_id = new.class_section_id
                       or (new.teacher_staff_id is not null
                           and e.teacher_staff_id = new.teacher_staff_id)
                       or (new.room_id is not null and e.room_id = new.room_id))) then
      raise exception 'TIMETABLE_CONFLICT';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.timetable_no_clock_overlap()
  from public, anon, authenticated;
create trigger timetable_entries_no_clock_overlap
  before insert or update of class_section_id, teacher_staff_id, room_id,
    academic_term_id, day_of_week, period, starts_at, ends_at, status
  on public.timetable_entries
  for each row execute function public.timetable_no_clock_overlap();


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
  -- V-06: lock the year row before trusting its status (year -> term
  -- is the lock order the term guard and attendance also take).
  perform 1 from public.academic_years y
   where y.id = _sec.academic_year_id
     and y.organization_id = _org and y.status = 'active'
   for update;
  if not found then
    raise exception 'ACADEMIC_YEAR_INACTIVE';
  end if;
  if _day is null or _day not between 0 and 6 or _period is null or _period not between 1 and 12
     or ((_starts is null) <> (_ends is null))
     or (_starts is not null and _ends is not null and _ends <= _starts)
     or char_length(coalesce(_note, '')) > 300 then
    raise exception 'INVALID_SLOT';
  end if;
  select * into _term_row from public.academic_terms
   where id = _term and organization_id = _org
   for update;
  if _term_row.id is null then raise exception 'TERM_NOT_FOUND'; end if;
  if _term_row.academic_year_id <> _sec.academic_year_id then
    raise exception 'TERM_YEAR_MISMATCH';
  end if;
  if _term_row.status in ('closed', 'archived') then
    raise exception 'TERM_CLOSED';
  end if;
  -- Serialize slot writes for the whole term/day (BE-G3-05): clock
  -- overlaps span periods, so a per-period lock let two concurrent
  -- saves in different periods both pass the pre-checks below. The
  -- timetable_no_clock_overlap trigger takes the same day lock.
  perform pg_advisory_xact_lock(
    hashtext('timetable:' || _org::text || ':' || _term::text
             || ':' || _day::text));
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
revoke execute on function public.save_timetable_entry(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, time, time, text)
  from public, anon;
grant execute on function public.save_timetable_entry(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, time, time, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------- BE-G4-01
create or replace function public.set_fee_item_status(_item uuid, _status text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _i public.fee_items%rowtype;
begin
  select * into _i from public.fee_items where id = _item for update;
  -- No UUID oracle: a real item in a branch the caller cannot manage
  -- (or in another organization) answers exactly like an invented id.
  if _i.id is null
     or not public.has_permission(_i.organization_id, 'finance.manage', _i.branch_id) then
    raise exception 'FEE_ITEM_NOT_FOUND';
  end if;
  perform public.require_finance_feature(_i.organization_id);
  if _status is null or _status not in ('active','inactive','archived') then
    raise exception 'INVALID_STATUS';
  end if;
  update public.fee_items set status = _status where id = _item;
end $$;
revoke execute on function public.set_fee_item_status(uuid, text)
  from public, anon;
grant execute on function public.set_fee_item_status(uuid, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------- BE-G4-02
-- Full canonical-payload fingerprint, stored at creation. Rows
-- created before this migration carry null and fall back to a full
-- stored-row comparison in the RPCs below (lines, installments,
-- dates, notes / reference), so no legacy retry silently succeeds
-- with edited data either.
alter table public.student_invoices
  add column if not exists idempotency_fingerprint text
    check (idempotency_fingerprint is null
           or idempotency_fingerprint ~ '^[0-9a-f]{32}$');
alter table public.student_payments
  add column if not exists idempotency_fingerprint text
    check (idempotency_fingerprint is null
           or idempotency_fingerprint ~ '^[0-9a-f]{32}$');

create or replace function public.create_student_invoice(
  _org uuid, _student uuid, _year uuid, _term uuid, _lines jsonb,
  _installments integer default 1, _first_due date default current_date,
  _interval_months integer default 1, _issue boolean default true,
  _notes text default null, _idempotency_key uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _s public.students%rowtype;
  _currency text;
  _year_status text;
  _term_status text;
  _subtotal numeric := 0;
  _discount numeric := 0;
  _total numeric(14,2);
  _invoice uuid;
  _existing public.student_invoices%rowtype;
  _line jsonb;
  _item public.fee_items%rowtype;
  _qty numeric;
  _unit numeric;
  _desc text;
  _cents bigint;
  _base bigint;
  _remainder integer;
  _i integer;
  _membership uuid := public.current_membership(_org);
  _fee_id uuid;
  _line_fee_ids uuid[] := '{}';
  _line_descs text[] := '{}';
  _line_qtys numeric[] := '{}';
  _line_units numeric[] := '{}';
  _fingerprint text;
  _canonical_lines jsonb;
  _canonical_schedule jsonb;
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _s from public.students where id = _student and organization_id = _org;
  -- No UUID oracle: a student in a branch the caller cannot invoice
  -- answers exactly like an invented or foreign-organization id.
  if _s.id is null
     or not public.has_permission(_org, 'finance.invoice', _s.branch_id) then
    raise exception 'STUDENT_NOT_FOUND';
  end if;
  perform public.require_finance_feature(_org);
  -- V-06: lock student -> year -> term (after the no-oracle
  -- permission check) so archive/close cannot race the insert.
  select * into _s from public.students
   where id = _student and organization_id = _org
   for update;
  if _s.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
  select status into _year_status from public.academic_years
   where id = _year and organization_id = _org
   for update;
  if _year_status is null then raise exception 'ACADEMIC_YEAR_NOT_FOUND'; end if;
  if _year_status in ('closed','archived') then raise exception 'ACADEMIC_YEAR_CLOSED'; end if;
  if not exists (select 1 from public.branches b
                  where b.id = _s.branch_id and b.organization_id = _org
                    and b.status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _term is not null then
    select status into _term_status from public.academic_terms
     where id = _term and organization_id = _org
       and academic_year_id = _year
     for update;
    if _term_status is null then
      raise exception 'TERM_YEAR_MISMATCH';
    end if;
    if _term_status in ('closed', 'archived') then
      raise exception 'TERM_CLOSED';
    end if;
  end if;
  if _lines is null or jsonb_typeof(_lines) <> 'array'
     or jsonb_array_length(_lines) not between 1 and 50
     or _installments is null or _installments not between 1 and 60
     or _interval_months is null or _interval_months not between 1 and 12
     or _first_due is null or _issue is null
     or char_length(coalesce(_notes, '')) > 500 then
    raise exception 'INVALID_INVOICE';
  end if;
  select currency_code into _currency from public.organizations where id = _org;

  -- Serialize retries of the same submit; the loser then sees the
  -- winner's invoice below instead of creating a duplicate.
  if _idempotency_key is not null then
    perform pg_advisory_xact_lock(
      hashtext('invoice:' || _org::text || ':' || _idempotency_key::text));
  end if;

  for _line in select * from jsonb_array_elements(_lines) loop
    if jsonb_typeof(_line) <> 'object' then raise exception 'INVALID_INVOICE_LINE'; end if;
    begin
      _qty := coalesce((_line ->> 'quantity')::numeric, 1);
      _unit := (_line ->> 'unit_amount')::numeric;
    exception when others then
      raise exception 'INVALID_INVOICE_LINE';
    end;
    if _qty <> round(_qty, 2)
       or (_unit is not null and _unit <> round(_unit, 2)) then
      raise exception 'INVALID_INVOICE_LINE';
    end if;
    if (_line ->> 'fee_item_id') is not null then
      begin
        select * into _item from public.fee_items
         where id = (_line ->> 'fee_item_id')::uuid and organization_id = _org;
      exception when others then
        raise exception 'INVALID_INVOICE_LINE';
      end;
      if _item.id is null or _item.status <> 'active'
         or (_item.branch_id is not null and _item.branch_id <> _s.branch_id)
         or (_item.academic_year_id is not null and _item.academic_year_id <> _year)
         -- A grade-scoped item needs positive proof: an enrolled
         -- enrollment in that exact grade this year. The old check
         -- only refused a *different* enrolled grade, so a student
         -- with no enrollment (or a withdrawn/applied one) was
         -- billed for any grade's fee unchecked.
         or (_item.grade_level_id is not null and not exists (
               select 1 from public.enrollments e
                 join public.class_sections cs
                   on cs.id = e.class_section_id
                  and cs.organization_id = _org
                where e.organization_id = _org and e.student_id = _student
                  and e.academic_year_id = _year and e.status = 'enrolled'
                  and cs.grade_level_id = _item.grade_level_id)) then
        raise exception 'FEE_ITEM_NOT_FOUND';
      end if;
      -- Catalog identity: price and name come from the fee item,
      -- never from the client payload.
      _desc := _item.name;
      _unit := _item.amount;
      _fee_id := _item.id;
    else
      _desc := btrim(coalesce(_line ->> 'description', ''));
      _fee_id := null;
    end if;
    if char_length(_desc) not between 1 and 200 or _qty <= 0 or _qty > 10000
       or _unit is null or _unit < 0 or _unit > 100000000 then
      raise exception 'INVALID_INVOICE_LINE';
    end if;
    -- Cache the validated line: the insert loop below must bill
    -- exactly what was validated here, never re-read a catalog row
    -- a concurrent edit may have repriced or archived meanwhile.
    _line_fee_ids := _line_fee_ids || _fee_id;
    _line_descs := _line_descs || _desc;
    _line_qtys := _line_qtys || _qty;
    _line_units := _line_units || _unit;
    _subtotal := _subtotal + round(_qty * _unit, 2);
  end loop;
  if _subtotal <= 0 or _subtotal > 999999999999.99 then
    raise exception 'INVALID_INVOICE';
  end if;

  -- V-06: lock the discount rows (id order) before summing, so a
  -- concurrent discount edit either lands first or waits.
  perform 1 from public.student_discounts
   where organization_id = _org and student_id = _student and status = 'active'
     and branch_id = _s.branch_id
     and (academic_year_id is null or academic_year_id = _year)
   order by id
   for update;
  select coalesce(sum(case when kind = 'percent'
                           then round(_subtotal * value / 100, 2)
                           else value end), 0)
    into _discount
    from public.student_discounts
   where organization_id = _org and student_id = _student and status = 'active'
     and branch_id = _s.branch_id
     and (academic_year_id is null or academic_year_id = _year);
  _discount := least(_discount, _subtotal);
  _total := _subtotal - _discount;

  -- Full canonical payload fingerprint (BE-G4-02): validated lines
  -- (catalog identity/price, order-insensitive), installment plan
  -- and derived schedule, issue flag, notes and derived totals. An
  -- edited retry under the same key must fail loudly instead of
  -- silently returning the first invoice as if the edit applied.
  select coalesce(jsonb_agg(line order by line ->> 'fee_item_id',
                            line ->> 'description', line ->> 'quantity',
                            line ->> 'unit_amount'), '[]'::jsonb)
    into _canonical_lines
    from (
      select jsonb_build_object(
               'fee_item_id', _line_fee_ids[i],
               'description', _line_descs[i],
               'quantity', round(_line_qtys[i], 2)::text,
               'unit_amount', round(_line_units[i], 2)::text) as line
        from generate_series(1, array_length(_line_descs, 1)) as i
    ) s;
  _cents := round(_total * 100)::bigint;
  _base := _cents / _installments;
  _remainder := (_cents % _installments)::integer;
  select coalesce(jsonb_agg(jsonb_build_object(
                    'seq', i,
                    'due_date', (_first_due
                      + make_interval(months => (i - 1) * _interval_months))::date,
                    'amount', round((_base + case when i <= _remainder
                                            then 1 else 0 end)::numeric / 100, 2)::text)
                  order by i), '[]'::jsonb)
    into _canonical_schedule
    from generate_series(1, _installments) as i;
  _fingerprint := md5(jsonb_build_object(
    'organization_id', _org, 'branch_id', _s.branch_id,
    'student_id', _student, 'academic_year_id', _year,
    'academic_term_id', _term, 'lines', _canonical_lines,
    'installments', _installments, 'first_due', _first_due,
    'interval_months', _interval_months, 'schedule', _canonical_schedule,
    'issue', _issue,
    'notes', nullif(btrim(coalesce(_notes, '')), ''),
    'currency_code', _currency, 'subtotal', round(_subtotal, 2)::text,
    'discount_total', round(_discount, 2)::text,
    'total', round(_total, 2)::text)::text);

  if _idempotency_key is not null then
    select * into _existing from public.student_invoices
     where organization_id = _org and idempotency_key = _idempotency_key;
    if _existing.id is not null then
      if _existing.idempotency_fingerprint is not null then
        if _existing.idempotency_fingerprint <> _fingerprint then
          raise exception 'IDEMPOTENCY_KEY_REUSED';
        end if;
      elsif _existing.student_id <> _student
         or _existing.branch_id <> _s.branch_id
         or _existing.academic_year_id <> _year
         or _existing.academic_term_id is distinct from _term
         or _existing.subtotal <> _subtotal
         or _existing.discount_total <> _discount
         or _existing.total <> _total
         or _existing.currency_code <> _currency
         or _existing.due_date is distinct from _first_due
         or _existing.notes is distinct from
              nullif(btrim(coalesce(_notes, '')), '')
         or (_existing.status = 'draft') = _issue
         or (select coalesce(jsonb_agg(line order by line ->> 'fee_item_id',
                                       line ->> 'description',
                                       line ->> 'quantity',
                                       line ->> 'unit_amount'),
                              '[]'::jsonb)
               from (select jsonb_build_object(
                              'fee_item_id', l.fee_item_id,
                              'description', l.description,
                              'quantity', round(l.quantity, 2)::text,
                              'unit_amount', round(l.unit_amount, 2)::text) as line
                       from public.invoice_lines l
                      where l.invoice_id = _existing.id) s)
            is distinct from _canonical_lines
         or (select coalesce(jsonb_agg(jsonb_build_object(
                                'seq', x.seq, 'due_date', x.due_date,
                                'amount', round(x.amount, 2)::text) order by x.seq),
                              '[]'::jsonb)
               from public.invoice_installments x
              where x.invoice_id = _existing.id)
            is distinct from _canonical_schedule then
        -- Legacy row (no stored fingerprint): full stored-row
        -- comparison. The issue flag is inferred from draft status;
        -- a draft since issued therefore fails closed on retry.
        raise exception 'IDEMPOTENCY_KEY_REUSED';
      end if;
      return _existing.id;
    end if;
  end if;

  insert into public.student_invoices (organization_id, branch_id, student_id,
    academic_year_id, academic_term_id, invoice_number, status, currency_code,
    subtotal, discount_total, total, paid_total, balance, issued_on, due_date,
    notes, idempotency_key, idempotency_fingerprint, created_by)
  values (_org, _s.branch_id, _student, _year, _term,
    public.next_finance_number(_org, 'INV'),
    case when not _issue then 'draft'
         when _total = 0 then 'paid'
         else 'issued' end, _currency,
    _subtotal, _discount, _total, 0, _total,
    case when _issue then current_date else null end, _first_due,
    nullif(btrim(coalesce(_notes, '')), ''), _idempotency_key,
    _fingerprint, _membership)
  returning id into _invoice;

  for _i in 1 .. array_length(_line_descs, 1) loop
    insert into public.invoice_lines (organization_id, invoice_id, fee_item_id,
      description, quantity, unit_amount, amount)
    values (_org, _invoice, _line_fee_ids[_i],
      _line_descs[_i], _line_qtys[_i], _line_units[_i],
      round(_line_qtys[_i] * _line_units[_i], 2));
  end loop;

  for _i in 1 .. _installments loop
    insert into public.invoice_installments
      (organization_id, invoice_id, seq, due_date, amount, status)
    values (_org, _invoice, _i,
      (_first_due + make_interval(months => (_i - 1) * _interval_months))::date,
      (_base + case when _i <= _remainder then 1 else 0 end)::numeric / 100,
      case when _base + case when _i <= _remainder then 1 else 0 end = 0
           then 'paid' else 'pending' end);
  end loop;
  return _invoice;
end $$;
revoke execute on function public.create_student_invoice(
  uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid)
  from public, anon;
grant execute on function public.create_student_invoice(
  uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid)
  to authenticated, service_role;

create or replace function public.record_student_payment(
  _invoice uuid, _amount numeric, _method text default 'cash',
  _reference text default null, _received_on date default current_date,
  _idempotency_key uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _inv public.student_invoices%rowtype;
  _org uuid;
  _branch uuid;
  _existing public.student_payments%rowtype;
  _payment uuid;
  _remaining numeric(14,2);
  _inst record;
  _take numeric(14,2);
  _membership uuid;
  _fingerprint text;
begin
  select organization_id, branch_id into _org, _branch
    from public.student_invoices where id = _invoice;
  _membership := public.current_membership(_org);
  -- No UUID oracle: this RPC takes an invoice id with no org
  -- context, so a real invoice in another organization (or a branch
  -- the caller cannot collect in) must answer exactly like an
  -- invented id, never FORBIDDEN-vs-NOT_FOUND.
  if _org is null or _membership is null
     or not public.has_permission(_org, 'finance.collect', _branch) then
    raise exception 'INVOICE_NOT_FOUND';
  end if;
  if _amount is not null and _amount <> round(_amount, 2) then
    raise exception 'INVALID_PAYMENT';
  end if;
  -- Advisory lock before the invoice row lock, always in this order:
  -- a retried collect returns its first receipt, never a second one.
  if _idempotency_key is not null then
    perform pg_advisory_xact_lock(
      hashtext('payment:' || _org::text || ':' || _idempotency_key::text));
    -- Full canonical payload fingerprint (BE-G4-02), reference
    -- included; legacy rows fall back to the full comparison below.
    _fingerprint := md5(jsonb_build_object(
      'organization_id', _org, 'invoice_id', _invoice,
      'amount', round(_amount, 2)::text, 'method', coalesce(_method, 'cash'),
      'reference', nullif(btrim(coalesce(_reference, '')), ''),
      'received_on', coalesce(_received_on, current_date))::text);
    select * into _existing from public.student_payments
     where organization_id = _org and idempotency_key = _idempotency_key;
    if _existing.id is not null then
      if _existing.idempotency_fingerprint is not null then
        if _existing.idempotency_fingerprint <> _fingerprint then
          raise exception 'IDEMPOTENCY_KEY_REUSED';
        end if;
      elsif _existing.invoice_id <> _invoice
         or _amount is null or _existing.amount <> _amount
         or _existing.method <> coalesce(_method, 'cash')
         or _existing.reference is distinct from
              nullif(btrim(coalesce(_reference, '')), '')
         or _existing.received_on <> coalesce(_received_on, current_date) then
        raise exception 'IDEMPOTENCY_KEY_REUSED';
      end if;
      return _existing.id;
    end if;
  end if;
  select * into _inv from public.student_invoices where id = _invoice for update;
  perform public.require_finance_feature(_inv.organization_id);
  if _inv.status = 'draft' then raise exception 'INVOICE_NOT_ISSUED'; end if;
  if _inv.status = 'cancelled' then raise exception 'INVOICE_CANCELLED'; end if;
  if _amount is null or _amount <= 0 or _amount > 100000000
     or _method is null
     or _method not in ('cash','bank_transfer','card','cheque','other')
     or _received_on is null or _received_on > current_date
     or char_length(coalesce(_reference, '')) > 120 then
    raise exception 'INVALID_PAYMENT';
  end if;
  if _amount > _inv.balance then raise exception 'PAYMENT_EXCEEDS_BALANCE'; end if;

  insert into public.student_payments (organization_id, branch_id, student_id, invoice_id,
    receipt_number, amount, method, reference, received_on, idempotency_key,
    idempotency_fingerprint, received_by)
  values (_inv.organization_id, _inv.branch_id, _inv.student_id, _invoice,
    public.next_finance_number(_inv.organization_id, 'RCP'),
    _amount, _method, nullif(btrim(coalesce(_reference, '')), ''),
    _received_on, _idempotency_key, _fingerprint, _membership)
  returning id into _payment;

  _remaining := _amount;
  for _inst in
    select * from public.invoice_installments
     where invoice_id = _invoice and status in ('pending','partial')
     order by due_date, seq
     for update
  loop
    exit when _remaining <= 0;
    _take := least(_remaining, _inst.amount - _inst.paid_amount);
    if _take > 0 then
      insert into public.payment_allocations (organization_id, payment_id, installment_id, amount)
      values (_inv.organization_id, _payment, _inst.id, _take);
      _remaining := _remaining - _take;
    end if;
  end loop;
  if _remaining > 0 then raise exception 'PAYMENT_ALLOCATION_FAILED'; end if;
  perform public.refresh_invoice_payments(_invoice);
  return _payment;
end $$;
revoke execute on function public.record_student_payment(
  uuid, numeric, text, text, date, uuid) from public, anon;
grant execute on function public.record_student_payment(
  uuid, numeric, text, text, date, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- BE-G4-06/07
-- The single read rule. Now also: notifications.view in the
-- notification's branch (any scope when branch-less), and the source
-- module feature for event kinds / required permissions, so turning
-- finance/attendance/grades off hides its old snapshots too.
-- Documented exception: invitation_received addressed personally to
-- the caller needs no notifications.view — the invitee may hold no
-- role yet; it carries only the organization name and is settled
-- (expired) as soon as the membership leaves 'invited'.
create or replace function public.notification_visible(_n public.notifications)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  -- V-05: the invited recipient resolves as "me" for exactly their
  -- own invitation_received row: invited membership in an active
  -- organization, bound to the caller by user_id or by the invited
  -- e-mail, with the caller's e-mail confirmed server-side. Every
  -- other branch below still requires notifications.view /
  -- required_permission, which an invited member does not hold.
  with me as (
    select coalesce(
      public.current_membership(_n.organization_id),
      (select m.id
         from public.organization_memberships m
         join public.organizations o on o.id = m.organization_id
        where _n.kind = 'invitation_received'
          and _n.audience = 'user'
          and m.id = _n.recipient_membership_id
          and m.organization_id = _n.organization_id
          and m.status = 'invited'
          and o.status = 'active'
          and public.caller_email_confirmed()
          and (m.user_id = (select auth.uid())
               or (m.user_id is null
                   and lower(m.invite_email)
                       = lower(nullif(auth.jwt()->>'email', ''))))
        limit 1)) as id)
  select coalesce((
    select public.notifications_feature_enabled(_n.organization_id)
      and me.id is not null
      and (_n.expires_at is null or _n.expires_at > now())
      and (
        (_n.kind = 'invitation_received' and _n.audience = 'user'
         and _n.recipient_membership_id = me.id)
        or public.has_permission(
             _n.organization_id, 'notifications.view', _n.branch_id)
        or (_n.branch_id is null
            and public.has_permission_any(
                  _n.organization_id, 'notifications.view')))
      and (
        case
          when _n.kind in ('invoice_issued','invoice_due','invoice_overdue')
            then public.org_feature_enabled(_n.organization_id, 'finance')
          when _n.kind = 'attendance_absence'
            then public.org_feature_enabled(_n.organization_id, 'attendance')
          when _n.kind = 'grades_published'
            then public.org_feature_enabled(_n.organization_id, 'grades')
          when _n.required_permission is not null
               and public.permission_feature(_n.required_permission) is not null
            then public.org_feature_enabled(
                   _n.organization_id,
                   public.permission_feature(_n.required_permission))
          else true
        end)
      and (_n.required_permission is null
           or public.has_permission(_n.organization_id, _n.required_permission, _n.branch_id)
           or (_n.branch_id is null
               and public.has_permission_any(_n.organization_id, _n.required_permission)))
      and case _n.audience
        when 'user' then _n.recipient_membership_id = me.id
        when 'role' then exists (
          select 1 from public.user_roles ur
          where ur.organization_id = _n.organization_id
            and ur.membership_id = me.id
            and ur.role_id = _n.recipient_role_id
            and (_n.branch_id is null
                 or ur.scope_type = 'organization'
                 or (ur.scope_type = 'branch'
                     and ur.branch_id = _n.branch_id)
                 or (_n.branch_id is not null and ur.scope_type = 'department'
                     and exists (select 1 from public.departments d
                                  where d.id = ur.department_id
                                    and d.branch_id = _n.branch_id))))
        when 'branch' then exists (
          select 1 from public.user_branch_access uba
          where uba.organization_id = _n.organization_id
            and uba.membership_id = me.id and uba.branch_id = _n.branch_id)
          or exists (
          select 1 from public.user_roles ur
          where ur.organization_id = _n.organization_id
            and ur.membership_id = me.id
            and (ur.scope_type = 'organization'
                 or (ur.scope_type = 'branch' and ur.branch_id = _n.branch_id)
                 or (ur.scope_type = 'department'
                     and exists (select 1 from public.departments d
                                  where d.id = ur.department_id
                                    and d.branch_id = _n.branch_id))))
        else true
      end
    from me), false)
$$;
revoke execute on function public.notification_visible(public.notifications)
  from public, anon;
grant execute on function public.notification_visible(public.notifications)
  to authenticated, service_role;

-- V-05: the four notification read RPCs resolve the same invited
-- membership as notification_visible, so the invitation alert is
-- listable/countable/markable before acceptance -- and nothing else
-- becomes visible, because notification_visible remains the single
-- read rule for every row they return or touch. Bodies otherwise
-- match the phase-12 / 080000 definitions they replace.
create or replace function public.my_notifications(
  _org uuid, _filter text default 'all',
  _limit integer default 50, _offset integer default 0
) returns table (
  id uuid, organization_id uuid, branch_id uuid, audience text, kind text,
  severity text, title_ar text, title_en text, body_ar text, body_en text,
  entity_type text, entity_id uuid, link_path text,
  read_at timestamptz, archived_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _me uuid;
begin
  _me := coalesce(public.current_membership(_org),
    (select m.id from public.organization_memberships m
       join public.organizations o on o.id = m.organization_id
      where m.organization_id = _org and m.status = 'invited'
        and o.status = 'active'
        and public.caller_email_confirmed()
        and (m.user_id = (select auth.uid())
             or (m.user_id is null
                 and lower(m.invite_email)
                     = lower(nullif(auth.jwt()->>'email', ''))))
      limit 1));
  if _me is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _filter is null or _filter not in ('all','unread','read','archived') then
    raise exception 'INVALID_NOTIFICATION_FILTER';
  end if;
  return query
    select n.id, n.organization_id, n.branch_id, n.audience, n.kind,
           n.severity, n.title_ar, n.title_en, n.body_ar, n.body_en,
           n.entity_type, n.entity_id, n.link_path,
           r.read_at, r.archived_at, n.created_at
      from public.notifications n
      left join public.notification_reads r
        on r.notification_id = n.id and r.membership_id = _me
     where n.organization_id = _org
       and public.notification_visible(n)
       and case _filter
             when 'unread' then r.read_at is null and r.archived_at is null
             when 'read' then r.read_at is not null and r.archived_at is null
             when 'archived' then r.archived_at is not null
             else r.archived_at is null
           end
     order by n.created_at desc, n.id desc
     limit least(greatest(coalesce(_limit, 50), 1), 200)
     offset least(greatest(coalesce(_offset, 0), 0), 10000);
end $$;
revoke execute on function public.my_notifications(uuid, text, integer, integer)
  from public, anon;
grant execute on function public.my_notifications(uuid, text, integer, integer)
  to authenticated, service_role;

create or replace function public.my_unread_notifications(_org uuid)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _me uuid; _n integer;
begin
  _me := coalesce(public.current_membership(_org),
    (select m.id from public.organization_memberships m
       join public.organizations o on o.id = m.organization_id
      where m.organization_id = _org and m.status = 'invited'
        and o.status = 'active'
        and public.caller_email_confirmed()
        and (m.user_id = (select auth.uid())
             or (m.user_id is null
                 and lower(m.invite_email)
                     = lower(nullif(auth.jwt()->>'email', ''))))
      limit 1));
  if _me is null then return 0; end if;
  select count(*) into _n
    from public.notifications n
    left join public.notification_reads r
      on r.notification_id = n.id and r.membership_id = _me
   where n.organization_id = _org
     and public.notification_visible(n)
     and r.read_at is null and r.archived_at is null;
  return _n;
end $$;
revoke execute on function public.my_unread_notifications(uuid)
  from public, anon;
grant execute on function public.my_unread_notifications(uuid)
  to authenticated, service_role;

create or replace function public.set_notification_state(
  _notification uuid, _read boolean, _archived boolean
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _n public.notifications; _me uuid;
begin
  select * into _n from public.notifications where id = _notification;
  if not found or not public.notification_visible(_n) then
    raise exception 'NOTIFICATION_NOT_FOUND';
  end if;
  _me := coalesce(public.current_membership(_n.organization_id),
    (select m.id from public.organization_memberships m
       join public.organizations o on o.id = m.organization_id
      where m.organization_id = _n.organization_id
        and m.status = 'invited'
        and o.status = 'active'
        and public.caller_email_confirmed()
        and (m.user_id = (select auth.uid())
             or (m.user_id is null
                 and lower(m.invite_email)
                     = lower(nullif(auth.jwt()->>'email', ''))))
      limit 1));
  if _me is null then
    raise exception 'NOTIFICATION_NOT_FOUND';
  end if;
  insert into public.notification_reads (
    organization_id, notification_id, membership_id, read_at, archived_at)
  values (_n.organization_id, _notification, _me,
    case when _read then now() end,
    case when _archived then now() end)
  on conflict (notification_id, membership_id) do update set
    read_at = case when _read is null then public.notification_reads.read_at
                   when _read then coalesce(public.notification_reads.read_at, now())
                   else null end,
    archived_at = case when _archived is null then public.notification_reads.archived_at
                       when _archived then coalesce(public.notification_reads.archived_at, now())
                       else null end,
    updated_at = now();
end $$;
revoke execute on function public.set_notification_state(uuid, boolean, boolean)
  from public, anon;
grant execute on function public.set_notification_state(uuid, boolean, boolean)
  to authenticated, service_role;

create or replace function public.mark_all_notifications_read(_org uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _me uuid; _n integer;
begin
  _me := coalesce(public.current_membership(_org),
    (select m.id from public.organization_memberships m
       join public.organizations o on o.id = m.organization_id
      where m.organization_id = _org and m.status = 'invited'
        and o.status = 'active'
        and public.caller_email_confirmed()
        and (m.user_id = (select auth.uid())
             or (m.user_id is null
                 and lower(m.invite_email)
                     = lower(nullif(auth.jwt()->>'email', ''))))
      limit 1));
  if _me is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  insert into public.notification_reads (
    organization_id, notification_id, membership_id, read_at)
  select _org, n.id, _me, now()
    from public.notifications n
    left join public.notification_reads r
      on r.notification_id = n.id and r.membership_id = _me
   where n.organization_id = _org
     and public.notification_visible(n)
     and r.read_at is null and r.archived_at is null
  on conflict (notification_id, membership_id) do update
    set read_at = coalesce(public.notification_reads.read_at, now()),
        updated_at = now();
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.mark_all_notifications_read(uuid)
  from public, anon;
grant execute on function public.mark_all_notifications_read(uuid)
  to authenticated, service_role;

-- Per-kind snapshot lifetime. Event alerts are snapshots of a cause;
-- when the cause is not settled explicitly they still die here
-- instead of staying actionable forever.
create or replace function public.notification_ttl(_kind text) returns interval
language sql immutable set search_path = public, pg_temp as $$
  select case _kind
    when 'invoice_due' then interval '45 days'
    when 'invoice_overdue' then interval '45 days'
    when 'invoice_issued' then interval '90 days'
    when 'attendance_absence' then interval '30 days'
    when 'grades_published' then interval '90 days'
    when 'invitation_received' then interval '30 days'
    when 'invitation_accepted' then interval '30 days'
    when 'announcement' then interval '180 days'
    else interval '90 days'
  end
$$;
revoke execute on function public.notification_ttl(text)
  from public, anon, authenticated;

-- Settle (expire now) the named dedupe keys. Unconditional on the
-- notifications feature: settlement must not resurrect when the
-- feature is switched back on.
create or replace function public.expire_notifications(
  _org uuid, _dedupe_keys text[]
) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.notifications
     set expires_at = least(coalesce(expires_at, now()), now())
   where organization_id = _org and dedupe_key = any (_dedupe_keys)
$$;
revoke execute on function public.expire_notifications(uuid, text[])
  from public, anon, authenticated;

-- Internal emitter: upserts the latest snapshot for a dedupe key
-- (text, severity, audience, expiry) instead of freezing the first
-- one, and reports whether a new row was created so generation
-- counts keep their meaning. Never callable by API users.
create or replace function public.emit_notification_upsert(
  _org uuid, _branch uuid, _audience text, _membership uuid, _role uuid,
  _required_permission text, _kind text, _severity text,
  _title_ar text, _title_en text, _body_ar text, _body_en text,
  _entity_type text, _entity_id uuid, _link_path text, _dedupe_key text
) returns table (id uuid, inserted boolean)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.notifications_feature_enabled(_org) then return; end if;
  return query
    insert into public.notifications (
      organization_id, branch_id, audience, recipient_membership_id,
      recipient_role_id, required_permission, kind, severity,
      title_ar, title_en, body_ar, body_en, entity_type, entity_id,
      link_path, dedupe_key, expires_at, created_by)
    values (_org, _branch, _audience, _membership, _role,
      _required_permission, _kind, _severity,
      _title_ar, _title_en, _body_ar, _body_en, _entity_type, _entity_id,
      _link_path, _dedupe_key,
      now() + public.notification_ttl(_kind),
      public.current_membership(_org))
    on conflict (organization_id, dedupe_key) where dedupe_key is not null
    do update set
      branch_id = excluded.branch_id,
      audience = excluded.audience,
      recipient_membership_id = excluded.recipient_membership_id,
      recipient_role_id = excluded.recipient_role_id,
      required_permission = excluded.required_permission,
      kind = excluded.kind,
      severity = excluded.severity,
      title_ar = excluded.title_ar,
      title_en = excluded.title_en,
      body_ar = excluded.body_ar,
      body_en = excluded.body_en,
      entity_type = excluded.entity_type,
      entity_id = excluded.entity_id,
      link_path = excluded.link_path,
      expires_at = excluded.expires_at,
      updated_at = now()
    returning public.notifications.id, (xmax = 0);
end $$;
revoke execute on function public.emit_notification_upsert(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.emit_notification_upsert(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) to service_role;

create or replace function public.emit_notification(
  _org uuid, _branch uuid, _audience text, _membership uuid, _role uuid,
  _required_permission text, _kind text, _severity text,
  _title_ar text, _title_en text, _body_ar text, _body_en text,
  _entity_type text, _entity_id uuid, _link_path text, _dedupe_key text
) returns uuid
language sql security definer set search_path = public, pg_temp as $$
  select e.id from public.emit_notification_upsert(
    _org, _branch, _audience, _membership, _role, _required_permission,
    _kind, _severity, _title_ar, _title_en, _body_ar, _body_en,
    _entity_type, _entity_id, _link_path, _dedupe_key) e
$$;
revoke execute on function public.emit_notification(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.emit_notification(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) to service_role;

-- Attendance snapshot refresh/settlement for one session, shared by
-- the session-status trigger and the record-correction trigger.
create or replace function public.refresh_attendance_notification(
  _session uuid
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _s public.attendance_sessions%rowtype;
  _absent integer; _late integer; _section text;
begin
  select * into _s from public.attendance_sessions where id = _session;
  if _s.id is null then return; end if;
  if _s.status = 'open' then
    perform public.expire_notifications(_s.organization_id, array[
      'attendance:' || _s.id::text || ':closed',
      'attendance:' || _s.id::text || ':approved']);
    return;
  end if;
  if _s.status = 'approved' then
    perform public.expire_notifications(_s.organization_id, array[
      'attendance:' || _s.id::text || ':closed']);
  end if;
  select count(*) filter (where status = 'absent'),
         count(*) filter (where status = 'late')
    into _absent, _late
    from public.attendance_records where session_id = _s.id;
  if coalesce(_absent, 0) + coalesce(_late, 0) = 0 then
    perform public.expire_notifications(_s.organization_id, array[
      'attendance:' || _s.id::text || ':' || _s.status]);
    return;
  end if;
  select name into _section from public.class_sections
   where id = _s.class_section_id;
  perform public.emit_notification(
    _s.organization_id, _s.branch_id, 'branch', null, null,
    'attendance.view', 'attendance_absence', 'warning',
    'غياب وتأخير في شعبة ' || coalesce(_section, ''),
    'Absence and lateness in section ' || coalesce(_section, ''),
    'غائب: ' || _absent || ' · متأخر: ' || _late
      || ' · التاريخ: ' || _s.session_date::text,
    'Absent: ' || _absent || ' · Late: ' || _late
      || ' · Date: ' || _s.session_date::text,
    'attendance_session', _s.id, '/org/attendance',
    'attendance:' || _s.id::text || ':' || _s.status);
end $$;
revoke execute on function public.refresh_attendance_notification(uuid)
  from public, anon, authenticated;

create or replace function public.notify_attendance_closed() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.status is distinct from new.status then
    perform public.refresh_attendance_notification(new.id);
  end if;
  return new;
end $$;
revoke execute on function public.notify_attendance_closed()
  from public, anon, authenticated;

-- Corrections after close/approval refresh the counts snapshot.
create or replace function public.notify_attendance_record_corrected()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.status is distinct from new.status then
    perform public.refresh_attendance_notification(new.session_id);
  end if;
  return new;
end $$;
revoke execute on function public.notify_attendance_record_corrected()
  from public, anon, authenticated;
create trigger attendance_records_notify_corrected
  after update of status on public.attendance_records
  for each row execute function public.notify_attendance_record_corrected();

-- Invoice snapshot refresh/settlement: partial payment updates the
-- remaining amount; paid/cancelled/draft expires the issued alert
-- and every due/overdue installment alert for the invoice.
create or replace function public.refresh_invoice_notification(
  _invoice uuid
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _inv public.student_invoices%rowtype;
begin
  select * into _inv from public.student_invoices where id = _invoice;
  if _inv.id is null then return; end if;
  if _inv.status in ('issued', 'partially_paid') then
    perform public.emit_notification(
      _inv.organization_id, _inv.branch_id, 'branch', null, null,
      'finance.view', 'invoice_issued', 'info',
      'صدرت فاتورة ' || _inv.invoice_number,
      'Invoice ' || _inv.invoice_number || ' issued',
      'المبلغ المستحق: ' || _inv.balance::text || ' ' || _inv.currency_code
        || coalesce(' · الاستحقاق: ' || _inv.due_date::text, ''),
      'Amount due: ' || _inv.balance::text || ' ' || _inv.currency_code
        || coalesce(' · Due: ' || _inv.due_date::text, ''),
      'student_invoice', _inv.id, '/org/fees',
      'invoice-issued:' || _inv.id::text);
  else
    update public.notifications
       set expires_at = least(coalesce(expires_at, now()), now())
     where organization_id = _inv.organization_id
       and entity_type = 'student_invoice' and entity_id = _inv.id
       and kind in ('invoice_issued', 'invoice_due', 'invoice_overdue');
  end if;
end $$;
revoke execute on function public.refresh_invoice_notification(uuid)
  from public, anon, authenticated;

create or replace function public.notify_invoice_issued() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.refresh_invoice_notification(new.id);
  return new;
end $$;
revoke execute on function public.notify_invoice_issued()
  from public, anon, authenticated;
drop trigger student_invoices_notify on public.student_invoices;
create trigger student_invoices_notify
  after insert or update of status, balance, paid_total, total, due_date
  on public.student_invoices
  for each row execute function public.notify_invoice_issued();

-- Installment settlement: paid/cancelled expires its due/overdue
-- alerts; a partial payment refreshes the remaining amount in place;
-- a due-date move expires the old-date alerts (generation recreates
-- under the new date).
create or replace function public.notify_installment_settled() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _inv public.student_invoices%rowtype;
begin
  if new.status in ('paid', 'cancelled') then
    perform public.expire_notifications(new.organization_id, array[
      'installment:' || new.id::text || ':due:' || new.due_date::text,
      'installment:' || new.id::text || ':overdue:' || new.due_date::text,
      'installment:' || new.id::text || ':due:' || old.due_date::text,
      'installment:' || new.id::text || ':overdue:' || old.due_date::text]);
  elsif old.due_date is distinct from new.due_date then
    perform public.expire_notifications(new.organization_id, array[
      'installment:' || new.id::text || ':due:' || old.due_date::text,
      'installment:' || new.id::text || ':overdue:' || old.due_date::text]);
  elsif old.paid_amount is distinct from new.paid_amount
        or old.amount is distinct from new.amount then
    select * into _inv from public.student_invoices where id = new.invoice_id;
    update public.notifications
       set body_ar = 'المتبقي: ' || (new.amount - new.paid_amount)::text
             || ' ' || _inv.currency_code
             || ' · الاستحقاق: ' || new.due_date::text,
           body_en = 'Remaining: ' || (new.amount - new.paid_amount)::text
             || ' ' || _inv.currency_code
             || ' · Due: ' || new.due_date::text,
           expires_at = now() + public.notification_ttl(kind),
           updated_at = now()
     where organization_id = new.organization_id
       and dedupe_key in (
         'installment:' || new.id::text || ':due:' || new.due_date::text,
         'installment:' || new.id::text || ':overdue:' || new.due_date::text);
  end if;
  return new;
end $$;
revoke execute on function public.notify_installment_settled()
  from public, anon, authenticated;
create trigger invoice_installments_notify_settled
  after update of status, paid_amount, amount, due_date
  on public.invoice_installments
  for each row execute function public.notify_installment_settled();

-- Grades: unpublish/archive settles the published snapshot.
create or replace function public.notify_grades_published() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _subject text; _section text;
begin
  if new.status = 'published' then
    select name into _subject from public.subjects where id = new.subject_id;
    select name into _section from public.class_sections
     where id = new.class_section_id;
    perform public.emit_notification(
      new.organization_id, new.branch_id, 'branch', null, null,
      'grades.view', 'grades_published', 'success',
      'نُشرت نتائج ' || coalesce(_subject, ''),
      'Results published: ' || coalesce(_subject, ''),
      'الشعبة: ' || coalesce(_section, '') || ' · ' || new.title,
      'Section: ' || coalesce(_section, '') || ' · ' || new.title,
      'grade_assessment', new.id, '/org/grades',
      'grades-published:' || new.id::text);
  else
    perform public.expire_notifications(new.organization_id, array[
      'grades-published:' || new.id::text]);
  end if;
  return new;
end $$;
revoke execute on function public.notify_grades_published()
  from public, anon, authenticated;
drop trigger grade_assessments_notify on public.grade_assessments;
create trigger grade_assessments_notify
  after update of status, title, subject_id, class_section_id, branch_id
  on public.grade_assessments
  for each row execute function public.notify_grades_published();

-- Invitations: leaving 'invited' settles the personal alert;
-- acceptance still notifies owner/admin roles.
create or replace function public.notify_membership_invited() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org_name text; _r record;
begin
  select name into _org_name from public.organizations
   where id = new.organization_id;
  if tg_op = 'INSERT' and new.status = 'invited' then
    perform public.emit_notification(
      new.organization_id, null, 'user', new.id, null,
      null, 'invitation_received', 'info',
      'دعوة للانضمام إلى ' || coalesce(_org_name, ''),
      'Invitation to join ' || coalesce(_org_name, ''),
      'لديك دعوة عضوية في هذه المؤسسة. أكّد بريدك ثم اقبل الدعوة للبدء.',
      'You have a membership invitation in this organization. Confirm your email, then accept it to begin.',
      'organization_membership', new.id, '/dashboard',
      'invitation:' || new.id::text);
  elsif tg_op = 'UPDATE' and old.status = 'invited'
        and new.status is distinct from 'invited' then
    perform public.expire_notifications(new.organization_id, array[
      'invitation:' || new.id::text]);
    if new.status = 'active' then
      for _r in select id from public.roles
                 where organization_id = new.organization_id
                   and scope = 'organization' and key in ('owner','admin')
      loop
        perform public.emit_notification(
          new.organization_id, null, 'role', null, _r.id,
          'users.view', 'invitation_accepted', 'success',
          'قُبلت دعوة عضوية',
          'Membership invitation accepted',
          'انضم عضو جديد إلى المؤسسة بعد قبول دعوته.',
          'A new member joined the organization after accepting their invitation.',
          'organization_membership', new.id, '/org/users',
          'invitation-accepted:' || new.id::text || ':' || _r.id::text);
      end loop;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.notify_membership_invited()
  from public, anon, authenticated;

-- Due/overdue generation: organization-timezone date, no LIMIT
-- starvation, serialized per organization, snapshot upsert with
-- due<->overdue transition settlement, and a settlement sweep for
-- alerts whose invoice/installment cause already disappeared.
create or replace function public.generate_due_invoice_notifications(_org uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _created integer := 0; _row record; _emit record;
  _tz text; _today date;
begin
  if not public.has_permission_any(_org, 'finance.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.notifications_feature_enabled(_org)
     or not public.finance_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  -- V-04: never queue behind a running generation for this
  -- organization; a concurrent caller returns 0 and the running
  -- generation (same due window) covers the work.
  if not pg_try_advisory_xact_lock(
       hashtextextended('due-notifications:' || _org::text, 0)) then
    return 0;
  end if;
  select timezone into _tz from public.organizations where id = _org;
  _today := (now() at time zone coalesce(nullif(btrim(_tz), ''), 'Africa/Khartoum'))::date;
  -- Settlement sweep (legacy or trigger-missed causes), scoped to
  -- branches the caller holds finance.view in (V-04): a branch-scoped
  -- caller no longer settles the whole organization's alerts.
  update public.notifications n
     set expires_at = least(coalesce(n.expires_at, now()), now())
   where n.organization_id = _org
     and (public.has_permission(_org, 'finance.view', n.branch_id)
          or (n.branch_id is null
              and public.has_permission_any(_org, 'finance.view')))
     and n.kind in ('invoice_due', 'invoice_overdue')
     and (n.expires_at is null or n.expires_at > now())
     and (
       not exists (select 1 from public.student_invoices i
                    where i.id = n.entity_id
                      and i.organization_id = _org
                      and i.status in ('issued', 'partially_paid'))
       or (n.dedupe_key ~ '^installment:[0-9a-f-]{36}:'
           and not exists (
             select 1 from public.invoice_installments x
              where x.id = split_part(n.dedupe_key, ':', 2)::uuid
                and x.organization_id = _org
                and x.status in ('pending', 'partial'))));
  for _row in
    select x.id as installment_id, x.due_date,
           x.amount - x.paid_amount as remaining,
           i.id as invoice_id, i.invoice_number, i.branch_id,
           i.currency_code
      from public.invoice_installments x
      join public.student_invoices i
        on i.id = x.invoice_id and i.organization_id = x.organization_id
     where x.organization_id = _org
       and x.status in ('pending','partial')
       and x.due_date <= _today + 3
       and x.due_date >= _today - 365
       and i.status in ('issued','partially_paid')
       and public.has_permission(_org, 'finance.view', i.branch_id)
     order by x.due_date, x.id
  loop
    select * into _emit from public.emit_notification_upsert(
      _org, _row.branch_id, 'branch', null, null,
      'finance.view',
      case when _row.due_date < _today
           then 'invoice_overdue' else 'invoice_due' end,
      case when _row.due_date < _today then 'danger' else 'warning' end,
      case when _row.due_date < _today
           then 'قسط متأخر من فاتورة ' || _row.invoice_number
           else 'قسط مستحق قريباً من فاتورة ' || _row.invoice_number end,
      case when _row.due_date < _today
           then 'Overdue installment on invoice ' || _row.invoice_number
           else 'Installment due soon on invoice ' || _row.invoice_number end,
      'المتبقي: ' || _row.remaining::text || ' ' || _row.currency_code
        || ' · الاستحقاق: ' || _row.due_date::text,
      'Remaining: ' || _row.remaining::text || ' ' || _row.currency_code
        || ' · Due: ' || _row.due_date::text,
      'student_invoice', _row.invoice_id, '/org/fees',
      'installment:' || _row.installment_id::text || ':'
        || (case when _row.due_date < _today then 'overdue' else 'due' end)
        || ':' || _row.due_date::text);
    if _emit.inserted then _created := _created + 1; end if;
    -- The opposite due/overdue snapshot for the same installment is
    -- superseded by the one just refreshed.
    perform public.expire_notifications(_org, array[
      'installment:' || _row.installment_id::text || ':'
        || (case when _row.due_date < _today then 'due' else 'overdue' end)
        || ':' || _row.due_date::text]);
  end loop;
  return _created;
end $$;
revoke execute on function public.generate_due_invoice_notifications(uuid)
  from public, anon;
grant execute on function public.generate_due_invoice_notifications(uuid)
  to authenticated, service_role;

-- Backfill settlement + expiry for snapshots written before this
-- migration (they all carry expires_at null and frozen text).
update public.notifications n
   set expires_at = least(coalesce(n.expires_at, now()), now())
 where n.kind in ('invoice_issued', 'invoice_due', 'invoice_overdue')
   and not exists (select 1 from public.student_invoices i
                    where i.id = n.entity_id
                      and i.organization_id = n.organization_id
                      and i.status in ('issued', 'partially_paid'));
update public.notifications n
   set expires_at = least(coalesce(n.expires_at, now()), now())
 where n.kind in ('invoice_due', 'invoice_overdue')
   and n.dedupe_key ~ '^installment:[0-9a-f-]{36}:'
   and not exists (select 1 from public.invoice_installments x
                    where x.id = split_part(n.dedupe_key, ':', 2)::uuid
                      and x.organization_id = n.organization_id
                      and x.status in ('pending', 'partial'));
update public.notifications n
   set expires_at = least(coalesce(n.expires_at, now()), now())
 where n.kind = 'attendance_absence'
   and not exists (select 1 from public.attendance_sessions s
                    where s.id = n.entity_id
                      and s.organization_id = n.organization_id
                      and s.status in ('closed', 'approved')
                      and n.dedupe_key
                          = 'attendance:' || s.id::text || ':' || s.status);
update public.notifications n
   set expires_at = least(coalesce(n.expires_at, now()), now())
 where n.kind = 'grades_published'
   and not exists (select 1 from public.grade_assessments g
                    where g.id = n.entity_id
                      and g.organization_id = n.organization_id
                      and g.status = 'published');
update public.notifications n
   set expires_at = least(coalesce(n.expires_at, now()), now())
 where n.kind = 'invitation_received'
   and not exists (select 1 from public.organization_memberships m
                    where m.id = n.recipient_membership_id
                      and m.organization_id = n.organization_id
                      and m.status = 'invited');
update public.notifications
   set expires_at = created_at + public.notification_ttl(kind)
 where expires_at is null;

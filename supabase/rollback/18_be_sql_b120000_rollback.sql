-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · be120000 · Team-150 BE SQL B
-- Reverts migration 20261224120000 by restoring the exact
-- pre-120000 definitions (my_permissions without denied_branch_ids,
-- per-period timetable lock without the overlap trigger,
-- set_fee_item_status, create_student_invoice,
-- record_student_payment, notification_visible, the four
-- notification read RPCs, emit_notification,
-- the four event trigger functions and
-- generate_due_invoice_notifications), dropping the settlement
-- helpers/triggers and the idempotency fingerprint columns.
-- Numbered 18 anticipating BE SQL A (110000) as rollback 17; if A
-- does not land, renumber the file only (marker/confirm unchanged).
-- NOT a casual down-migration: after real data exists, recovery is
-- a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order: roll back
-- any later migration first. Clients built for denied_branch_ids
-- must be rolled back with this script.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'be120000';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_TEAM150_BE_SQL_B_FINDINGS';
-- Dropping stored idempotency fingerprints additionally refuses
-- without:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
-- This rollback reopens BE-G1-05, BE-G3-05, BE-G4-01, BE-G4-02,
-- BE-G4-06 and BE-G4-07; never expose the result to users.
-- Notification expiry/settlement state written by 120000 is NOT
-- un-settled (settled snapshots stay expired under the old
-- visibility rule); only definitions and fingerprint columns go.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224120000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text; _fingerprints bigint;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'be120000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''be120000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_TEAM150_BE_SQL_B_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224120000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
  select (select count(*) from public.student_invoices
           where idempotency_fingerprint is not null)
       + (select count(*) from public.student_payments
           where idempotency_fingerprint is not null)
    into _fingerprints;
  if _fingerprints > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % stored idempotency fingerprint(s) would be dropped; export first and set madrasti.rollback_allow_data_loss explicitly (see header)', _fingerprints;
  end if;
end $$;

drop trigger if exists timetable_entries_no_clock_overlap
  on public.timetable_entries;
drop trigger if exists attendance_records_notify_corrected
  on public.attendance_records;
drop trigger if exists invoice_installments_notify_settled
  on public.invoice_installments;
drop trigger if exists student_invoices_notify on public.student_invoices;
create trigger student_invoices_notify
  after insert or update of status on public.student_invoices
  for each row execute function public.notify_invoice_issued();
drop trigger if exists grade_assessments_notify on public.grade_assessments;
create trigger grade_assessments_notify
  after update of status on public.grade_assessments
  for each row execute function public.notify_grades_published();

drop function if exists public.my_permissions(uuid);
create or replace function public.my_permissions(_org uuid)
returns table (permission_key text, org_wide boolean, branch_ids uuid[])
language sql stable security definer set search_path = public, pg_temp as $$
  select p.key,
         public.has_permission(_org, p.key),
         coalesce((select array_agg(b.id) from public.branches b
                   where b.organization_id = _org and public.has_permission(_org, p.key, b.id)), '{}'::uuid[])
  from public.permissions p
  where p.scope = 'organization' and public.has_permission_any(_org, p.key)
$$;
revoke execute on function public.my_permissions(uuid) from public, anon;
grant execute on function public.my_permissions(uuid)
  to authenticated, service_role;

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
revoke execute on function public.save_timetable_entry(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, time, time, text)
  from public, anon;
grant execute on function public.save_timetable_entry(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, time, time, text)
  to authenticated, service_role;

create or replace function public.set_fee_item_status(_item uuid, _status text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _i public.fee_items%rowtype;
begin
  select * into _i from public.fee_items where id = _item for update;
  if _i.id is null then raise exception 'FEE_ITEM_NOT_FOUND'; end if;
  if not public.has_permission(_i.organization_id, 'finance.manage', _i.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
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
  if _s.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
  select status into _year_status from public.academic_years
   where id = _year and organization_id = _org;
  if _year_status is null then raise exception 'ACADEMIC_YEAR_NOT_FOUND'; end if;
  if _year_status in ('closed','archived') then raise exception 'ACADEMIC_YEAR_CLOSED'; end if;
  if not exists (select 1 from public.branches b
                  where b.id = _s.branch_id and b.organization_id = _org
                    and b.status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _term is not null then
    if not exists (select 1 from public.academic_terms
        where id = _term and organization_id = _org and academic_year_id = _year) then
      raise exception 'TERM_YEAR_MISMATCH';
    end if;
    if exists (select 1 from public.academic_terms
        where id = _term and organization_id = _org
          and status in ('closed', 'archived')) then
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

  if _idempotency_key is not null then
    select * into _existing from public.student_invoices
     where organization_id = _org and idempotency_key = _idempotency_key;
    if _existing.id is not null then
      if _existing.student_id <> _student
         or _existing.academic_year_id <> _year
         or _existing.academic_term_id is distinct from _term
         or _existing.subtotal <> _subtotal
         or _existing.discount_total <> _discount
         or _existing.total <> _total then
        raise exception 'IDEMPOTENCY_KEY_REUSED';
      end if;
      return _existing.id;
    end if;
  end if;

  insert into public.student_invoices (organization_id, branch_id, student_id,
    academic_year_id, academic_term_id, invoice_number, status, currency_code,
    subtotal, discount_total, total, paid_total, balance, issued_on, due_date,
    notes, idempotency_key, created_by)
  values (_org, _s.branch_id, _student, _year, _term,
    public.next_finance_number(_org, 'INV'),
    case when not _issue then 'draft'
         when _total = 0 then 'paid'
         else 'issued' end, _currency,
    _subtotal, _discount, _total, 0, _total,
    case when _issue then current_date else null end, _first_due,
    nullif(btrim(coalesce(_notes, '')), ''), _idempotency_key, _membership)
  returning id into _invoice;

  for _i in 1 .. array_length(_line_descs, 1) loop
    insert into public.invoice_lines (organization_id, invoice_id, fee_item_id,
      description, quantity, unit_amount, amount)
    values (_org, _invoice, _line_fee_ids[_i],
      _line_descs[_i], _line_qtys[_i], _line_units[_i],
      round(_line_qtys[_i] * _line_units[_i], 2));
  end loop;

  _cents := round(_total * 100)::bigint;
  _base := _cents / _installments;
  _remainder := (_cents % _installments)::integer;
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
    select * into _existing from public.student_payments
     where organization_id = _org and idempotency_key = _idempotency_key;
    if _existing.id is not null then
      if _existing.invoice_id <> _invoice
         or _amount is null or _existing.amount <> _amount
         or _existing.method <> coalesce(_method, 'cash')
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
    receipt_number, amount, method, reference, received_on, idempotency_key, received_by)
  values (_inv.organization_id, _inv.branch_id, _inv.student_id, _invoice,
    public.next_finance_number(_inv.organization_id, 'RCP'),
    _amount, _method, nullif(btrim(coalesce(_reference, '')), ''),
    _received_on, _idempotency_key, _membership)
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

alter table public.student_invoices
  drop column if exists idempotency_fingerprint;
alter table public.student_payments
  drop column if exists idempotency_fingerprint;

create or replace function public.notification_visible(_n public.notifications)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select public.current_membership(_n.organization_id) as id)
  select coalesce((
    select public.notifications_feature_enabled(_n.organization_id)
      and me.id is not null
      and (_n.expires_at is null or _n.expires_at > now())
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


-- V-05 read RPCs restored to their pre-120000 definitions
-- (my_notifications from 080000, the rest from phase 12).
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
  _me := public.current_membership(_org);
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

create or replace function public.my_unread_notifications(_org uuid)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _me uuid; _n integer;
begin
  _me := public.current_membership(_org);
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
  _me := public.current_membership(_n.organization_id);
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

create or replace function public.mark_all_notifications_read(_org uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _me uuid; _n integer;
begin
  _me := public.current_membership(_org);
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

revoke execute on function public.my_notifications(uuid, text, integer, integer)
  from public, anon;
grant execute on function public.my_notifications(uuid, text, integer, integer)
  to authenticated, service_role;
revoke execute on function public.my_unread_notifications(uuid)
  from public, anon;
grant execute on function public.my_unread_notifications(uuid)
  to authenticated, service_role;
revoke execute on function public.set_notification_state(uuid, boolean, boolean)
  from public, anon;
grant execute on function public.set_notification_state(uuid, boolean, boolean)
  to authenticated, service_role;
revoke execute on function public.mark_all_notifications_read(uuid)
  from public, anon;
grant execute on function public.mark_all_notifications_read(uuid)
  to authenticated, service_role;

create or replace function public.emit_notification(
  _org uuid, _branch uuid, _audience text, _membership uuid, _role uuid,
  _required_permission text, _kind text, _severity text,
  _title_ar text, _title_en text, _body_ar text, _body_en text,
  _entity_type text, _entity_id uuid, _link_path text, _dedupe_key text
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if not public.notifications_feature_enabled(_org) then return null; end if;
  insert into public.notifications (
    organization_id, branch_id, audience, recipient_membership_id,
    recipient_role_id, required_permission, kind, severity,
    title_ar, title_en, body_ar, body_en, entity_type, entity_id,
    link_path, dedupe_key, created_by)
  values (_org, _branch, _audience, _membership, _role,
    _required_permission, _kind, _severity,
    _title_ar, _title_en, _body_ar, _body_en, _entity_type, _entity_id,
    _link_path, _dedupe_key, public.current_membership(_org))
  on conflict (organization_id, dedupe_key) where dedupe_key is not null
  do nothing
  returning id into _id;
  return _id;
end $$;
revoke execute on function public.emit_notification(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.emit_notification(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) to service_role;

create or replace function public.notify_attendance_closed() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _absent integer; _late integer; _section text;
begin
  if new.status in ('closed','approved') and old.status is distinct from new.status then
    select count(*) filter (where status = 'absent'),
           count(*) filter (where status = 'late')
      into _absent, _late
      from public.attendance_records where session_id = new.id;
    if coalesce(_absent, 0) + coalesce(_late, 0) > 0 then
      select name into _section from public.class_sections where id = new.class_section_id;
      perform public.emit_notification(
        new.organization_id, new.branch_id, 'branch', null, null,
        'attendance.view', 'attendance_absence', 'warning',
        'غياب وتأخير في شعبة ' || coalesce(_section, ''),
        'Absence and lateness in section ' || coalesce(_section, ''),
        'غائب: ' || _absent || ' · متأخر: ' || _late || ' · التاريخ: ' || new.session_date::text,
        'Absent: ' || _absent || ' · Late: ' || _late || ' · Date: ' || new.session_date::text,
        'attendance_session', new.id, '/org/attendance',
        'attendance:' || new.id::text || ':' || new.status);
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.notify_attendance_closed()
  from public, anon, authenticated;

create or replace function public.notify_invoice_issued() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'issued'
     and (tg_op = 'INSERT' or old.status is distinct from 'issued') then
    perform public.emit_notification(
      new.organization_id, new.branch_id, 'branch', null, null,
      'finance.view', 'invoice_issued', 'info',
      'صدرت فاتورة ' || new.invoice_number,
      'Invoice ' || new.invoice_number || ' issued',
      'المبلغ المستحق: ' || new.balance::text || ' ' || new.currency_code
        || coalesce(' · الاستحقاق: ' || new.due_date::text, ''),
      'Amount due: ' || new.balance::text || ' ' || new.currency_code
        || coalesce(' · Due: ' || new.due_date::text, ''),
      'student_invoice', new.id, '/org/fees',
      'invoice-issued:' || new.id::text);
  end if;
  return new;
end $$;
revoke execute on function public.notify_invoice_issued()
  from public, anon, authenticated;

create or replace function public.notify_grades_published() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _subject text; _section text;
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    select name into _subject from public.subjects where id = new.subject_id;
    select name into _section from public.class_sections where id = new.class_section_id;
    perform public.emit_notification(
      new.organization_id, new.branch_id, 'branch', null, null,
      'grades.view', 'grades_published', 'success',
      'نُشرت نتائج ' || coalesce(_subject, ''),
      'Results published: ' || coalesce(_subject, ''),
      'الشعبة: ' || coalesce(_section, '') || ' · ' || new.title,
      'Section: ' || coalesce(_section, '') || ' · ' || new.title,
      'grade_assessment', new.id, '/org/grades',
      'grades-published:' || new.id::text);
  end if;
  return new;
end $$;
revoke execute on function public.notify_grades_published()
  from public, anon, authenticated;

create or replace function public.notify_membership_invited() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org_name text; _r record;
begin
  select name into _org_name from public.organizations where id = new.organization_id;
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
  elsif tg_op = 'UPDATE' and old.status = 'invited' and new.status = 'active' then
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
  return new;
end $$;
revoke execute on function public.notify_membership_invited()
  from public, anon, authenticated;

create or replace function public.generate_due_invoice_notifications(_org uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _created integer := 0; _row record; _id uuid;
begin
  if not public.has_permission_any(_org, 'finance.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.notifications_feature_enabled(_org)
     or not public.finance_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  for _row in
    select x.id as installment_id, x.due_date, x.amount - x.paid_amount as remaining,
           i.id as invoice_id, i.invoice_number, i.branch_id, i.currency_code
      from public.invoice_installments x
      join public.student_invoices i
        on i.id = x.invoice_id and i.organization_id = x.organization_id
     where x.organization_id = _org
       and x.status in ('pending','partial')
       and x.due_date <= current_date + 3
       and x.due_date >= current_date - 365
       and i.status in ('issued','partially_paid')
       and public.has_permission(_org, 'finance.view', i.branch_id)
     order by x.due_date
     limit 500
  loop
    _id := public.emit_notification(
      _org, _row.branch_id, 'branch', null, null,
      'finance.view',
      case when _row.due_date < current_date then 'invoice_overdue' else 'invoice_due' end,
      case when _row.due_date < current_date then 'danger' else 'warning' end,
      case when _row.due_date < current_date
           then 'قسط متأخر من فاتورة ' || _row.invoice_number
           else 'قسط مستحق قريباً من فاتورة ' || _row.invoice_number end,
      case when _row.due_date < current_date
           then 'Overdue installment on invoice ' || _row.invoice_number
           else 'Installment due soon on invoice ' || _row.invoice_number end,
      'المتبقي: ' || _row.remaining::text || ' ' || _row.currency_code
        || ' · الاستحقاق: ' || _row.due_date::text,
      'Remaining: ' || _row.remaining::text || ' ' || _row.currency_code
        || ' · Due: ' || _row.due_date::text,
      'student_invoice', _row.invoice_id, '/org/fees',
      'installment:' || _row.installment_id::text || ':'
        || (case when _row.due_date < current_date then 'overdue' else 'due' end)
        || ':' || _row.due_date::text);
    if _id is not null then _created := _created + 1; end if;
  end loop;
  return _created;
end $$;
revoke execute on function public.generate_due_invoice_notifications(uuid)
  from public, anon;
grant execute on function public.generate_due_invoice_notifications(uuid)
  to authenticated, service_role;

drop function if exists public.notify_attendance_record_corrected();
drop function if exists public.notify_installment_settled();
drop function if exists public.refresh_attendance_notification(uuid);
drop function if exists public.refresh_invoice_notification(uuid);
drop function if exists public.emit_notification_upsert(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text);
drop function if exists public.expire_notifications(uuid, text[]);
drop function if exists public.notification_ttl(text);
drop function if exists public.timetable_no_clock_overlap();

commit;

select 'ROLLBACK_BE120000_OK' as rollback_marker;

-- F3/F4/F5 corrective (2026-12-24, vuln gate on wave-merge/PR #76;
-- F1/F2 closed in PR #77, these three remained). Re-proved on the
-- PR #80 head tree against a throwaway local Postgres before fixing:
--   F3 broadcast rate-limit race: send_notification counted the
--      sender's last-hour announcements and inserted with no
--      serialization, so two concurrent sends at 29 both counted 29
--      (the other's row uncommitted) and both landed (31 > cap 30).
--      Now count+insert serialize per (org, sender) on an advisory
--      transaction lock; the loser recounts after commit.
--   F4 grade-scoped fee item billed without enrollment proof:
--      create_student_invoice only refused a student enrolled in a
--      *different* grade, so a student with no enrollment this year
--      (or applied/withdrawn) was billed any grade's fee. Now a
--      grade-scoped item requires an enrolled enrollment in that
--      exact grade in the invoice year. Validated lines are also
--      cached, so the insert loop bills exactly what was validated
--      instead of re-reading a possibly repriced catalog row.
--   F5 pre-delta UUID existence oracle in the finance RPCs:
--      record_student_payment answered FORBIDDEN for a real invoice
--      in another organization and INVOICE_NOT_FOUND for an invented
--      id; the same pattern leaked student/fee-item/discount ids
--      across branch scope. Inaccessible ids now answer exactly
--      like invented ones (the *_NOT_FOUND code, already localized).
-- Local only until push/GO: the 15 prior migrations are live, this
-- one is not applied live by this change.

create or replace function public.send_notification(
  _org uuid, _audience text, _branch uuid, _membership uuid, _role uuid,
  _title_ar text, _title_en text, _body_ar text, _body_en text,
  _severity text default 'info', _link_path text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid; _sender uuid := public.current_membership(_org);
begin
  if _audience is null
     or _audience not in ('user','role','branch','organization') then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if _severity is null
     or _severity not in ('info','success','warning','danger') then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if char_length(btrim(coalesce(_title_ar, ''))) not between 2 and 160
     or char_length(btrim(coalesce(_title_en, ''))) not between 2 and 160
     or char_length(coalesce(_body_ar, '')) > 600
     or char_length(coalesce(_body_en, '')) > 600 then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if _link_path is not null
     and _link_path !~ '^/(org|dashboard)(/[a-z0-9/_-]*)?$' then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if _audience = 'branch' then
    -- Permission before branch existence (F-fix in 080000): a caller
    -- without branch scope must not learn whether the branch exists.
    if _branch is not null
       and not public.has_permission(_org, 'notifications.send', _branch) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if _branch is null or not exists (
      select 1 from public.branches
       where id = _branch and organization_id = _org and status = 'active') then
      raise exception 'BRANCH_NOT_FOUND';
    end if;
  else
    if not public.has_permission(_org, 'notifications.send') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    _branch := null;
  end if;
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _audience = 'user' and not exists (
    select 1 from public.organization_memberships
     where id = _membership and organization_id = _org and status = 'active') then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  if _audience = 'role' and not exists (
    select 1 from public.roles
     where id = _role and organization_id = _org and scope = 'organization') then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  -- An announcement nobody can receive is a silent failure, not a send.
  if _audience = 'role' and not exists (
    select 1 from public.user_roles ur
      join public.organization_memberships m
        on m.id = ur.membership_id and m.organization_id = _org
       and m.status = 'active'
     where ur.organization_id = _org and ur.role_id = _role) then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  if _audience = 'branch' and not exists (
    select 1 from public.organization_memberships m
     where m.organization_id = _org and m.status = 'active'
       and (exists (select 1 from public.user_branch_access uba
                     where uba.organization_id = _org
                       and uba.membership_id = m.id
                       and uba.branch_id = _branch)
            or exists (select 1 from public.user_roles ur
                        where ur.organization_id = _org
                          and ur.membership_id = m.id
                          and (ur.scope_type = 'organization'
                               or (ur.scope_type = 'branch'
                                   and ur.branch_id = _branch)
                               or (ur.scope_type = 'department'
                                   and exists (
                                     select 1 from public.departments d
                                      where d.id = ur.department_id
                                        and d.branch_id = _branch)))))) then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  -- Broadcast rate limit: 30 announcements per sender per hour per
  -- org. Serialize count+insert per (org, sender) on an advisory
  -- transaction lock: without it two concurrent sends both count 29
  -- (the other's insert is still uncommitted) and both land, so the
  -- cap is advisory only. The lock is held to commit, so the loser
  -- recounts after the winner's row is visible.
  perform pg_advisory_xact_lock(
    hashtextextended('announcement-rate:' || _org::text || ':' || _sender::text, 0));
  if (select count(*) from public.notifications n
       where n.organization_id = _org and n.kind = 'announcement'
         and n.created_by = _sender
         and n.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'NOTIFICATION_RATE_LIMITED';
  end if;
  _id := public.emit_notification(
    _org, _branch, _audience,
    case when _audience = 'user' then _membership end,
    case when _audience = 'role' then _role end,
    null, 'announcement', _severity,
    btrim(_title_ar), btrim(_title_en),
    nullif(btrim(coalesce(_body_ar, '')), ''),
    nullif(btrim(coalesce(_body_en, '')), ''),
    null, null, _link_path, null);
  return _id;
end $$;
revoke execute on function public.send_notification(uuid, text, uuid, uuid, uuid, text, text, text, text, text, text)
  from public, anon;
grant execute on function public.send_notification(uuid, text, uuid, uuid, uuid, text, text, text, text, text, text)
  to authenticated, service_role;

create or replace function public.save_fee_item(
  _org uuid, _id uuid, _branch uuid, _grade_level uuid, _year uuid,
  _name text, _code text, _category text, _amount numeric
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _item uuid; _existing public.fee_items%rowtype;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.has_permission(_org, 'finance.manage', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_org);
  if _id is not null then
    select * into _existing from public.fee_items
     where id = _id and organization_id = _org for update;
    if _existing.id is null or _existing.status = 'archived' then
      raise exception 'FEE_ITEM_NOT_FOUND';
    end if;
    -- No UUID oracle: an item in a branch the caller cannot manage
    -- answers exactly like an invented or archived id.
    if not public.has_permission(_org, 'finance.manage', _existing.branch_id) then
      raise exception 'FEE_ITEM_NOT_FOUND';
    end if;
  end if;
  if char_length(btrim(coalesce(_name, ''))) not between 1 and 120
     or coalesce(_code, '') !~ '^[A-Za-z0-9_-]{1,30}$'
     or _category is null
     or _category not in ('tuition','registration','transport','books','exam','activity','other')
     or _amount is null or _amount <> round(_amount, 2)
     or _amount <= 0 or _amount > 100000000 then
    raise exception 'INVALID_FEE_ITEM';
  end if;
  if _branch is not null and not exists (select 1 from public.branches
      where id = _branch and organization_id = _org and status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _grade_level is not null and not exists (select 1 from public.grade_levels
      where id = _grade_level and organization_id = _org) then
    raise exception 'GRADE_LEVEL_NOT_FOUND';
  end if;
  if _year is not null and not exists (select 1 from public.academic_years
      where id = _year and organization_id = _org) then
    raise exception 'ACADEMIC_YEAR_NOT_FOUND';
  end if;
  if _id is null then
    insert into public.fee_items (organization_id, branch_id, grade_level_id, academic_year_id,
      name, code, category, amount, created_by)
    values (_org, _branch, _grade_level, _year, btrim(_name), upper(btrim(_code)),
      _category, _amount, _membership)
    returning id into _item;
  else
    update public.fee_items
       set branch_id = _branch, grade_level_id = _grade_level, academic_year_id = _year,
           name = btrim(_name), code = upper(btrim(_code)), category = _category,
           amount = _amount
     where id = _id and organization_id = _org and status <> 'archived'
    returning id into _item;
    if _item is null then raise exception 'FEE_ITEM_NOT_FOUND'; end if;
  end if;
  return _item;
exception when unique_violation then
  raise exception 'FEE_CODE_TAKEN';
end $$;
revoke execute on function public.save_fee_item(uuid, uuid, uuid, uuid, uuid, text, text, text, numeric) from public, anon;
grant execute on function public.save_fee_item(uuid, uuid, uuid, uuid, uuid, text, text, text, numeric) to authenticated, service_role;

create or replace function public.save_student_discount(
  _org uuid, _id uuid, _student uuid, _year uuid,
  _kind text, _value numeric, _reason text
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _s public.students%rowtype; _d uuid;
  _existing public.student_discounts%rowtype;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _s from public.students where id = _student and organization_id = _org;
  -- No UUID oracle: a student in a branch the caller cannot manage
  -- answers exactly like an invented or foreign-organization id.
  if _s.id is null
     or not public.has_permission(_org, 'finance.manage', _s.branch_id) then
    raise exception 'STUDENT_NOT_FOUND';
  end if;
  perform public.require_finance_feature(_org);
  if _id is not null then
    select * into _existing from public.student_discounts
     where id = _id and organization_id = _org for update;
    if _existing.id is null or _existing.status = 'archived'
       or _existing.student_id <> _student then
      raise exception 'DISCOUNT_NOT_FOUND';
    end if;
    if not public.has_permission(_org, 'finance.manage', _existing.branch_id) then
      raise exception 'DISCOUNT_NOT_FOUND';
    end if;
  end if;
  if _s.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
  if _kind is null or _kind not in ('percent','fixed') or _value is null
     or _value <> round(_value, 2) or _value <= 0
     or (_kind = 'percent' and _value > 100)
     or (_kind = 'fixed' and _value > 100000000)
     or char_length(btrim(coalesce(_reason, ''))) not between 1 and 300 then
    raise exception 'INVALID_DISCOUNT';
  end if;
  if _year is not null and not exists (select 1 from public.academic_years
      where id = _year and organization_id = _org) then
    raise exception 'ACADEMIC_YEAR_NOT_FOUND';
  end if;
  if _id is null then
    insert into public.student_discounts (organization_id, branch_id, student_id,
      academic_year_id, kind, value, reason, created_by)
    values (_org, _s.branch_id, _student, _year, _kind, _value, btrim(_reason), _membership)
    returning id into _d;
  else
    update public.student_discounts
       set branch_id = _s.branch_id, academic_year_id = _year, kind = _kind,
           value = _value, reason = btrim(_reason)
     where id = _id and organization_id = _org and student_id = _student and status <> 'archived'
    returning id into _d;
    if _d is null then raise exception 'DISCOUNT_NOT_FOUND'; end if;
  end if;
  return _d;
end $$;
revoke execute on function public.save_student_discount(uuid, uuid, uuid, uuid, text, numeric, text) from public, anon;
grant execute on function public.save_student_discount(uuid, uuid, uuid, uuid, text, numeric, text) to authenticated, service_role;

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
revoke execute on function public.create_student_invoice(uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid) from public, anon;
grant execute on function public.create_student_invoice(uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid) to authenticated, service_role;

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
revoke execute on function public.record_student_payment(uuid, numeric, text, text, date, uuid) from public, anon;
grant execute on function public.record_student_payment(uuid, numeric, text, text, date, uuid) to authenticated, service_role;

-- =====================================================================
-- MADRASTI · Phase 11 · Fees, finance and invoices
-- Fee items, student discounts/scholarships, student invoices with
-- installment schedules, payments with receipts allocated FIFO to
-- installments, balances and arrears, and audited cancel/void.
-- Money is numeric(14,2) in the organization's currency (snapshotted
-- on each invoice). Writes go through security-definer RPCs only;
-- authenticated users get SELECT under RLS. Tenant isolation follows
-- phases 01/07-10: organization_id everywhere, composite foreign
-- keys, RBAC with branch scope. Invoice and receipt numbers are
-- sequential per organization from a monotonic counter row.
-- Re-founded on int10 (phase-09/10 pattern) with the clean-review
-- agent-7 finance slice folded in where it does not conflict:
-- idempotency keys for invoice/payment submits, row/advisory locks,
-- cent-exact installments, sub-cent rejection, monotonic numbering.
-- The finance feature must be enabled for the tenant (reads and
-- writes stop when it is off), the seeded plans carry the feature and
-- existing tenants are seeded conditionally on their current plan,
-- create_organization stays package-gated, default privileges are
-- revoked before the read-only grant, actor columns reference
-- memberships, and cancel/void separation of duties applies whenever
-- another finance.correct holder exists (sole manager never wedged).
-- Agent-7's global plan-sync triggers/policies and plan distribution
-- are NOT taken: they conflict with the int9/int10 package pattern.
-- =====================================================================

-- ---------------------------------------------------------------- permissions
insert into public.permissions (key, module, scope, name_ar, name_en, sort_order) values
  ('finance.view','finance','organization','عرض الرسوم والمالية','View fees and finance',180),
  ('finance.manage','finance','organization','إدارة بنود الرسوم والخصومات','Manage fee items and discounts',181),
  ('finance.invoice','finance','organization','إصدار الفواتير','Issue invoices',182),
  ('finance.collect','finance','organization','تحصيل الدفعات','Collect payments',183),
  ('finance.correct','finance','organization','إلغاء الفواتير وإبطال الدفعات','Cancel invoices and void payments',184)
on conflict (key) do nothing;

insert into public.platform_features (key, name_ar, name_en, is_core, is_available, sort_order)
values ('finance','الرسوم والمالية','Fees and finance',false,true,16)
on conflict (key) do update set is_available = true;


-- Package gate (phase-08/09/10 pattern): the seeded plans carry the
-- school modules, finance included, so the phase-06 guard
-- (FEATURE_NOT_IN_PLAN) accepts the seed below and create_organization
-- can enable finance on a seeded plan. Custom plans are untouched.
update public.subscription_plans
   set features = features || '["finance"]'::jsonb
 where code in ('starter', 'growth', 'enterprise')
   and not (features ? 'finance');
-- Existing tenants: enabled only when their current plan includes it;
-- others get a disabled row they can enable after upgrading.
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, 'finance', exists (
    select 1 from public.subscriptions sub
    join public.subscription_plans p on p.id = sub.plan_id
    where sub.organization_id = o.id
      and sub.status in ('trialing', 'active', 'past_due')
      and sub.period_end >= current_date
      and p.features ? 'finance')
  from public.organizations o
on conflict (organization_id, feature_key) do nothing;

-- ---------------------------------------------------------------- global plan sync
-- Entitlement follows the current subscription plan for every module,
-- not only finance (clean-review agent7, rebased on the unified
-- int9-int11 pattern): seeded plans carry every school module and
-- custom plans are untouched, so no plan distribution changes here.
-- Sync is disable-only for existing rows: a module the plan no longer
-- includes is switched off, a missing switch is created at its
-- entitlement value, and a module an owner deliberately switched off
-- stays off across subscription/plan edits. The phase-06 guard
-- (FEATURE_NOT_IN_PLAN) remains the authority against self-activation,
-- so no organization_features policy change is needed.
create or replace function public.plan_allows_feature(_org uuid, _key text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.platform_features f
     where f.key = _key and f.is_available
       and (f.is_core or exists (
         select 1 from public.subscriptions s
         join public.subscription_plans p on p.id = s.plan_id
          where s.organization_id = _org
            and s.status in ('trialing','active','past_due')
            and s.period_end >= current_date
            and p.features ? _key)))
$$;
revoke execute on function public.plan_allows_feature(uuid, text) from public, anon;
grant execute on function public.plan_allows_feature(uuid, text) to authenticated, service_role;

create or replace function public.sync_organization_features(_org uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, public.plan_allows_feature(_org, f.key)
    from public.platform_features f where f.is_available
  on conflict (organization_id, feature_key) do nothing;
  update public.organization_features ofeat
     set enabled = false, updated_at = now()
   where ofeat.organization_id = _org and ofeat.enabled
     and not public.plan_allows_feature(_org, ofeat.feature_key);
end $$;
revoke execute on function public.sync_organization_features(uuid)
  from public, anon, authenticated;

create or replace function public.sync_features_on_subscription() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_organization_features(coalesce(new.organization_id, old.organization_id));
  return null;
end $$;
revoke execute on function public.sync_features_on_subscription()
  from public, anon, authenticated;
create trigger subscriptions_sync_features
  after insert or update of plan_id, status, period_end or delete on public.subscriptions
  for each row execute function public.sync_features_on_subscription();

create or replace function public.sync_features_on_plan() returns trigger
language plpgsql security definer set search_path = public as $$
declare _org uuid;
begin
  for _org in
    select distinct s.organization_id from public.subscriptions s
     where s.plan_id = new.id and s.status in ('trialing','active','past_due')
  loop
    perform public.sync_organization_features(_org);
  end loop;
  return null;
end $$;
revoke execute on function public.sync_features_on_plan()
  from public, anon, authenticated;
create trigger subscription_plans_sync_features
  after update of features on public.subscription_plans
  for each row execute function public.sync_features_on_plan();

-- Backfill: correct every existing tenant whose switches predate the
-- plan gate (modules enabled for all organizations regardless of plan).
do $$
declare _org uuid;
begin
  for _org in select id from public.organizations loop
    perform public.sync_organization_features(_org);
  end loop;
end $$;

-- The finance module must be enabled for the tenant; disabling it in
-- organization settings stops reads and every RPC below.
create or replace function public.finance_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'finance' and f.enabled)
$$;
revoke execute on function public.finance_feature_enabled(uuid) from public, anon;
grant execute on function public.finance_feature_enabled(uuid)
  to authenticated, service_role;

create or replace function public.require_finance_feature(_org uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.finance_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
end $$;
revoke execute on function public.require_finance_feature(uuid)
  from public, anon, authenticated;

-- Another active member could perform _perm in _branch (role scope or
-- grant override, minus denies). Separation of duties applies only
-- then, so a sole manager keeps a documented working path.
create or replace function public.finance_other_holder(
  _org uuid, _branch uuid, _perm text, _exclude uuid
) returns boolean
language sql stable security definer set search_path = public as $$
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
revoke execute on function public.finance_other_holder(uuid, uuid, text, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- tables
create table public.fee_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid,
  grade_level_id uuid,
  academic_year_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,30}$'),
  category text not null default 'tuition'
    check (category in ('tuition','registration','transport','books','exam','activity','other')),
  amount numeric(14,2) not null check (amount > 0 and amount <= 100000000),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, grade_level_id) references public.grade_levels(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, created_by)
    references public.organization_memberships(organization_id, id)
);
create index fee_items_org_status_idx on public.fee_items (organization_id, status, category);

create table public.student_discounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  student_id uuid not null,
  academic_year_id uuid,
  kind text not null check (kind in ('percent','fixed')),
  value numeric(14,2) not null check (value > 0),
  reason text not null check (char_length(btrim(reason)) between 1 and 300),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'percent' or value <= 100),
  check (kind <> 'fixed' or value <= 100000000),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, created_by)
    references public.organization_memberships(organization_id, id)
);
create index student_discounts_student_idx
  on public.student_discounts (organization_id, student_id, status);

create table public.student_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  student_id uuid not null,
  academic_year_id uuid not null,
  academic_term_id uuid,
  invoice_number text not null,
  status text not null default 'draft'
    check (status in ('draft','issued','partially_paid','paid','cancelled')),
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  subtotal numeric(14,2) not null check (subtotal >= 0),
  discount_total numeric(14,2) not null default 0 check (discount_total >= 0),
  total numeric(14,2) not null check (total >= 0),
  paid_total numeric(14,2) not null default 0 check (paid_total >= 0),
  balance numeric(14,2) not null check (balance >= 0),
  issued_on date,
  due_date date,
  notes text check (notes is null or char_length(notes) <= 500),
  cancelled_reason text,
  idempotency_key uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (discount_total <= subtotal),
  check (total = subtotal - discount_total),
  check (paid_total <= total),
  check (balance = total - paid_total),
  check (status <> 'cancelled' or cancelled_reason is not null),
  unique (organization_id, invoice_number),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, academic_year_id) references public.academic_years(organization_id, id),
  foreign key (organization_id, academic_term_id) references public.academic_terms(organization_id, id),
  foreign key (organization_id, created_by)
    references public.organization_memberships(organization_id, id)
);
create index student_invoices_org_status_idx
  on public.student_invoices (organization_id, status, due_date);
create index student_invoices_student_idx
  on public.student_invoices (organization_id, student_id, created_at desc);
create unique index student_invoices_idempotency_idx
  on public.student_invoices (organization_id, idempotency_key)
  where idempotency_key is not null;

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  invoice_id uuid not null,
  fee_item_id uuid,
  description text not null check (char_length(btrim(description)) between 1 and 200),
  quantity numeric(10,2) not null default 1 check (quantity > 0 and quantity <= 10000),
  unit_amount numeric(14,2) not null check (unit_amount >= 0 and unit_amount <= 100000000),
  amount numeric(14,2) not null check (amount >= 0),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, invoice_id) references public.student_invoices(organization_id, id) on delete cascade,
  foreign key (organization_id, fee_item_id) references public.fee_items(organization_id, id)
);
create index invoice_lines_invoice_idx on public.invoice_lines (organization_id, invoice_id);

create table public.invoice_installments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  invoice_id uuid not null,
  seq integer not null check (seq between 1 and 60),
  due_date date not null,
  amount numeric(14,2) not null check (amount >= 0),
  paid_amount numeric(14,2) not null default 0 check (paid_amount >= 0),
  status text not null default 'pending'
    check (status in ('pending','partial','paid','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (paid_amount <= amount),
  unique (organization_id, invoice_id, seq),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, invoice_id) references public.student_invoices(organization_id, id) on delete cascade
);
create index invoice_installments_due_idx
  on public.invoice_installments (organization_id, status, due_date);

create table public.student_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  student_id uuid not null,
  invoice_id uuid not null,
  receipt_number text not null,
  amount numeric(14,2) not null check (amount > 0 and amount <= 100000000),
  method text not null default 'cash'
    check (method in ('cash','bank_transfer','card','cheque','other')),
  reference text check (reference is null or char_length(reference) <= 120),
  received_on date not null default current_date,
  status text not null default 'completed' check (status in ('completed','voided')),
  void_reason text,
  idempotency_key uuid,
  received_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'voided' or void_reason is not null),
  unique (organization_id, receipt_number),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, student_id) references public.students(organization_id, id),
  foreign key (organization_id, invoice_id) references public.student_invoices(organization_id, id),
  foreign key (organization_id, received_by)
    references public.organization_memberships(organization_id, id)
);
create index student_payments_student_idx
  on public.student_payments (organization_id, student_id, received_on desc);
create index student_payments_invoice_idx
  on public.student_payments (organization_id, invoice_id, status);
create unique index student_payments_idempotency_idx
  on public.student_payments (organization_id, idempotency_key)
  where idempotency_key is not null;

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  payment_id uuid not null,
  installment_id uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (organization_id, payment_id, installment_id),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, payment_id) references public.student_payments(organization_id, id) on delete cascade,
  foreign key (organization_id, installment_id) references public.invoice_installments(organization_id, id)
);

-- Immutable audit trail for cancel/void (plus generic audit triggers).
create table public.finance_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  entity_type text not null check (entity_type in ('invoice','payment')),
  entity_id uuid not null,
  action text not null check (action in ('cancel','void')),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  amount numeric(14,2) not null check (amount >= 0),
  actor_id uuid,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, actor_id)
    references public.organization_memberships(organization_id, id)
);
create index finance_corrections_entity_idx
  on public.finance_corrections (organization_id, entity_type, entity_id);

-- Monotonic document counters per organization/prefix/year. A counter
-- row (not count(*)+1) means a deleted document's number is never
-- reused and concurrent issuers serialize on the counter row.
create table public.finance_number_sequences (
  organization_id uuid not null,
  prefix text not null check (prefix in ('INV','RCP')),
  year integer not null check (year between 2000 and 2100),
  current_value bigint not null check (current_value >= 0),
  updated_at timestamptz not null default now(),
  primary key (organization_id, prefix, year),
  foreign key (organization_id) references public.organizations(id) on delete cascade
);
alter table public.finance_number_sequences enable row level security;
revoke all on public.finance_number_sequences from public, anon, authenticated;
grant select, insert, update on public.finance_number_sequences to service_role;
create trigger finance_number_sequences_set_updated_at
  before update on public.finance_number_sequences
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- helpers
-- Next sequential document number per organization (INV-2026-00001).
-- The counter upsert is atomic: concurrent issuers serialize on the
-- counter row, a rolled-back issue burns no number visible to anyone
-- else, and deleting a document never makes its number reusable.
-- Existing documents seed the counter on first use per year.
create or replace function public.next_finance_number(_org uuid, _prefix text)
returns text
language plpgsql security definer set search_path = public as $$
declare _year integer; _n bigint; _seed bigint;
begin
  if _prefix not in ('INV','RCP') then raise exception 'INVALID_FINANCE_PREFIX'; end if;
  select extract(year from now() at time zone coalesce(timezone, 'UTC'))::integer
    into _year from public.organizations where id = _org;
  if _year is null then raise exception 'ORGANIZATION_NOT_FOUND'; end if;
  if not exists (select 1 from public.finance_number_sequences
                  where organization_id = _org and prefix = _prefix and year = _year) then
    if _prefix = 'INV' then
      select coalesce(max((regexp_match(invoice_number, '-(\d+)$'))[1]::bigint), 0)
        into _seed from public.student_invoices
       where organization_id = _org and invoice_number like 'INV-' || _year || '-%';
    else
      select coalesce(max((regexp_match(receipt_number, '-(\d+)$'))[1]::bigint), 0)
        into _seed from public.student_payments
       where organization_id = _org and receipt_number like 'RCP-' || _year || '-%';
    end if;
    insert into public.finance_number_sequences (organization_id, prefix, year, current_value)
    values (_org, _prefix, _year, _seed)
    on conflict (organization_id, prefix, year) do nothing;
  end if;
  update public.finance_number_sequences
     set current_value = current_value + 1
   where organization_id = _org and prefix = _prefix and year = _year
  returning current_value into _n;
  return _prefix || '-' || _year::text || '-' || lpad(_n::text, 5, '0');
end $$;
revoke execute on function public.next_finance_number(uuid, text)
  from public, anon, authenticated;

-- Recompute installment/invoice paid state from completed payments.
create or replace function public.refresh_invoice_payments(_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare _paid numeric(14,2);
begin
  update public.invoice_installments i
     set paid_amount = coalesce((
           select sum(a.amount) from public.payment_allocations a
           join public.student_payments p
             on p.id = a.payment_id and p.organization_id = a.organization_id
            where a.installment_id = i.id and p.status = 'completed'), 0)
   where i.invoice_id = _invoice;
  update public.invoice_installments
     set status = case when status = 'cancelled' then 'cancelled'
                       when paid_amount >= amount then 'paid'
                       when paid_amount > 0 then 'partial'
                       else 'pending' end
   where invoice_id = _invoice;
  select coalesce(sum(amount), 0) into _paid
    from public.student_payments
   where invoice_id = _invoice and status = 'completed';
  update public.student_invoices
     set paid_total = _paid,
         balance = total - _paid,
         status = case when status in ('draft','cancelled') then status
                       when _paid >= total then 'paid'
                       when _paid > 0 then 'partially_paid'
                       else 'issued' end
   where id = _invoice;
end $$;
revoke execute on function public.refresh_invoice_payments(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- RPCs
create or replace function public.save_fee_item(
  _org uuid, _id uuid, _branch uuid, _grade_level uuid, _year uuid,
  _name text, _code text, _category text, _amount numeric
) returns uuid
language plpgsql security definer set search_path = public as $$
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
    if not public.has_permission(_org, 'finance.manage', _existing.branch_id) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if char_length(btrim(coalesce(_name, ''))) not between 1 and 120
     or coalesce(_code, '') !~ '^[A-Za-z0-9_-]{1,30}$'
     or _category is null
     or _category not in ('tuition','registration','transport','books','exam','activity','other')
     or _amount is null or round(_amount, 2) <= 0 or round(_amount, 2) > 100000000 then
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
      _category, round(_amount, 2), _membership)
    returning id into _item;
  else
    update public.fee_items
       set branch_id = _branch, grade_level_id = _grade_level, academic_year_id = _year,
           name = btrim(_name), code = upper(btrim(_code)), category = _category,
           amount = round(_amount, 2)
     where id = _id and organization_id = _org and status <> 'archived'
    returning id into _item;
    if _item is null then raise exception 'FEE_ITEM_NOT_FOUND'; end if;
  end if;
  return _item;
exception when unique_violation then
  raise exception 'FEE_CODE_TAKEN';
end $$;

create or replace function public.set_fee_item_status(_item uuid, _status text)
returns void
language plpgsql security definer set search_path = public as $$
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

create or replace function public.save_student_discount(
  _org uuid, _id uuid, _student uuid, _year uuid,
  _kind text, _value numeric, _reason text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare _s public.students%rowtype; _d uuid;
  _existing public.student_discounts%rowtype;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _s from public.students where id = _student and organization_id = _org;
  if _s.id is null then raise exception 'STUDENT_NOT_FOUND'; end if;
  if not public.has_permission(_org, 'finance.manage', _s.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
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
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if _s.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
  if _kind is null or _kind not in ('percent','fixed') or _value is null or round(_value, 2) <= 0
     or (_kind = 'percent' and round(_value, 2) > 100)
     or (_kind = 'fixed' and round(_value, 2) > 100000000)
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
    values (_org, _s.branch_id, _student, _year, _kind, round(_value, 2), btrim(_reason), _membership)
    returning id into _d;
  else
    update public.student_discounts
       set branch_id = _s.branch_id, academic_year_id = _year, kind = _kind,
           value = round(_value, 2), reason = btrim(_reason)
     where id = _id and organization_id = _org and student_id = _student and status <> 'archived'
    returning id into _d;
    if _d is null then raise exception 'DISCOUNT_NOT_FOUND'; end if;
  end if;
  return _d;
end $$;

create or replace function public.set_discount_status(_discount uuid, _status text)
returns void
language plpgsql security definer set search_path = public as $$
declare _d public.student_discounts%rowtype;
begin
  select * into _d from public.student_discounts where id = _discount for update;
  if _d.id is null then raise exception 'DISCOUNT_NOT_FOUND'; end if;
  if not public.has_permission(_d.organization_id, 'finance.manage', _d.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_d.organization_id);
  if _status is null or _status not in ('active','inactive','archived') then
    raise exception 'INVALID_STATUS';
  end if;
  update public.student_discounts set status = _status where id = _discount;
end $$;

-- Create an invoice: lines jsonb [{fee_item_id, description, quantity,
-- unit_amount}]; active discounts for the student/year apply (percent
-- on the subtotal plus fixed, capped at the subtotal). The total
-- splits into installments differing by at most one cent, remainder
-- cents on the earliest installments, so no installment is negative.
-- An idempotency key makes a retried submit return the same invoice
-- instead of billing the student twice.
create or replace function public.create_student_invoice(
  _org uuid, _student uuid, _year uuid, _term uuid, _lines jsonb,
  _installments integer default 1, _first_due date default current_date,
  _interval_months integer default 1, _issue boolean default true,
  _notes text default null, _idempotency_key uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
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
  _qty numeric(10,2);
  _unit numeric(14,2);
  _desc text;
  _cents bigint;
  _base bigint;
  _remainder integer;
  _i integer;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _s from public.students where id = _student and organization_id = _org;
  if _s.id is null then raise exception 'STUDENT_NOT_FOUND'; end if;
  if not public.has_permission(_org, 'finance.invoice', _s.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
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
      _qty := round(coalesce((_line ->> 'quantity')::numeric, 1), 2);
      _unit := round((_line ->> 'unit_amount')::numeric, 2);
    exception when others then
      raise exception 'INVALID_INVOICE_LINE';
    end;
    if (_line ->> 'fee_item_id') is not null then
      begin
        select * into _item from public.fee_items
         where id = (_line ->> 'fee_item_id')::uuid and organization_id = _org;
      exception when others then
        raise exception 'INVALID_INVOICE_LINE';
      end;
      if _item.id is null or _item.status <> 'active'
         or (_item.branch_id is not null and _item.branch_id <> _s.branch_id)
         or (_item.academic_year_id is not null and _item.academic_year_id <> _year) then
        raise exception 'FEE_ITEM_NOT_FOUND';
      end if;
      _desc := coalesce(nullif(btrim(coalesce(_line ->> 'description', '')), ''), _item.name);
      _unit := coalesce(_unit, _item.amount);
    else
      _desc := btrim(coalesce(_line ->> 'description', ''));
    end if;
    if char_length(_desc) not between 1 and 200 or _qty <= 0 or _qty > 10000
       or _unit is null or _unit < 0 or _unit > 100000000 then
      raise exception 'INVALID_INVOICE_LINE';
    end if;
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

  for _line in select * from jsonb_array_elements(_lines) loop
    _qty := round(coalesce((_line ->> 'quantity')::numeric, 1), 2);
    _unit := round((_line ->> 'unit_amount')::numeric, 2);
    if (_line ->> 'fee_item_id') is not null then
      select * into _item from public.fee_items
       where id = (_line ->> 'fee_item_id')::uuid and organization_id = _org;
      _desc := coalesce(nullif(btrim(coalesce(_line ->> 'description', '')), ''), _item.name);
      _unit := coalesce(_unit, _item.amount);
    else
      _desc := btrim(coalesce(_line ->> 'description', ''));
    end if;
    insert into public.invoice_lines (organization_id, invoice_id, fee_item_id,
      description, quantity, unit_amount, amount)
    values (_org, _invoice, nullif(_line ->> 'fee_item_id', '')::uuid,
      _desc, _qty, _unit, round(_qty * _unit, 2));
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

create or replace function public.issue_student_invoice(_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare _inv public.student_invoices%rowtype;
begin
  select * into _inv from public.student_invoices where id = _invoice for update;
  if _inv.id is null then raise exception 'INVOICE_NOT_FOUND'; end if;
  if not public.has_permission(_inv.organization_id, 'finance.invoice', _inv.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_inv.organization_id);
  if _inv.status <> 'draft' then raise exception 'INVOICE_NOT_DRAFT'; end if;
  update public.student_invoices
     set status = case when total = 0 then 'paid' else 'issued' end,
         issued_on = current_date
   where id = _invoice;
end $$;

-- Cancel only before any completed payment; reason is audited.
create or replace function public.cancel_student_invoice(_invoice uuid, _reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare _inv public.student_invoices%rowtype;
  _membership uuid;
begin
  select * into _inv from public.student_invoices where id = _invoice for update;
  if _inv.id is null then raise exception 'INVOICE_NOT_FOUND'; end if;
  _membership := public.current_membership(_inv.organization_id);
  if _membership is null
     or not public.has_permission(_inv.organization_id, 'finance.correct', _inv.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_inv.organization_id);
  if char_length(btrim(coalesce(_reason, ''))) not between 1 and 500 then
    raise exception 'CORRECTION_REASON_REQUIRED';
  end if;
  if _inv.status = 'cancelled' then raise exception 'INVOICE_CANCELLED'; end if;
  -- Separation of duties: the creator cannot cancel their own invoice
  -- when another finance.correct holder exists in the branch.
  if _inv.created_by = _membership
     and public.finance_other_holder(
           _inv.organization_id, _inv.branch_id, 'finance.correct', _membership) then
    raise exception 'CORRECTOR_MUST_DIFFER';
  end if;
  if _inv.paid_total > 0 or exists (select 1 from public.student_payments
      where invoice_id = _invoice and status = 'completed') then
    raise exception 'INVOICE_HAS_PAYMENTS';
  end if;
  update public.student_invoices
     set status = 'cancelled', cancelled_reason = btrim(_reason) where id = _invoice;
  update public.invoice_installments set status = 'cancelled' where invoice_id = _invoice;
  insert into public.finance_corrections (organization_id, branch_id, entity_type,
    entity_id, action, reason, amount, actor_id)
  values (_inv.organization_id, _inv.branch_id, 'invoice', _invoice, 'cancel',
    btrim(_reason), _inv.total, _membership);
end $$;

-- Collect a payment: allocated FIFO to open installments, receipt
-- number issued, overpayment beyond the balance is refused.
create or replace function public.record_student_payment(
  _invoice uuid, _amount numeric, _method text default 'cash',
  _reference text default null, _received_on date default current_date,
  _idempotency_key uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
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
  if _org is null then raise exception 'INVOICE_NOT_FOUND'; end if;
  _membership := public.current_membership(_org);
  if _membership is null
     or not public.has_permission(_org, 'finance.collect', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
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
         or _amount is null or _existing.amount <> round(_amount, 2)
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
  if _amount is null or round(_amount, 2) <= 0 or round(_amount, 2) > 100000000
     or _method is null
     or _method not in ('cash','bank_transfer','card','cheque','other')
     or _received_on is null or _received_on > current_date
     or char_length(coalesce(_reference, '')) > 120 then
    raise exception 'INVALID_PAYMENT';
  end if;
  if round(_amount, 2) > _inv.balance then raise exception 'PAYMENT_EXCEEDS_BALANCE'; end if;

  insert into public.student_payments (organization_id, branch_id, student_id, invoice_id,
    receipt_number, amount, method, reference, received_on, idempotency_key, received_by)
  values (_inv.organization_id, _inv.branch_id, _inv.student_id, _invoice,
    public.next_finance_number(_inv.organization_id, 'RCP'),
    round(_amount, 2), _method, nullif(btrim(coalesce(_reference, '')), ''),
    _received_on, _idempotency_key, _membership)
  returning id into _payment;

  _remaining := round(_amount, 2);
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

-- Void a payment with a reason; balances recompute from what remains.
create or replace function public.void_student_payment(_payment uuid, _reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare _p public.student_payments%rowtype;
  _membership uuid;
begin
  select * into _p from public.student_payments where id = _payment for update;
  if _p.id is null then raise exception 'PAYMENT_NOT_FOUND'; end if;
  perform 1 from public.student_invoices where id = _p.invoice_id for update;
  _membership := public.current_membership(_p.organization_id);
  if _membership is null
     or not public.has_permission(_p.organization_id, 'finance.correct', _p.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_p.organization_id);
  if char_length(btrim(coalesce(_reason, ''))) not between 1 and 500 then
    raise exception 'CORRECTION_REASON_REQUIRED';
  end if;
  if _p.status = 'voided' then raise exception 'PAYMENT_VOIDED'; end if;
  -- Separation of duties: the collector cannot void their own receipt
  -- when another finance.correct holder exists in the branch.
  if _p.received_by = _membership
     and public.finance_other_holder(
           _p.organization_id, _p.branch_id, 'finance.correct', _membership) then
    raise exception 'CORRECTOR_MUST_DIFFER';
  end if;
  update public.student_payments
     set status = 'voided', void_reason = btrim(_reason) where id = _payment;
  insert into public.finance_corrections (organization_id, branch_id, entity_type,
    entity_id, action, reason, amount, actor_id)
  values (_p.organization_id, _p.branch_id, 'payment', _payment, 'void',
    btrim(_reason), _p.amount, _membership);
  perform public.refresh_invoice_payments(_p.invoice_id);
end $$;

-- Finance dashboard totals, restricted to branches the caller can view.
create or replace function public.finance_summary(_org uuid, _year uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare _result jsonb;
begin
  if not public.has_permission_any(_org, 'finance.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_org);
  select jsonb_build_object(
    'currency_code', (select currency_code from public.organizations where id = _org),
    'invoiced_total', coalesce(sum(i.total) filter (where i.status in ('issued','partially_paid','paid')), 0),
    'collected_total', coalesce(sum(i.paid_total) filter (where i.status in ('issued','partially_paid','paid')), 0),
    'outstanding_total', coalesce(sum(i.balance) filter (where i.status in ('issued','partially_paid')), 0),
    'discount_total', coalesce(sum(i.discount_total) filter (where i.status in ('issued','partially_paid','paid')), 0),
    'invoice_count', count(*) filter (where i.status in ('issued','partially_paid','paid')),
    'paid_count', count(*) filter (where i.status = 'paid'),
    'overdue_total', coalesce((
      select sum(x.amount - x.paid_amount)
        from public.invoice_installments x
        join public.student_invoices y
          on y.id = x.invoice_id and y.organization_id = x.organization_id
       where x.organization_id = _org and x.status in ('pending','partial')
         and x.due_date < current_date and y.status in ('issued','partially_paid')
         and (_year is null or y.academic_year_id = _year)
         and public.has_permission(_org, 'finance.view', y.branch_id)), 0),
    'overdue_students', coalesce((
      select count(distinct y.student_id)
        from public.invoice_installments x
        join public.student_invoices y
          on y.id = x.invoice_id and y.organization_id = x.organization_id
       where x.organization_id = _org and x.status in ('pending','partial')
         and x.due_date < current_date and y.status in ('issued','partially_paid')
         and (_year is null or y.academic_year_id = _year)
         and public.has_permission(_org, 'finance.view', y.branch_id)), 0)
  ) into _result
  from public.student_invoices i
  where i.organization_id = _org
    and (_year is null or i.academic_year_id = _year)
    and public.has_permission(_org, 'finance.view', i.branch_id);
  return _result;
end $$;

revoke execute on function public.save_fee_item(uuid, uuid, uuid, uuid, uuid, text, text, text, numeric) from public, anon;
grant execute on function public.save_fee_item(uuid, uuid, uuid, uuid, uuid, text, text, text, numeric) to authenticated, service_role;
revoke execute on function public.set_fee_item_status(uuid, text) from public, anon;
grant execute on function public.set_fee_item_status(uuid, text) to authenticated, service_role;
revoke execute on function public.save_student_discount(uuid, uuid, uuid, uuid, text, numeric, text) from public, anon;
grant execute on function public.save_student_discount(uuid, uuid, uuid, uuid, text, numeric, text) to authenticated, service_role;
revoke execute on function public.set_discount_status(uuid, text) from public, anon;
grant execute on function public.set_discount_status(uuid, text) to authenticated, service_role;
revoke execute on function public.create_student_invoice(uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid) from public, anon;
grant execute on function public.create_student_invoice(uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid) to authenticated, service_role;
revoke execute on function public.issue_student_invoice(uuid) from public, anon;
grant execute on function public.issue_student_invoice(uuid) to authenticated, service_role;
revoke execute on function public.cancel_student_invoice(uuid, text) from public, anon;
grant execute on function public.cancel_student_invoice(uuid, text) to authenticated, service_role;
revoke execute on function public.record_student_payment(uuid, numeric, text, text, date, uuid) from public, anon;
grant execute on function public.record_student_payment(uuid, numeric, text, text, date, uuid) to authenticated, service_role;
revoke execute on function public.void_student_payment(uuid, text) from public, anon;
grant execute on function public.void_student_payment(uuid, text) to authenticated, service_role;
revoke execute on function public.finance_summary(uuid, uuid) from public, anon;
grant execute on function public.finance_summary(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- triggers + RLS
do $$
declare t text;
begin
  foreach t in array array['fee_items','student_discounts','student_invoices',
    'invoice_lines','invoice_installments','student_payments','payment_allocations',
    'finance_corrections']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
  foreach t in array array['fee_items','student_discounts','student_invoices',
    'invoice_installments','student_payments']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end $$;

-- Read-only for authenticated; every write is an RPC above. Revoke first so
-- live default privileges cannot widen anon/authenticated beyond select.
revoke all on public.fee_items, public.student_discounts, public.student_invoices,
  public.invoice_lines, public.invoice_installments, public.student_payments,
  public.payment_allocations, public.finance_corrections from public, anon, authenticated;
grant select on public.fee_items, public.student_discounts, public.student_invoices,
  public.invoice_lines, public.invoice_installments, public.student_payments,
  public.payment_allocations, public.finance_corrections to authenticated;

create policy fee_items_read on public.fee_items for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and (public.has_permission(organization_id, 'finance.view', branch_id)
               or (branch_id is null and public.has_permission_any(organization_id, 'finance.view'))))
      or public.has_support_access(organization_id));
create policy student_discounts_read on public.student_discounts for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and public.has_permission(organization_id, 'finance.view', branch_id))
      or public.has_support_access(organization_id));
create policy student_invoices_read on public.student_invoices for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and public.has_permission(organization_id, 'finance.view', branch_id))
      or public.has_support_access(organization_id));
create policy invoice_lines_read on public.invoice_lines for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and exists (select 1 from public.student_invoices i
                       where i.id = invoice_id and i.organization_id = organization_id
                         and public.has_permission(organization_id, 'finance.view', i.branch_id)))
      or public.has_support_access(organization_id));
create policy invoice_installments_read on public.invoice_installments for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and exists (select 1 from public.student_invoices i
                       where i.id = invoice_id and i.organization_id = organization_id
                         and public.has_permission(organization_id, 'finance.view', i.branch_id)))
      or public.has_support_access(organization_id));
create policy student_payments_read on public.student_payments for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and public.has_permission(organization_id, 'finance.view', branch_id))
      or public.has_support_access(organization_id));
create policy payment_allocations_read on public.payment_allocations for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and exists (select 1 from public.student_payments p
                       where p.id = payment_id and p.organization_id = organization_id
                         and public.has_permission(organization_id, 'finance.view', p.branch_id)))
      or public.has_support_access(organization_id));
create policy finance_corrections_read on public.finance_corrections for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and public.finance_feature_enabled(organization_id)
          and public.has_permission(organization_id, 'finance.view', branch_id))
      or public.has_support_access(organization_id));

-- ---------------------------------------------------------------- starter roles
-- Accountant role for existing tenants, then finance permissions.
insert into public.roles (organization_id, scope, key, name_ar, name_en, is_system)
select o.id, 'organization', 'accountant', 'محاسب', 'Accountant', false
  from public.organizations o
on conflict do nothing;

-- Widen only provable starter roles (phase-09 G11 pattern); the
-- accountant row inserted above carries the starter names.
insert into public.role_permissions (role_id, permission_key, organization_id)
select r.id, p.key, r.organization_id
  from public.roles r
  join public.permissions p on p.scope = 'organization' and p.module = 'finance'
  join (values
    ('owner', 'مالك المؤسسة', 'Organization owner'),
    ('admin', 'مدير النظام', 'Administrator'),
    ('branch_manager', 'مدير فرع', 'Branch manager'),
    ('accountant', 'محاسب', 'Accountant'),
    ('registrar', 'مسؤول التسجيل', 'Registrar'),
    ('viewer', 'مطّلع', 'Viewer')) as starter(key, name_ar, name_en)
    on starter.key = r.key
   and (r.is_system
        or (r.name_ar = starter.name_ar and r.name_en = starter.name_en))
 where r.scope = 'organization' and r.organization_id is not null and (
   r.key in ('owner','admin','accountant')
   or (r.key = 'branch_manager' and p.key in ('finance.view','finance.invoice','finance.collect'))
   or (r.key = 'registrar' and p.key in ('finance.view','finance.collect'))
   or (r.key = 'viewer' and p.key = 'finance.view'))
on conflict (role_id, permission_key) do nothing;

-- New tenants: same starter set as phase 10 plus finance +
-- accountant, with the package-gated feature seeding.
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
  -- Only core or in-plan features start enabled (finance included
  -- only when the plan carries it).
  -- The subscription sync trigger may already have created these rows.
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true
    from public.platform_features f
    join public.subscription_plans p on p.id = _plan_id
   where f.is_available and (f.is_core or p.features ? f.key)
  on conflict (organization_id, feature_key)
    do update set enabled = true, updated_at = now();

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
           'timetable.view','timetable.manage'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage',
           'finance.view','finance.invoice','finance.collect'))
      or (_r.key = 'accountant' and p.key in
          ('organizations.view','branches.view','students.view','enrollments.view',
           'finance.view','finance.manage','finance.invoice','finance.collect','finance.correct'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record','grades.view',
           'timetable.view','finance.view','finance.collect'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record',
           'grades.view','grades.record','timetable.view'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view','grades.view','timetable.view','finance.view')));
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

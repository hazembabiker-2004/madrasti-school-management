-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · Phase 11 · Fees and finance
-- Reverts the schema objects of migration 20261224050000 back to the
-- hardening/phase-10 state. This is NOT a down-migration to run casually:
--
-- WARNINGS — READ BEFORE RUNNING
-- * Preferred recovery after real data exists is a FORWARD FIX (a new
--   migration) or restore from a verified backup. See supabase/rollback/
--   README.md. This script is for pre-live / staging / clone use, or a
--   consciously approved data-loss rollback.
-- * Run FIRST in strict REVERSE order (11, hardening 043000, 10, 09, 08,
--   07, then 06). The preflight below refuses if a later migration is
--   recorded as applied, because create_organization is redefined by
--   every phase and reverting out of order silently regresses it.
-- * The script runs in ONE transaction: any failure rolls everything back.
-- * It refuses to delete real data unless the operator explicitly sets, in
--   the same session, BEFORE running this file:
--     set madrasti.rollback_confirm = 'phase11';
--     set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
--   The confirm flag is always required (accident guard). The data-loss
--   flag is required only when phase tables / related rows are non-empty.
-- * Financial records (invoices, payments, corrections) are accounting
--   data: export and reconcile before any data-loss rollback. Deleted
--   invoice/receipt numbers are NOT reused after re-applying phase 11
--   only if the rows survive; a data-loss rollback destroys that history.
-- * It does NOT touch supabase_migrations history. After a successful run,
--   mark the migration reverted (supabase migration repair) per README.
-- * Take a verified backup first. Test on a restored clone before live.
-- * audit_logs rows written while phase 11 was live are kept.
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

-- ---------------------------------------------------------------- preflight
do $$
declare
  _total bigint := 0;
  _n bigint;
  _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase11' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase11'' in this session first (see header)';
  end if;
  -- Refuse out-of-order rollback when migration history is available.
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224050000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    raise notice 'rollback phase11: no supabase_migrations history table; verify applied state manually';
  end if;
  if to_regclass('public.finance_corrections') is not null then
    execute 'select count(*) from public.finance_corrections' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.finance_corrections rows = %', _n;
  else
    raise notice 'rollback phase11: public.finance_corrections already absent';
  end if;
  if to_regclass('public.payment_allocations') is not null then
    execute 'select count(*) from public.payment_allocations' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.payment_allocations rows = %', _n;
  else
    raise notice 'rollback phase11: public.payment_allocations already absent';
  end if;
  if to_regclass('public.student_payments') is not null then
    execute 'select count(*) from public.student_payments' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.student_payments rows = %', _n;
  else
    raise notice 'rollback phase11: public.student_payments already absent';
  end if;
  if to_regclass('public.invoice_installments') is not null then
    execute 'select count(*) from public.invoice_installments' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.invoice_installments rows = %', _n;
  else
    raise notice 'rollback phase11: public.invoice_installments already absent';
  end if;
  if to_regclass('public.invoice_lines') is not null then
    execute 'select count(*) from public.invoice_lines' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.invoice_lines rows = %', _n;
  else
    raise notice 'rollback phase11: public.invoice_lines already absent';
  end if;
  if to_regclass('public.student_invoices') is not null then
    execute 'select count(*) from public.student_invoices' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.student_invoices rows = %', _n;
  else
    raise notice 'rollback phase11: public.student_invoices already absent';
  end if;
  if to_regclass('public.student_discounts') is not null then
    execute 'select count(*) from public.student_discounts' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.student_discounts rows = %', _n;
  else
    raise notice 'rollback phase11: public.student_discounts already absent';
  end if;
  if to_regclass('public.fee_items') is not null then
    execute 'select count(*) from public.fee_items' into _n;
    _total := _total + _n;
    raise notice 'rollback phase11: public.fee_items rows = %', _n;
  else
    raise notice 'rollback phase11: public.fee_items already absent';
  end if;
  execute $q$select count(*) from public.user_permission_overrides
    where permission_key in ('finance.view', 'finance.manage', 'finance.invoice',
                             'finance.collect', 'finance.correct')$q$ into _n;
  _total := _total + _n;
  raise notice 'rollback phase11: user_permission_overrides rows for phase-11 permissions = %', _n;
  execute $q$select count(*) from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where r.scope = 'organization' and r.key = 'accountant'$q$ into _n;
  _total := _total + _n;
  raise notice 'rollback phase11: accountant role assignments = %', _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
  raise notice 'rollback phase11: preflight passed, rows to delete = %', _total;
end $$;

-- ---------------------------------------------------------------- tables
-- Child tables first; plain DROP (no CASCADE) so an unknown dependent object
-- fails the whole transaction instead of being silently destroyed. Policies,
-- indexes, triggers and grants on these tables drop with them.
drop table if exists public.finance_corrections;
drop table if exists public.payment_allocations;
drop table if exists public.student_payments;
drop table if exists public.invoice_installments;
drop table if exists public.invoice_lines;
drop table if exists public.student_invoices;
drop table if exists public.student_discounts;
drop table if exists public.fee_items;

-- ---------------------------------------------------------------- functions
drop function if exists public.finance_summary(uuid,uuid);
drop function if exists public.void_student_payment(uuid,text);
drop function if exists public.record_student_payment(uuid,numeric,text,text,date);
drop function if exists public.cancel_student_invoice(uuid,text);
drop function if exists public.issue_student_invoice(uuid);
drop function if exists public.create_student_invoice(uuid,uuid,uuid,uuid,jsonb,integer,date,integer,boolean,text);
drop function if exists public.set_discount_status(uuid,text);
drop function if exists public.save_student_discount(uuid,uuid,uuid,uuid,text,numeric,text);
drop function if exists public.set_fee_item_status(uuid,text);
drop function if exists public.save_fee_item(uuid,uuid,uuid,uuid,uuid,text,text,text,numeric);
drop function if exists public.refresh_invoice_payments(uuid);
drop function if exists public.next_finance_number(uuid,text,text);

-- ---------------------------------------------------------------- seeds
-- Accountant starter role added by phase 11 (assignments were counted in
-- preflight; reaching here with assignments means the data-loss flag was set).
delete from public.user_roles ur
 using public.roles r
 where r.id = ur.role_id and r.scope = 'organization' and r.key = 'accountant';
delete from public.roles
 where scope = 'organization' and key = 'accountant';
-- Permission/feature seeds of this phase. role_permissions and overrides are
-- removed first (explicitly, not by cascade, so the intent is auditable).
delete from public.role_permissions
 where permission_key in ('finance.view', 'finance.manage', 'finance.invoice',
                          'finance.collect', 'finance.correct');
delete from public.user_permission_overrides
 where permission_key in ('finance.view', 'finance.manage', 'finance.invoice',
                          'finance.collect', 'finance.correct');
delete from public.permissions
 where key in ('finance.view', 'finance.manage', 'finance.invoice',
               'finance.collect', 'finance.correct');
delete from public.organization_features where feature_key = 'finance';
-- The platform_features row itself is retained but made unavailable:
-- disabling is the reversible, FK-safe compensation. Re-applying the
-- phase migration re-enables it.
update public.platform_features set is_available = false where key = 'finance';

-- ---------------------------------------------------------------- create_organization
-- Restore the exact phase 10 definition (verbatim from its migration,
-- including the #27 plan-features gate `p.features ? f.key`), so
-- new tenants get the starter roles/permissions of phase 10, not this phase.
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

-- ---------------------------------------------------------------- verification
do $$
declare
  _bad text;
begin
  select string_agg(tablename, ', ') into _bad
    from pg_tables
   where schemaname = 'public'
     and tablename in ('finance_corrections', 'payment_allocations', 'student_payments', 'invoice_installments', 'invoice_lines', 'student_invoices', 'student_discounts', 'fee_items');
  if _bad is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: tables still present: %', _bad;
  end if;
  select string_agg(proname, ', ') into _bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and proname in ('next_finance_number', 'refresh_invoice_payments',
                     'save_fee_item', 'set_fee_item_status',
                     'save_student_discount', 'set_discount_status',
                     'create_student_invoice', 'issue_student_invoice',
                     'cancel_student_invoice', 'record_student_payment',
                     'void_student_payment', 'finance_summary');
  if _bad is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: functions still present: %', _bad;
  end if;
  if exists (select 1 from public.permissions where module = 'finance') then
    raise exception 'ROLLBACK_VERIFY_FAILED: phase-11 permissions still present';
  end if;
  if exists (select 1 from public.organization_features where feature_key = 'finance') then
    raise exception 'ROLLBACK_VERIFY_FAILED: organization_features for finance still present';
  end if;
  if exists (select 1 from public.roles where scope = 'organization' and key = 'accountant') then
    raise exception 'ROLLBACK_VERIFY_FAILED: accountant role still present';
  end if;
  if to_regprocedure('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)') is null then
    raise exception 'ROLLBACK_VERIFY_FAILED: create_organization missing after restore';
  end if;
  if pg_get_functiondef('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)'::regprocedure)
       not like '%p.features ? f.key%' then
    raise exception 'ROLLBACK_VERIFY_FAILED: restored create_organization lost the plan-features gate (#27)';
  end if;
  raise notice 'ROLLBACK_PHASE11_OK';
end $$;

commit;

-- Post-run manual checks (read-only): see README.md "فحوص التحقق".
-- Then mark 20261224050000 reverted via supabase migration repair.

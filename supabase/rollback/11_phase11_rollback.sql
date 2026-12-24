-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · phase11 · phase11
-- Reverts migration 20261224050000. NOT a casual down-migration: after real data
-- exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order:
-- 070000, 12, 11, 043100, 043000, 10, 09, 08, 07, 06.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'phase11';
-- and, when phase tables/related rows are non-empty, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224050000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _total bigint := 0; _n bigint; _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'phase11' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''phase11'' in this session first (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224050000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    null; -- no migration ledger: order guard below still applies
  end if;
  -- Hard order guard when the migration ledger is absent: a later
  -- phase's signature object must already be gone.
  if to_regclass('public.notifications') is not null or to_regprocedure('public.notifications') is not null then
    raise exception 'ROLLBACK_OUT_OF_ORDER: phase12 objects still present; roll back later phases first, in reverse order';
  end if;
  if to_regclass('public.payment_allocations') is not null then
    execute 'select count(*) from public.payment_allocations' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.invoice_lines') is not null then
    execute 'select count(*) from public.invoice_lines' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.invoice_installments') is not null then
    execute 'select count(*) from public.invoice_installments' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.finance_corrections') is not null then
    execute 'select count(*) from public.finance_corrections' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.student_payments') is not null then
    execute 'select count(*) from public.student_payments' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.student_invoices') is not null then
    execute 'select count(*) from public.student_invoices' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.student_discounts') is not null then
    execute 'select count(*) from public.student_discounts' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.fee_items') is not null then
    execute 'select count(*) from public.fee_items' into _n; _total := _total + _n;
    end if;
  if to_regclass('public.finance_number_sequences') is not null then
    execute 'select count(*) from public.finance_number_sequences' into _n; _total := _total + _n;
    end if;
  execute $q$select count(*) from public.user_permission_overrides where permission_key in ('finance.view','finance.manage','finance.invoice','finance.collect','finance.correct')$q$ into _n; _total := _total + _n;
  execute $q$select count(*) from public.user_roles ur join public.roles r on r.id = ur.role_id where r.key = 'accountant' and r.scope = 'organization'$q$ into _n; _total := _total + _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

-- Policies on phase tables first: some reference phase functions
-- (e.g. notifications_read -> notification_visible), and some phase
-- functions take a phase table's row type, so neither order alone works.
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies
            where schemaname = 'public' and tablename in ('payment_allocations','invoice_lines','invoice_installments','finance_corrections','student_payments','student_invoices','student_discounts','fee_items','finance_number_sequences') loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

do $$ declare r record; begin
  for r in select t.tgname, c.relname from pg_trigger t
            join pg_class c on c.oid = t.tgrelid
            join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and not t.tgisinternal
              and c.relname in ('payment_allocations','invoice_lines','invoice_installments','finance_corrections','student_payments','student_invoices','student_discounts','fee_items','finance_number_sequences') loop
    execute format('drop trigger %I on public.%I', r.tgname, r.relname);
  end loop;
end $$;

-- Drop phase functions by exact catalog signature (no CASCADE).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'cancel_student_invoice' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_student_invoice' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'finance_feature_enabled' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'finance_other_holder' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'finance_summary' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'issue_student_invoice' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'next_finance_number' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'record_student_payment' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'refresh_invoice_payments' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'require_finance_feature' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_fee_item' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_student_discount' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'set_discount_status' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'set_fee_item_status' loop
    execute format('drop function %s', r.sig); end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'void_student_payment' loop
    execute format('drop function %s', r.sig); end loop;
end $$;

-- Child tables first; plain DROP (no CASCADE): an unknown dependent
-- object fails the whole transaction instead of being destroyed.
drop table if exists public.payment_allocations;
drop table if exists public.invoice_lines;
drop table if exists public.invoice_installments;
drop table if exists public.finance_corrections;
drop table if exists public.student_payments;
drop table if exists public.student_invoices;
drop table if exists public.student_discounts;
drop table if exists public.fee_items;
drop table if exists public.finance_number_sequences;

-- Accountant starter role was added to existing organizations by
-- phase 11 (assignments counted in preflight).
delete from public.user_roles where role_id in
  (select id from public.roles where key = 'accountant' and scope = 'organization');
delete from public.roles where key = 'accountant' and scope = 'organization';
delete from public.role_permissions where permission_key in ('finance.view','finance.manage','finance.invoice','finance.collect','finance.correct');
delete from public.user_permission_overrides where permission_key in ('finance.view','finance.manage','finance.invoice','finance.collect','finance.correct');
delete from public.permissions where key in ('finance.view','finance.manage','finance.invoice','finance.collect','finance.correct');
delete from public.organization_features where feature_key = 'finance';
update public.platform_features set is_available = false where key = 'finance';
-- Plan-package cleanup: remove 'finance' from the seeded plans only;
-- custom plans are operator data and are left untouched.
update public.subscription_plans
   set features = coalesce((select jsonb_agg(v) from jsonb_array_elements_text(features) as v where v <> 'finance'), '[]'::jsonb)
 where code in ('starter', 'growth', 'enterprise') and features ? 'finance';

-- Restore create_organization exactly as the previous migration left it.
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

do $$
begin
  if to_regclass('public.payment_allocations') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.payment_allocations still exists'; end if;
  if to_regclass('public.invoice_lines') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.invoice_lines still exists'; end if;
  if to_regclass('public.invoice_installments') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.invoice_installments still exists'; end if;
  if to_regclass('public.finance_corrections') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.finance_corrections still exists'; end if;
  if to_regclass('public.student_payments') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.student_payments still exists'; end if;
  if to_regclass('public.student_invoices') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.student_invoices still exists'; end if;
  if to_regclass('public.student_discounts') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.student_discounts still exists'; end if;
  if to_regclass('public.fee_items') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.fee_items still exists'; end if;
  if to_regclass('public.finance_number_sequences') is not null then raise exception 'ROLLBACK_VERIFY_FAILED: public.finance_number_sequences still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='cancel_student_invoice') then raise exception 'ROLLBACK_VERIFY_FAILED: function cancel_student_invoice still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='create_student_invoice') then raise exception 'ROLLBACK_VERIFY_FAILED: function create_student_invoice still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='finance_feature_enabled') then raise exception 'ROLLBACK_VERIFY_FAILED: function finance_feature_enabled still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='finance_other_holder') then raise exception 'ROLLBACK_VERIFY_FAILED: function finance_other_holder still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='finance_summary') then raise exception 'ROLLBACK_VERIFY_FAILED: function finance_summary still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='issue_student_invoice') then raise exception 'ROLLBACK_VERIFY_FAILED: function issue_student_invoice still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='next_finance_number') then raise exception 'ROLLBACK_VERIFY_FAILED: function next_finance_number still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='record_student_payment') then raise exception 'ROLLBACK_VERIFY_FAILED: function record_student_payment still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='refresh_invoice_payments') then raise exception 'ROLLBACK_VERIFY_FAILED: function refresh_invoice_payments still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='require_finance_feature') then raise exception 'ROLLBACK_VERIFY_FAILED: function require_finance_feature still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='save_fee_item') then raise exception 'ROLLBACK_VERIFY_FAILED: function save_fee_item still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='save_student_discount') then raise exception 'ROLLBACK_VERIFY_FAILED: function save_student_discount still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='set_discount_status') then raise exception 'ROLLBACK_VERIFY_FAILED: function set_discount_status still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='set_fee_item_status') then raise exception 'ROLLBACK_VERIFY_FAILED: function set_fee_item_status still exists'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='void_student_payment') then raise exception 'ROLLBACK_VERIFY_FAILED: function void_student_payment still exists'; end if;
  null; -- marker selected after verification below
end $$;

commit;

select 'ROLLBACK_PHASE11_OK' as rollback_marker;

-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · wave324160000
-- Reverts migration 20261225160000 by restoring the prior bodies of
-- membership_is_owner, role_within_authority, role_is_editable,
-- user_roles_guard, invite_member, set_membership_status,
-- delete_role, remove_user_role, set_permission_override,
-- remove_permission_override, accept_invitations,
-- notify_membership_invited, record_student_payment, log_activity
-- and enforce_plan_limits verbatim from the migrations that last
-- defined them, restoring the registration_codes_read policy to
-- registration.view, restoring the plan-limit and membership-notify
-- triggers to status-only, and dropping the guard triggers/
-- functions the migration added (user_roles_owner_delete_guard,
-- devices_guard, student_applicant_guard, auth_users_email_sync /
-- sync_user_account_email) plus the invitation-consent RPCs
-- (list_my_invitations, respond_to_invitation). Strict reverse
-- order: roll back any later migration first.
-- NOT a casual down-migration: after real data exists, recovery is
-- a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md).
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'wave324160000';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_WAVE324_RBAC_FINDINGS';
-- This rollback reopens the wave324 SQL/RBAC findings: non-owner
-- owner minting via invite, owner membership-status changes by
-- non-owners, role removal/deletion without an authority ceiling,
-- sensitive denies against admins, governance-grant removal by
-- non-owners, bulk auto-accept of invitations without consent
-- (expired invitations unrenewable, blocked ones silently skipped,
-- user_accounts.email unsynced), viewer-readable registration
-- codes, voided-payment idempotency success, log_activity
-- impersonation/flooding, oracle helper answers to strangers,
-- payment-before-invoice dates, unbounded devices, and the
-- applicant/organization-move subscription-limit gaps.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261225160000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'wave324160000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''wave324160000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_WAVE324_RBAC_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261225160000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
end $$;

drop trigger if exists user_roles_owner_delete_guard on public.user_roles;
drop function if exists public.user_roles_owner_delete_guard();
drop trigger if exists devices_guard on public.devices;
drop function if exists public.devices_guard();
drop trigger if exists students_applicant_guard on public.students;
drop function if exists public.student_applicant_guard();
drop trigger if exists auth_users_email_sync on auth.users;
drop function if exists public.sync_user_account_email();
drop function if exists public.list_my_invitations();
drop function if exists public.respond_to_invitation(uuid, boolean);

create or replace function public.membership_is_owner(_org uuid, _membership uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.organization_id = _org and ur.membership_id = _membership
      and ur.scope_type = 'organization'
      and r.key = 'owner' and r.is_system and r.scope = 'organization')
$$;
revoke execute on function public.membership_is_owner(uuid, uuid) from public, anon;
grant execute on function public.membership_is_owner(uuid, uuid) to authenticated, service_role;

create or replace function public.role_within_authority(_org uuid, _role uuid, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.roles r where r.id = _role and r.organization_id = _org and r.scope = 'organization')
    and not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = _role and not public.has_permission_raw(_org, rp.permission_key, _branch))
$$;
revoke execute on function public.role_within_authority(uuid, uuid, uuid) from public, anon;
grant execute on function public.role_within_authority(uuid, uuid, uuid) to authenticated, service_role;

create or replace function public.role_is_editable(_role uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.roles r where r.id = _role and not r.is_system and r.scope = 'organization')
$$;
revoke execute on function public.role_is_editable(uuid) from public, anon;
grant execute on function public.role_is_editable(uuid) to authenticated, service_role;

create or replace function public.user_roles_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.roles;
begin
  select * into r from public.roles where id = new.role_id;
  if r.id is null then raise exception 'NOT_FOUND'; end if;
  if r.organization_id is distinct from new.organization_id then raise exception 'ROLE_TENANT_MISMATCH'; end if;
  if (r.scope = 'platform') <> (new.scope_type = 'platform') then raise exception 'ROLE_SCOPE_MISMATCH'; end if;
  new.assigned_by := coalesce(auth.uid(), new.assigned_by);
  return new;
end $$;
revoke execute on function public.user_roles_guard() from public, anon, authenticated;

create or replace function public.invite_member(
  _org uuid, _full_name text, _email text, _role_id uuid,
  _scope_type text default 'organization', _branch_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _person uuid; _membership uuid; _mail text := lower(btrim(_email));
begin
  if not public.has_permission(_org, 'users.create') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if _scope_type not in ('organization','branch') then raise exception 'INVALID_SCOPE'; end if;
  if (_scope_type = 'branch') <> (_branch_id is not null) then raise exception 'BRANCH_REQUIRED'; end if;
  if _role_id is not null then
    if not public.has_permission(_org, 'users.assign_roles', _branch_id) or not public.role_within_authority(_org, _role_id, _branch_id) then
      raise exception 'ROLE_EXCEEDS_AUTHORITY' using errcode = '42501';
    end if;
  end if;
  if exists (select 1 from public.organization_memberships where organization_id = _org and lower(invite_email) = _mail and status <> 'archived') then
    raise exception 'MEMBER_EXISTS';
  end if;
  insert into public.persons (organization_id, full_name, email, created_by)
  values (_org, btrim(_full_name), _mail, auth.uid()) returning id into _person;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_by)
  values (_org, _person, _mail, 'invited', auth.uid()) returning id into _membership;
  if _role_id is not null then
    insert into public.user_roles (organization_id, membership_id, role_id, scope_type, branch_id, assigned_by)
    values (_org, _membership, _role_id, _scope_type, _branch_id, auth.uid());
  end if;
  return _membership;
end $$;
revoke execute on function public.invite_member(uuid, text, text, uuid, text, uuid) from public, anon;
grant execute on function public.invite_member(uuid, text, text, uuid, text, uuid) to authenticated, service_role;

create or replace function public.set_membership_status(_membership uuid, _status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.organization_memberships; _new text;
begin
  select * into m from public.organization_memberships where id = _membership;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.has_permission(m.organization_id, 'users.suspend') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if _status not in ('active','suspended','archived') then raise exception 'INVALID_STATUS'; end if;
  if m.user_id = auth.uid() then raise exception 'CANNOT_CHANGE_SELF'; end if;
  if exists (select 1 from public.user_roles ur where ur.membership_id = m.id
             and not public.role_within_authority(m.organization_id, ur.role_id, ur.branch_id)) then
    raise exception 'ROLE_EXCEEDS_AUTHORITY' using errcode = '42501';
  end if;
  if _status <> 'active'
     and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.membership_id = m.id and r.key = 'owner')
     and not exists (
       select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
       join public.organization_memberships o on o.id = ur.membership_id
       where o.organization_id = m.organization_id and r.key = 'owner' and o.id <> m.id and o.status in ('active','invited')) then
    raise exception 'LAST_OWNER';
  end if;
  _new := case when _status = 'active' and m.user_id is null then 'invited' else _status end;
  update public.organization_memberships
     set status = _new, suspended_at = case when _new = 'suspended' then now() else null end
   where id = _membership;
end $$;
revoke execute on function public.set_membership_status(uuid, text) from public, anon;
grant execute on function public.set_membership_status(uuid, text) to authenticated, service_role;

create or replace function public.delete_role(_role uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.roles;
begin
  select * into _r from public.roles where id = _role;
  if not found or _r.organization_id is null or _r.is_system
     or not public.has_permission(_r.organization_id, 'roles.delete') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_roles where role_id = _role) then
    raise exception 'ROLE_IN_USE';
  end if;
  delete from public.roles where id = _role;
end $$;
revoke execute on function public.delete_role(uuid) from public, anon;
grant execute on function public.delete_role(uuid) to authenticated, service_role;

create or replace function public.remove_user_role(_assignment uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.user_roles; _r public.roles;
begin
  select * into _a from public.user_roles where id = _assignment;
  if not found or _a.organization_id is null
     or _a.membership_id = public.current_membership(_a.organization_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _r from public.roles where id = _a.role_id;
  if not (( _a.scope_type = 'organization'
            and public.has_permission(_a.organization_id, 'users.assign_roles'))
       or (_a.scope_type = 'branch'
            and public.has_permission(
                  _a.organization_id, 'users.assign_roles', _a.branch_id))
       or (_a.scope_type = 'department'
            and public.has_permission_in_department(
                  _a.organization_id, 'users.assign_roles', _a.department_id))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _r.key = 'owner' and _r.is_system
     and not public.membership_is_owner(
           _a.organization_id, public.current_membership(_a.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- protect_last_owner trigger still guards the final owner row.
  delete from public.user_roles where id = _assignment;
end $$;
revoke execute on function public.remove_user_role(uuid) from public, anon;
grant execute on function public.remove_user_role(uuid) to authenticated, service_role;

create or replace function public.set_permission_override(
  _org uuid, _membership uuid, _permission_key text, _effect text,
  _branch uuid default null, _reason text default null,
  _expires_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _existing public.user_permission_overrides; _id uuid;
begin
  if _effect not in ('grant', 'deny')
     or _membership = public.current_membership(_org)
     or public.membership_is_owner(_org, _membership)
     or not exists (select 1 from public.organization_memberships m
                     where m.id = _membership and m.organization_id = _org)
     or not exists (select 1 from public.permissions p
                     where p.key = _permission_key and p.scope = 'organization')
     or (_expires_at is not null and _expires_at <= now())
     or (_branch is not null and not exists (
           select 1 from public.branches b
            where b.id = _branch and b.organization_id = _org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Management authority bound to the override's branch: org-wide
  -- manage for org overrides, manage-in-branch for branch overrides.
  -- A branch deny on permissions.manage therefore blocks touching
  -- that branch's overrides (g2-04 F5).
  if not public.has_permission(_org, 'permissions.manage', _branch)
     or not public.membership_in_caller_scope(
          _org, _membership, 'permissions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Both grant and deny require holding the permission in the same
  -- scope (deny mirror of the grant ceiling, g2-06 F3).
  if not public.has_permission(_org, _permission_key, _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Organization-wide deny of sensitive admin permissions: owner only.
  if _effect = 'deny' and _branch is null
     and _permission_key in ('permissions.manage', 'users.assign_roles',
                             'organizations.manage', 'subscriptions.manage')
     and not public.membership_is_owner(
           _org, public.current_membership(_org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _existing from public.user_permission_overrides
   where membership_id = _membership and permission_key = _permission_key
     and branch_id is not distinct from _branch;
  if found and _existing.effect = 'deny'
     and _existing.created_by is distinct from auth.uid()
     and not public.membership_is_owner(
           _org, public.current_membership(_org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_permission_overrides
   where membership_id = _membership and permission_key = _permission_key
     and branch_id is not distinct from _branch;
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, branch_id,
     reason, expires_at, created_by)
  values (_org, _membership, _permission_key, _effect, _branch,
          nullif(btrim(coalesce(_reason, '')), ''), _expires_at, auth.uid())
  returning id into _id;
  return _id;
end $$;
revoke execute on function public.set_permission_override(uuid, uuid, text, text, uuid, text, timestamptz) from public, anon;
grant execute on function public.set_permission_override(uuid, uuid, text, text, uuid, text, timestamptz) to authenticated, service_role;

drop policy if exists registration_codes_read on public.registration_codes;
create policy registration_codes_read on public.registration_codes for select to authenticated
  using (public.has_permission(organization_id, 'registration.view'));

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

create or replace function public.log_activity(_org uuid, _activity text, _metadata jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if coalesce(_activity, '') !~ '^[a-z][a-z0-9_.]{1,59}$' then
    raise exception 'INVALID_ACTIVITY';
  end if;
  if _org is not null and public.current_membership(_org) is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if octet_length(coalesce(_metadata, '{}'::jsonb)::text) > 2048 then
    raise exception 'INVALID_ACTIVITY';
  end if;
  insert into public.activity_logs (organization_id, user_id, activity, metadata)
  values (_org, auth.uid(), _activity, public.sanitize_metadata(coalesce(_metadata, '{}'::jsonb)))
  returning id into _id;
  return _id;
end $$;
revoke execute on function public.log_activity(uuid, text, jsonb) from public, anon;
grant execute on function public.log_activity(uuid, text, jsonb) to authenticated, service_role;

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

drop trigger if exists branches_enforce_limits on public.branches;
create trigger branches_enforce_limits
  before insert or update of status on public.branches
  for each row execute function public.enforce_plan_limits();
drop trigger if exists memberships_enforce_limits on public.organization_memberships;
create trigger memberships_enforce_limits
  before insert or update of status on public.organization_memberships
  for each row execute function public.enforce_plan_limits();


-- Prior accept_invitations (070000 bulk auto-accept; reopening it is
-- the documented security regression of this rollback).
create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _uid uuid := auth.uid(); _email text := lower(nullif(auth.jwt()->>'email', '')); _n integer := 0;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if _email is null or not public.caller_email_confirmed() then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_accounts where id = _uid and status <> 'active') then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = '42501';
  end if;
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(_email, '@', 1))
  on conflict (id) do update set last_seen_at = now();
  update public.organization_memberships m
     set user_id = _uid, status = 'active', activated_at = now()
   where m.status = 'invited' and m.user_id is null and lower(m.invite_email) = _email
     and m.invited_at > now() - interval '30 days'
     and exists (select 1 from public.organizations o
                 where o.id = m.organization_id and o.status = 'active')
     and not exists (select 1 from public.organization_memberships x
                     where x.organization_id = m.organization_id and x.user_id = _uid);
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.accept_invitations() from public, anon;
grant execute on function public.accept_invitations() to authenticated, service_role;

-- Prior remove_permission_override (070000: no governance-grant guard).
create or replace function public.remove_permission_override(_override uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _o public.user_permission_overrides;
begin
  select * into _o from public.user_permission_overrides where id = _override;
  if not found
     or _o.membership_id = public.current_membership(_o.organization_id)
     or public.membership_is_owner(_o.organization_id, _o.membership_id)
     or not public.has_permission(
          _o.organization_id, 'permissions.manage', _o.branch_id)
     or not public.membership_in_caller_scope(
          _o.organization_id, _o.membership_id, 'permissions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Another admin's deny is removable only by its creator or the owner.
  if _o.effect = 'deny'
     and _o.created_by is distinct from auth.uid()
     and not public.membership_is_owner(
           _o.organization_id, public.current_membership(_o.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_permission_overrides where id = _override;
end $$;
revoke execute on function public.remove_permission_override(uuid) from public, anon;
grant execute on function public.remove_permission_override(uuid) to authenticated, service_role;

-- Prior notify_membership_invited (120000) and its status-only trigger.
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
drop trigger if exists organization_memberships_notify
  on public.organization_memberships;
create trigger organization_memberships_notify
  after insert or update of status on public.organization_memberships
  for each row execute function public.notify_membership_invited();

do $$
begin
  if exists (select 1 from pg_trigger
              where tgname in ('user_roles_owner_delete_guard', 'devices_guard',
                               'students_applicant_guard')
                and not tgisinternal) then
    raise exception 'ROLLBACK_VERIFY_FAILED: wave324 guard trigger still exists';
  end if;
  if to_regprocedure('public.devices_guard()') is not null
     or to_regprocedure('public.student_applicant_guard()') is not null
     or to_regprocedure('public.sync_user_account_email()') is not null
     or to_regprocedure('public.list_my_invitations()') is not null
     or to_regprocedure('public.respond_to_invitation(uuid, boolean)') is not null
     or to_regprocedure('public.user_roles_owner_delete_guard()') is not null then
    raise exception 'ROLLBACK_VERIFY_FAILED: wave324 guard function still exists';
  end if;
  if exists (select 1 from pg_trigger
              where tgname = 'auth_users_email_sync'
                and not tgisinternal) then
    raise exception 'ROLLBACK_VERIFY_FAILED: auth e-mail sync trigger still exists';
  end if;
end $$;

commit;

select 'ROLLBACK_WAVE324160000_OK' as rollback_marker;

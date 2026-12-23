-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · Pre-live hardening 043000
-- Reverts migration 20261224043000_pre_live_hardening.sql back to the
-- phase-10 state (F2 my_org_ids, F4 accept_invitations).
--
-- !!! SECURITY WARNING — THIS SCRIPT REOPENS KNOWN FINDINGS !!!
-- Hardening closed: suspended-organization/account leakage through
-- my_org_ids() (F2), stale (>30d) and suspended-organization invitation
-- acceptance (F4), and anon/authenticated execute on the platform
-- rls_auto_enable() (F5, advisors WARN x2). Rolling back reopens F2/F4.
-- The preferred recovery is a FORWARD FIX. Intended for pre-live /
-- staging / clone teardown, or a consciously approved regression.
--
-- * Run AFTER phase 11 rollback and BEFORE phase 10 rollback: strict
--   reverse order is 11, hardening, 10, 09, 08, 07, 06. Preflight refuses
--   while a later migration is recorded as applied. (Hardening itself is
--   idempotent and may be re-applied at any point after phase 10; that is
--   the normal recovery, not this script.)
-- * One transaction: any failure rolls everything back.
-- * Required in the same session BEFORE running this file:
--     set madrasti.rollback_confirm = 'hardening043000';
--     set madrasti.rollback_allow_security_regression =
--       'I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS';
-- * F3 (org-assets bucket + four storage policies) is NOT undone: the
--   bucket and policies predate hardening (phases 01/06) and hardening
--   only re-asserted them. Dropping them here would break the phase-10
--   state this script restores. Phase-06 rollback owns bucket removal.
-- * F5 is NOT undone: execute on rls_auto_enable() stays revoked from
--   public/anon/authenticated. Re-granting it would only restore the
--   advisors WARN x2; there is no functional need (the event trigger
--   runs as its owner). This is a deliberate one-way compensation.
-- * create_organization is untouched: hardening never redefined it, so
--   the phase-10 gated definition (#27) survives this rollback as-is.
-- * Invitations accepted / memberships activated while hardening was
--   live are NOT undone. Does NOT touch supabase_migrations history;
--   mark 20261224043000 reverted per README.
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

-- ---------------------------------------------------------------- preflight
do $$
declare
  _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'hardening043000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''hardening043000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: restoring pre-hardening my_org_ids/accept_invitations reopens the F2/F4 findings. Prefer a forward fix. See header.';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224043000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    raise notice 'rollback hardening: no supabase_migrations history table; verify applied state manually';
  end if;
  raise notice 'rollback hardening: preflight passed';
end $$;

-- ---------------------------------------------------------------- F2 my_org_ids
-- Restore the phase-01 definition (verbatim). WARNING: membership alone
-- counts again, even for suspended organizations/accounts.
create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_memberships m
  where m.user_id = (select auth.uid()) and m.status = 'active'
$$;
revoke execute on function public.my_org_ids() from public, anon;
grant execute on function public.my_org_ids() to authenticated, service_role;

-- ---------------------------------------------------------------- F4 invitations
-- Restore the phase-06 definition (verbatim): confirmed email still
-- required, but the 30-day expiry and active-organization checks go away.
create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public as $$
declare _uid uuid := auth.uid(); _email text := lower(nullif(auth.jwt()->>'email', '')); _n integer := 0;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if _email is null or not public.caller_email_confirmed() then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(_email, '@', 1))
  on conflict (id) do update set last_seen_at = now();
  update public.organization_memberships m
     set user_id = _uid, status = 'active', activated_at = now()
   where m.status = 'invited' and m.user_id is null and lower(m.invite_email) = _email
     and not exists (select 1 from public.organization_memberships x
                     where x.organization_id = m.organization_id and x.user_id = _uid);
  get diagnostics _n = row_count;
  return _n;
end $$;
revoke execute on function public.accept_invitations() from public, anon;
grant execute on function public.accept_invitations() to authenticated, service_role;

-- ---------------------------------------------------------------- verification
do $$
begin
  if pg_get_functiondef('public.my_org_ids()'::regprocedure) like '%o.status = ''active''%' then
    raise exception 'ROLLBACK_VERIFY_FAILED: my_org_ids still has the hardening active-organization check';
  end if;
  if pg_get_functiondef('public.accept_invitations()'::regprocedure) like '%30 days%' then
    raise exception 'ROLLBACK_VERIFY_FAILED: accept_invitations still has the hardening 30-day expiry';
  end if;
  if pg_get_functiondef('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)'::regprocedure)
       not like '%p.features ? f.key%' then
    raise exception 'ROLLBACK_VERIFY_FAILED: create_organization lost the plan-features gate (#27)';
  end if;
  raise notice 'ROLLBACK_HARDENING043000_OK — WARNING: F2/F4 findings reopened; F3 bucket/policies and F5 revoke intentionally kept';
end $$;

commit;

-- Post-run manual checks (read-only): see README.md "فحوص التحقق".
-- Then mark 20261224043000 reverted via supabase migration repair.

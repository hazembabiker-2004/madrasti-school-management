-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · hardening043000 · pre-live hardening (reduced)
-- Reverts migration 20261224043000. NOT a casual down-migration: after real data
-- exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order:
-- 070000, 12, 11, 043100, 043000, 10, 09, 08, 07, 06.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'hardening043000';
-- and, when phase tables/related rows are non-empty, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS';
-- This rollback reopens closed findings; never expose the result to users.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224043000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _total bigint := 0; _n bigint; _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'hardening043000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''hardening043000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224043000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    null; -- no migration ledger: order guard below still applies
  end if;
  -- Hard order guard when the migration ledger is absent: a later
  -- phase's signature object must already be gone.
  if to_regclass('public.org_assets_object_count(uuid)') is not null or to_regprocedure('public.org_assets_object_count(uuid)') is not null then
    raise exception 'ROLLBACK_OUT_OF_ORDER: 043100 storage objects still present; roll back later phases first, in reverse order';
  end if;


  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

-- Restore my_org_ids() to the phase-01 core form and
-- accept_invitations() to the phase-06 form. The validated
-- subscription caps stay validated: validation is not a schema change
-- and un-validating would only weaken enforcement.
create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select m.organization_id from public.organization_memberships m
  where m.user_id = (select auth.uid()) and m.status = 'active'
$$;

create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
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

do $$
begin


  null; -- marker selected after verification below
end $$;

commit;

select 'ROLLBACK_HARDENING043000_OK' as rollback_marker;

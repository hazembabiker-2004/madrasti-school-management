-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · Pre-live hardening (20261224043000)
-- Reverts to the phase-10 state. Run ONLY after phase 11 is rolled back
-- and before phase 10 (strict reverse order, README.md).
--
-- WARNING: this reopens the findings hardening closed — suspended-org /
-- suspended-account reads via my_org_ids(), stale (>30d) and suspended-org
-- invitations, Supabase default-privilege auto-grants on future objects,
-- and rls_auto_enable execute for anon/authenticated. Storage bucket and
-- org-assets policies are left as hardening set them (identical to the
-- reviewed phase-01/06 definitions; removing them would only widen risk).
-- Prefer a forward fix. One transaction; refuses without, same session:
--   set madrasti.rollback_confirm = 'prelive_hardening';
--   set madrasti.rollback_allow_security_regression =
--     'I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS';
-- Migration history is not touched; mark reverted afterwards (README).
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'prelive_hardening' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''prelive_hardening'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: hardening rollback reopens F2/F4/F5/F6; set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224043000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    raise notice 'rollback prelive_hardening: no supabase_migrations history table; verify applied state manually';
  end if;
end $$;

-- F2: phase-01 my_org_ids (active membership only).
create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_memberships m
  where m.user_id = (select auth.uid()) and m.status = 'active'
$$;
revoke execute on function public.my_org_ids() from public, anon;
grant execute on function public.my_org_ids() to authenticated, service_role;

-- F4: phase-06 accept_invitations (confirmed email, no expiry/org check).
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

-- F5: restore Supabase-style default-privilege auto-grants.
alter default privileges in schema public
  grant all on tables to anon, authenticated;
alter default privileges in schema public
  grant all on sequences to anon, authenticated;
alter default privileges in schema public
  grant execute on functions to anon, authenticated;

-- F6: restore platform helper execute (advisor warnings return).
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'grant execute on function public.rls_auto_enable() to anon, authenticated';
  end if;
end $$;

do $$
begin
  if pg_get_functiondef('public.my_org_ids()'::regprocedure) like '%ua.status%' then
    raise exception 'ROLLBACK_VERIFY_FAILED: my_org_ids still hardened';
  end if;
  raise notice 'ROLLBACK_PRELIVE_HARDENING_OK — WARNING: F2/F4/F5/F6 reopened; do not expose to users';
end $$;

commit;

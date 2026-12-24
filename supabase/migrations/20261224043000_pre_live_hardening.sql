-- =====================================================================
-- MADRASTI · Pre-live hardening, reduced (between phase 10 and phase 11)
-- Canonical migration source: supabase/migrations/ (see
-- docs/database-security.md). Source: clean-review/phase67-fixes
-- 20261224043000_pre_live_hardening.sql, reduced for the unified tree:
--   * F5 (default privileges) and F6 (rls_auto_enable) are NOT repeated
--     here: the phase-01 guard (20261223233659) already revoked both
--     before any table existed, and check:sql forbids
--     `alter default privileges` outside that guard.
--   * F3 (loose org-assets policy re-assert, folder-only name check) is
--     NOT repeated here: 20261224043100 pins the exact object-name
--     shape immediately after this file, so re-asserting the looser
--     form first would only widen the window it then closes.
-- What remains, unchanged from the source:
--   F2  my_org_ids() requires an active organization and account;
--   F4  accept_invitations() refuses invitations older than 30 days
--       and invitations into a non-active organization;
--   F7  the phase-06 subscription caps are validated.
-- Every statement is safe to re-run (create or replace function,
-- validate constraint), so a partially applied run can be completed
-- by applying this file again.
--
-- Effect of F2 on the "suspended organization" screen: direct table
-- reads guarded only by my_org_ids() now return nothing to a member
-- of a suspended/archived organization or to a suspended account.
-- The explanation screen is fed by my_context(), a security definer
-- RPC that does not use my_org_ids() and deliberately still lists the
-- caller's active memberships in non-archived organizations.
-- =====================================================================

-- ---------------------------------------------------------------- F2 my_org_ids
-- Same contract as current_membership(): an active membership only counts
-- while the organization and the account are both active. Policies that
-- relied on my_org_ids() alone (organization/settings/features/logo reads)
-- no longer leak to suspended organizations or suspended accounts.
create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select m.organization_id
  from public.organization_memberships m
  join public.organizations o on o.id = m.organization_id
  join public.user_accounts ua on ua.id = m.user_id
  where m.user_id = (select auth.uid())
    and m.status = 'active' and o.status = 'active' and ua.status = 'active'
$$;
revoke execute on function public.my_org_ids() from public, anon;
grant execute on function public.my_org_ids() to authenticated, service_role;

-- ---------------------------------------------------------------- F4 invitations
-- Phase 06 definition, plus two refusals: an invitation expires 30 days
-- after invited_at (a recycled mailbox must not inherit a stale role), and
-- an invitation into a suspended/archived organization does not activate.
-- Refused invitations stay 'invited' and untouched: re-activating the
-- organization inside the 30-day window lets the same invitation succeed,
-- while an expired one must be archived by an admin before re-inviting
-- (invite_member refuses a second live invitation for the same email).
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

-- ---------------------------------------------------------------- F7 validate caps
-- Phase 06 added the subscription caps NOT VALID so legacy rows could not
-- block it. Before live, prove existing rows satisfy them; a violation
-- fails this migration loudly for operator cleanup instead of leaving
-- unenforced caps. (Rollback leaves them validated; phase-06 rollback
-- drops the constraints entirely.)
alter table public.subscriptions validate constraint subscriptions_override_caps;
alter table public.subscriptions validate constraint subscriptions_period_cap;

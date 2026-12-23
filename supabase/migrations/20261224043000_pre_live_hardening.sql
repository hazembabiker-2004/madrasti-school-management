-- =====================================================================
-- MADRASTI · Pre-live hardening (between phase 10 timetable and phase 11 fees)
-- Canonical migration source: supabase/migrations/ (see docs/database-security.md).
--
-- Closes the findings from the 2026-12-24 Supabase review before any live
-- application. Nothing here creates tables:
--   F3  storage policies for the private org-assets bucket are re-asserted
--       by migration instead of assumed to survive from phase 01;
--   F2  my_org_ids() now requires an active organization and an active
--       account, matching current_membership();
--   F4  accept_invitations() now refuses invitations older than 30 days
--       and invitations into a non-active organization;
--   F5  default privileges no longer auto-grant future public objects to
--       anon/authenticated (tables/sequences) or execute to PUBLIC;
--   F6  public.rls_auto_enable() execute is revoked from anon/authenticated
--       (security-advisor warnings) when the platform function exists.
-- Every statement is safe to re-run (drop policy if exists + create policy,
-- create or replace function, bucket upsert), so a partially applied run can
-- be completed by applying this file again.
--
-- Effect of the F2 change on the "suspended organization" screen:
-- direct table reads guarded only by my_org_ids() (organizations,
-- organization_settings, organization_features, the org-assets logo read)
-- now return nothing to a member of a suspended/archived organization or
-- to a suspended account, instead of leaking those rows. The explanation
-- screen itself is unaffected: it is fed by my_context(), a security
-- definer RPC that does not use my_org_ids() and deliberately still lists
-- the caller's active memberships in non-archived organizations with name
-- and status, so the UI can still show "this organization is suspended"
-- (pickCurrentOrg in src/lib/org.ts) while every data table stays closed.
-- Platform staff keep their separate platform.organizations.view branch.
-- =====================================================================

-- ---------------------------------------------------------------- F3 storage
-- Re-assert the private logo bucket exactly as phase 06 set it (2 MiB,
-- raster images only, no SVG), in case it was created or widened by hand.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('org-assets', 'org-assets', false, 2097152,
        array['image/png','image/jpeg','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Re-create the four object policies exactly as phase 01 defined them
-- (docs/sql/phase01_core.sql): reads for members of the organization named
-- by the first path folder (or platform organization viewers), writes only
-- with organizations.update on that organization, nothing for anon. If a
-- live project was bootstrapped without phase 01, or its policies were
-- replaced from the dashboard, this restores the reviewed definitions.
drop policy if exists org_assets_read on storage.objects;
create policy org_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'org-assets' and (public.try_uuid((storage.foldername(name))[1]) in (select public.my_org_ids())
         or (select public.has_platform_permission('platform.organizations.view'))));
drop policy if exists org_assets_insert on storage.objects;
create policy org_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
drop policy if exists org_assets_update on storage.objects;
create policy org_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'))
  with check (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
drop policy if exists org_assets_delete on storage.objects;
create policy org_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));

-- ---------------------------------------------------------------- F2 my_org_ids
-- Same contract as current_membership(): an active membership only counts
-- while the organization and the account are both active. Policies that
-- relied on my_org_ids() alone (organization/settings/features/logo reads)
-- no longer leak to suspended organizations or suspended accounts.
create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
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

-- ---------------------------------------------------------------- F5 default privileges
-- Stop the leak at the source: objects created later in public by the
-- migration role no longer inherit full anon/authenticated grants (tables,
-- sequences) or explicit anon/authenticated execute (functions). PostgreSQL
-- cannot remove the built-in PUBLIC execute default for new functions via
-- default privileges, so every future function must still revoke execute
-- from public, anon in its own migration (enforced by check:sql); every
-- future table/sequence grant must likewise be explicit.
-- service_role defaults are untouched. Existing objects keep their grants.
alter default privileges in schema public
  revoke all on tables from anon, authenticated;
alter default privileges in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges in schema public
  revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------- F6 rls_auto_enable
-- Supabase ships public.rls_auto_enable() (security definer event-trigger
-- helper) executable by anon/authenticated, which the security advisors flag
-- twice. It is platform machinery, not an app RPC: revoke direct execute
-- when present. Guarded so fresh/local databases without it still apply.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() '
         || 'from public, anon, authenticated';
  end if;
end $$;

-- ---------------------------------------------------------------- F7 validate caps
-- Phase 06 added the subscription caps NOT VALID so legacy rows could not
-- block it. Before live, prove existing rows satisfy them; a violation
-- fails this migration loudly for operator cleanup instead of leaving
-- unenforced caps. (Rollback leaves them validated; phase-06 rollback
-- drops the constraints entirely.)
alter table public.subscriptions validate constraint subscriptions_override_caps;
alter table public.subscriptions validate constraint subscriptions_period_cap;

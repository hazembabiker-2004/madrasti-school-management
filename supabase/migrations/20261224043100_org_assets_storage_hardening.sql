-- =====================================================================
-- MADRASTI · org-assets storage hardening (after pre_live_hardening)
--
-- Live state when written (2026-12-24, read-only inventory): the project
-- is empty — 0 buckets, 0 storage policies, 0 objects — and the default
-- privileges in public/storage hand anon/authenticated full rights on
-- future tables/functions. This migration therefore creates NO table and
-- exactly ONE function, and revokes that function's default EXECUTE from
-- public/anon in the same file.
--
-- What it closes on top of phase 06 + 20261224043000_pre_live_hardening:
--   S1  object names are pinned to the exact shape the app generates,
--       <organization uuid>/logo-<digits>.(png|jpg|webp). The previous
--       policies only checked the first folder, so a writer could nest
--       paths (<org>/a/b/c.png), use any extension (logo.svg, logo.html,
--       double extensions), empty segments, or traversal-like segments
--       inside their own folder. Bucket MIME limits check the declared
--       content type, not the name, so the name is pinned here too.
--   S2  a per-organization object cap (10) on INSERT, so one
--       organizations.update holder cannot fill storage with unlimited
--       2 MiB objects. The count runs in a security definer helper
--       because a policy subquery on storage.objects itself would
--       recurse through RLS.
--   S3  organizations.logo_path can only point at the organization's own
--       logo object (or null); previously any text was accepted,
--       including another organization's path or an external URL.
--   S4  fail closed if ANY permissive policy exists on storage.objects
--       besides the four reviewed org_assets policies. Re-creating the
--       four policies (the pre_live_hardening approach) cannot remove a
--       permissive policy added by hand, and permissive policies OR
--       together — one stray "using (bucket_id = 'x' or true)" would
--       silently reopen this bucket, and text-matching its scope cannot
--       prove otherwise. org-assets is the only bucket today, so any
--       other permissive object policy is unreviewed by definition; a
--       future bucket must extend this allowlist in its own migration.
--       Restrictive policies only narrow access and are left alone.
--   S6  platform_settings.logo_path must stay null: no platform-logo
--       object shape or policy exists yet, so the column must not point
--       at an arbitrary path or URL. A platform-logo feature ships its
--       own bucket/policies and relaxes this constraint in that change.
--   S5  the bucket upsert also repairs a renamed bucket (name), not
--       only public/limits/MIME.
--
-- Rollout order (before any branding use): phase 01 creates the four
-- org_assets policies, phase 06 creates the private bucket they guard,
-- 20261224043000 re-asserts both, and this file pins the final shape.
-- The bucket therefore never exists without its policies in the intended
-- sequence; if a step is skipped the bucket stays private with no (or
-- stricter) policies, which fails closed. Do not enable logo upload
-- until the stack has been applied through this file.
--
-- Safe to re-run: bucket upsert, drop policy if exists + create policy,
-- create or replace function, constraint added only when absent.
-- =====================================================================

-- ------------------------------------------------------------------- S5/S1
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('org-assets', 'org-assets', false, 2097152,
        array['image/png','image/jpeg','image/webp'])
on conflict (id) do update
  set name = excluded.name,
      public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------- S2
-- Count of one organization's logo objects, for the INSERT cap below.
-- Returns a value above the cap for callers without organizations.update
-- on that organization, so the helper cannot be used through RPC to
-- probe another organization's object count.
create or replace function public.org_assets_object_count(_org uuid) returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when _org is null
      or not public.has_permission(_org, 'organizations.update')
    then 9223372036854775807::bigint
    else (
      select count(*)
      from storage.objects o
      where o.bucket_id = 'org-assets'
        and o.name like _org::text || '/logo-%'
    )
  end
$$;
revoke execute on function public.org_assets_object_count(uuid) from public, anon;
grant execute on function public.org_assets_object_count(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------- S1
-- The name pattern is the whole contract: lowercase organization uuid,
-- one file segment, logo-<1-20 digits>, raster extension only. Reads
-- stay member-or-platform-viewer; writes stay organizations.update on
-- the organization named by the path; nothing for anon. INSERT also
-- enforces the per-organization cap (S2); UPDATE cannot increase the
-- object count, so it needs no cap, but its new name must still match
-- the pattern and stay in the same organization's folder.
drop policy if exists org_assets_read on storage.objects;
create policy org_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'org-assets'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo-[0-9]{1,20}\.(png|jpg|webp)$'
    and (public.try_uuid((storage.foldername(name))[1]) in (select public.my_org_ids())
         or (select public.has_platform_permission('platform.organizations.view'))));
drop policy if exists org_assets_insert on storage.objects;
create policy org_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-assets'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo-[0-9]{1,20}\.(png|jpg|webp)$'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update')
    and public.org_assets_object_count(public.try_uuid((storage.foldername(name))[1])) < 10);
drop policy if exists org_assets_update on storage.objects;
create policy org_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'org-assets'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo-[0-9]{1,20}\.(png|jpg|webp)$'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'))
  with check (bucket_id = 'org-assets'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo-[0-9]{1,20}\.(png|jpg|webp)$'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
drop policy if exists org_assets_delete on storage.objects;
create policy org_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'org-assets'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/logo-[0-9]{1,20}\.(png|jpg|webp)$'
    and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));

-- ---------------------------------------------------------------------- S4
do $$
declare stray text;
begin
  select string_agg(policyname, ', ' order by policyname) into stray
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and permissive = 'PERMISSIVE'
    and policyname not in
      ('org_assets_read', 'org_assets_insert', 'org_assets_update', 'org_assets_delete');
  if stray is not null then
    raise exception
      'ORG_ASSETS_STRAY_POLICY: review and drop permissive storage.objects policies before applying: %',
      stray;
  end if;
end $$;

-- ---------------------------------------------------------------------- S3
-- Fails closed if legacy rows already hold a foreign/invalid logo_path:
-- clean those rows first (set logo_path = null or to the organization's
-- own object), then re-apply.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'organizations_logo_path_own_object'
      and conrelid = 'public.organizations'::regclass
  ) then
    alter table public.organizations
      add constraint organizations_logo_path_own_object check (
        logo_path is null
        or logo_path ~ ('^' || id::text || '/logo-[0-9]{1,20}\.(png|jpg|webp)$')
      );
  end if;
end $$;

-- ---------------------------------------------------------------------- S6
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'platform_settings_logo_path_unset'
      and conrelid = 'public.platform_settings'::regclass
  ) then
    alter table public.platform_settings
      add constraint platform_settings_logo_path_unset check (logo_path is null);
  end if;
end $$;

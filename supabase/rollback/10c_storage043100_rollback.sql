-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · storage043100 · org-assets storage hardening
-- Reverts migration 20261224043100. NOT a casual down-migration: after real data
-- exists, recovery is a FORWARD FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order:
-- 070000, 12, 11, 043100, 043000, 10, 09, 08, 07, 06.
-- One transaction; refuses without, in the same session:
--   set madrasti.rollback_confirm = 'storage043100';
-- and, when phase tables/related rows are non-empty, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_STORAGE_FINDINGS';
-- This rollback reopens closed findings; never expose the result to users.
-- Migration history is not touched; mark reverted afterwards:
--   supabase migration repair --status reverted 20261224043100
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _total bigint := 0; _n bigint; _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'storage043100' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''storage043100'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_STORAGE_FINDINGS' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224043100'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  else
    null; -- no migration ledger: order guard below still applies
  end if;
  -- Hard order guard when the migration ledger is absent: a later
  -- phase's signature object must already be gone.
  if to_regclass('public.fee_items') is not null or to_regprocedure('public.fee_items') is not null then
    raise exception 'ROLLBACK_OUT_OF_ORDER: phase11 objects still present; roll back later phases first, in reverse order';
  end if;

  execute $q$select count(*) from storage.objects where bucket_id = 'org-assets'$q$ into _n; _total := _total + _n;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

-- Restore the phase-06 org-assets policies (folder-scoped) that the
-- exact-name pin replaced. The bucket itself stays: it predates this
-- migration (phase 06) and storage objects are never deleted by SQL.
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_read') then
    execute 'drop policy org_assets_read on storage.objects';
  end if;
end $$;
create policy org_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'org-assets'
         and array_length(storage.foldername(name), 1) = 1
         and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
         and (public.try_uuid((storage.foldername(name))[1]) in (select public.my_org_ids())
              or (select public.has_platform_permission('platform.organizations.view'))));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_insert') then
    execute 'drop policy org_assets_insert on storage.objects';
  end if;
end $$;
create policy org_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-assets'
              and array_length(storage.foldername(name), 1) = 1
              and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
              and public.has_permission(
                    public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_update') then
    execute 'drop policy org_assets_update on storage.objects';
  end if;
end $$;
create policy org_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'org-assets'
         and array_length(storage.foldername(name), 1) = 1
         and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
         and public.has_permission(
               public.try_uuid((storage.foldername(name))[1]), 'organizations.update'))
  with check (bucket_id = 'org-assets'
              and array_length(storage.foldername(name), 1) = 1
              and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
              and public.has_permission(
                    public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage'
             and tablename = 'objects' and policyname = 'org_assets_delete') then
    execute 'drop policy org_assets_delete on storage.objects';
  end if;
end $$;
create policy org_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'org-assets'
         and array_length(storage.foldername(name), 1) = 1
         and name ~ '^[0-9a-fA-F-]{36}/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$'
         and public.has_permission(
               public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
alter table public.organizations drop constraint if exists organizations_logo_path_own_object;
alter table public.platform_settings drop constraint if exists platform_settings_logo_path_unset;
-- Drop phase functions by exact catalog signature (no CASCADE).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'org_assets_object_count' loop
    execute format('drop function %s', r.sig); end loop;
end $$;

do $$
begin

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='org_assets_object_count') then raise exception 'ROLLBACK_VERIFY_FAILED: function org_assets_object_count still exists'; end if;
  null; -- marker selected after verification below
end $$;

commit;

select 'ROLLBACK_STORAGE043100_OK' as rollback_marker;

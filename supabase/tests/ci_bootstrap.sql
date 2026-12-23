-- CI-only stand-ins for the Supabase-managed auth/storage schemas.
-- Never apply this file to a real Supabase project: there, auth and storage
-- already exist with their own tables, roles and policies.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;
create schema if not exists storage;
create extension if not exists pgcrypto;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);

create or replace function auth.jwt() returns jsonb
language sql stable set search_path = pg_catalog as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

create or replace function auth.uid() returns uuid
language sql stable set search_path = pg_catalog as $$
  select nullif(auth.jwt()->>'sub', '')::uuid
$$;

create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  owner uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table storage.objects enable row level security;

create or replace function storage.foldername(_name text) returns text[]
language sql immutable set search_path = pg_catalog as $$
  select case
    when _name is null or position('/' in _name) = 0 then '{}'::text[]
    else string_to_array(left(_name, length(_name) - position('/' in reverse(_name))), '/')
  end
$$;

grant usage on schema public, auth, storage to anon, authenticated, service_role;

-- Mirror the live Supabase platform helper: SECURITY DEFINER event-trigger
-- function rls_auto_enable() (EXECUTE to PUBLIC by default, the two live
-- advisor WARNs) plus the ensure_rls event trigger that auto-enables RLS on
-- new public tables. The baseline migration must revoke its EXECUTE from
-- public/anon/authenticated without breaking ensure_rls (T19f).
create or replace function public.rls_auto_enable() returns event_trigger
language plpgsql security definer set search_path = pg_catalog as $$
declare cmd record;
begin
  for cmd in select * from pg_event_trigger_ddl_commands() loop
    if cmd.command_tag = 'CREATE TABLE' and cmd.schema_name = 'public' then
      execute format('alter table %s enable row level security', cmd.object_identity);
    end if;
  end loop;
exception when others then
  raise log 'rls_auto_enable: %', sqlerrm;
end $$;
drop event trigger if exists ensure_rls;
create event trigger ensure_rls on ddl_command_end
  when tag in ('CREATE TABLE') execute function public.rls_auto_enable();

-- Mirror live Supabase default privileges (pg_default_acl, verified
-- read-only 2026-12-24): every new table/sequence in public is granted in
-- full to anon, authenticated and service_role, and every new function is
-- EXECUTE-able by them (plus PUBLIC by Postgres default), unless the
-- migration revokes the defaults and/or the object grants. Without this,
-- CI on vanilla Postgres is blind to least-privilege grant regressions:
-- information_schema grant views alone would also miss PUBLIC grants, so
-- T19 checks has_table_privilege/has_column_privilege and pg_default_acl.
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public
  grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public
  grant usage on types to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated;
grant select on storage.buckets to authenticated;
grant all on all tables in schema auth, storage to service_role;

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
-- gen_random_uuid() is core since PG13; pgcrypto is only a fallback
-- for older CI images and is skipped silently where unavailable.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pgcrypto') then
    execute 'create extension if not exists pgcrypto';
  end if;
end $$;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

create or replace function auth.uid() returns uuid
language sql stable as $$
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
language sql immutable as $$
  select case
    when _name is null or position('/' in _name) = 0 then '{}'::text[]
    else string_to_array(left(_name, length(_name) - position('/' in reverse(_name))), '/')
  end
$$;

grant usage on schema public, auth, storage to anon, authenticated, service_role;
-- Explicit EXECUTE: on a fresh database these stand-ins inherit the
-- built-in PUBLIC execute default, but phase01_default_privileges
-- revokes that default for the migration role and the revocation
-- survives ci-rollback's schema reset — without this grant a rehearsal
-- run after quality:db dies with "permission denied for function uid".
-- Supabase grants execute on auth.uid() the same way.
grant execute on function auth.jwt(), auth.uid(), storage.foldername(text)
  to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated;
grant select on storage.buckets to authenticated;
grant all on all tables in schema auth, storage to service_role;

-- Mirror the live Supabase platform state the baseline guard must undo,
-- so CI on vanilla Postgres can see least-privilege regressions:
-- (1) default privileges in public grant every new table/sequence/function
--     in full to anon, authenticated and service_role;
-- (2) public.rls_auto_enable() is a SECURITY DEFINER event-trigger function
--     executable by PUBLIC/anon/authenticated (the two advisor WARNs), wired
--     to the ensure_rls event trigger that enables RLS on new public tables.
-- The first migration (phase01_default_privileges) revokes both; if it is
-- removed or reordered after table creation, tenant_isolation and the
-- privilege assertions fail instead of passing on a permissive-by-default
-- database that vanilla Postgres would otherwise never reproduce.
create or replace function public.rls_auto_enable() returns event_trigger
language plpgsql security definer set search_path = pg_catalog as $$
declare
  cmd record;
begin
  for cmd in select * from pg_event_trigger_ddl_commands()
  loop
    if cmd.command_tag = 'CREATE TABLE' and cmd.schema_name = 'public' then
      execute format('alter table %s enable row level security', cmd.object_identity);
    end if;
  end loop;
end $$;
grant execute on function public.rls_auto_enable() to public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_event_trigger where evtname = 'ensure_rls') then
    drop event trigger ensure_rls;
  end if;
end $$;
create event trigger ensure_rls on ddl_command_end
  when tag in ('CREATE TABLE')
  execute function public.rls_auto_enable();

alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public
  grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on types to anon, authenticated, service_role;
alter default privileges
  grant all on schemas to anon, authenticated, service_role;

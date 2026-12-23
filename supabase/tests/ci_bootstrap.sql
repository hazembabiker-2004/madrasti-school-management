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

-- Simulate the Supabase platform event-trigger function as it exists on
-- a fresh live project (security definer, executable by
-- public/anon/authenticated, advisors WARN x2) so phase 06 + hardening
-- revocations are actually exercised and asserted by the test suites.
create or replace function public.rls_auto_enable() returns event_trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  -- CI stand-in: the real function enables RLS on new public tables.
end $$;
grant execute on function public.rls_auto_enable() to public, anon, authenticated;

grant usage on schema public, auth, storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated;
grant select on storage.buckets to authenticated;
grant all on all tables in schema auth, storage to service_role;

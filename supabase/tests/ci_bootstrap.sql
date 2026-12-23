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
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;

create or replace function storage.foldername(_name text) returns text[]
language sql immutable as $$
  select case
    when _name is null or position('/' in _name) = 0 then '{}'::text[]
    else string_to_array(left(_name, length(_name) - position('/' in reverse(_name))), '/')
  end
$$;

grant usage on schema public, auth, storage to anon, authenticated, service_role;
-- Mirror the live Supabase grants (read-only inventory 2026-12-24): anon and
-- authenticated hold table grants on buckets/objects and RLS policies are
-- the gate, so tests must prove denial by policy, not by missing grants.
grant select, insert, update, delete on storage.objects to anon, authenticated;
grant select, insert, update, delete on storage.buckets to anon, authenticated;
grant all on all tables in schema auth, storage to service_role;

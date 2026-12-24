-- =====================================================================
-- MADRASTI · Phase 01 baseline (guard) — default-privilege lockdown
-- =====================================================================
-- This is the FIRST migration and must run before the phase-01 core
-- baseline (20261223233700) creates any table, sequence or function.
--
-- Why: a fresh Supabase project grants, by default, ALL privileges on
-- every new table in schema public (and SELECT/UPDATE/USAGE on every
-- new sequence, EXECUTE on every new function) to anon, authenticated
-- and service_role. Without this guard every application table is born
-- with full anon/authenticated rights and only RLS stands in the way;
-- the column-level least-privilege grants in the phase-01 grants
-- baseline (20261223233701) would be undone for any table a later
-- migration creates without its own explicit revoke.
--
-- Revoking the defaults first means every object created afterwards —
-- phase 01 and every later phase — is born with no anon/authenticated
-- privileges at all. Each migration then grants exactly what it means
-- to grant, explicitly. service_role defaults are intentionally kept:
-- it is a server-only, RLS-bypassing role and the grants baseline
-- grants it explicitly anyway.
--
-- Scope limit (documented, not hidden): ALTER DEFAULT PRIVILEGES
-- without FOR ROLE rewrites the defaults of the role running the
-- migrations (postgres on Supabase). Objects created later by another
-- role (for example supabase_admin via the dashboard) still inherit
-- that role's permissive defaults, so the explicit per-migration
-- `revoke all ... from anon, authenticated` rule stays mandatory and
-- pg_default_acl must be re-checked after applying (see
-- docs/database-security.md, "Phase 01 baseline").
--
-- The platform event-trigger function public.rls_auto_enable() ships
-- executable by PUBLIC/anon/authenticated, which the Supabase security
-- advisor reports as two WARN lints
-- (anon/authenticated_security_definer_function_executable). Revoking
-- EXECUTE does not stop the ensure_rls event trigger: event triggers
-- run as their owner, not as the role that issued the DDL. The revoke
-- is conditional so this file also applies on vanilla Postgres (CI),
-- where the platform function does not exist.
--
-- Fresh project: let `supabase db push` apply this guard first, then
-- core, then grants, then phase 06 — in filename order, in one window,
-- with public sign-up still closed.
-- Project where phase 01 is ALREADY applied: do not execute the
-- baseline files; verify state and record all three versions with
-- `supabase migration repair --status applied` as documented in
-- docs/database-security.md. Recording this guard asserts the default
-- privileges are already revoked and rls_auto_enable is already
-- non-executable by anon/authenticated — verify before repairing.
-- =====================================================================

alter default privileges in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges in schema public
  revoke all on sequences from public, anon, authenticated;
alter default privileges in schema public
  revoke execute on functions from public, anon, authenticated;
-- PostgreSQL also grants EXECUTE on every new function to PUBLIC by a
-- built-in default that the schema-scoped statement above does not
-- remove (verified on a throwaway Postgres: a probe function still
-- inherited PUBLIC EXECUTE). Only the global form below turns it off
-- for the migration role, in every schema; explicit grants in each
-- migration are unaffected.
alter default privileges
  revoke execute on functions from public;
-- Types and schemas: a new type must not be usable by anon/authenticated
-- by default, and a new schema must not be usable/creatable by them.
-- (Schema default privileges have no IN SCHEMA form; this is the global
-- form for the migration role, like the function form above.)
alter default privileges in schema public
  revoke all on types from public, anon, authenticated;
-- Same built-in PUBLIC default as functions: only the global form
-- removes USAGE on new types from PUBLIC (verified on Postgres).
alter default privileges
  revoke all on types from public;
alter default privileges
  revoke all on schemas from public, anon, authenticated;

do $$
begin
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'rls_auto_enable'
      and p.pronargs = 0
  ) then
    execute 'revoke execute on function public.rls_auto_enable() '
      || 'from public, anon, authenticated';
  end if;
end $$;

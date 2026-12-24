-- =====================================================================
-- MADRASTI · Phase 01 baseline (grants) — canonical migration copy
-- =====================================================================
-- The SQL body below this header is the frozen docs/sql/phase01_grants.sql
-- with exactly one hardening applied: the opening revoke also strips
-- PUBLIC (tables, sequences and function EXECUTE), because phase-01
-- tables must not be born readable through the PUBLIC pseudo-role on a
-- project whose default privileges were permissive. The guard migration
-- (20261223233659) already prevents this for new objects; this is the
-- belt-and-braces revoke for the baseline objects themselves.
-- scripts/check-sql-source.mjs enforces that this is the ONLY divergence
-- from the frozen copy. Do not edit either copy otherwise.
--
-- Fresh project (phase 01 not applied yet): let `supabase db push`
-- apply this baseline in filename order, before phase 06.
--
-- Live project where phase 01 is ALREADY applied: do NOT execute
-- this file against the existing tables. Mark it as applied without
-- executing it, but only after verifying the recorded migration
-- history (supabase_migrations.schema_migrations) and that the
-- phase-01 tables already exist:
--   supabase migration repair --status applied 20261223233701
-- `migration repair` only records the version; it runs no SQL.
-- This grants baseline must be recorded/applied after the core
-- baseline (20261223233700) and before phase 06 (20261223233800).
-- Marking it applied asserts the phase-01 least-privilege grants
-- are already in place on the live project; verify before repairing.
-- Full checklist: docs/database-security.md, "Phase 01 baseline".
-- =====================================================================

-- =====================================================================
-- MADRASTI · Phase 01 · least-privilege table grants
-- The database hands every new table full rights to signed-out and signed-in roles by default.
-- This removes those defaults and leaves only the explicit, column-level rights below, so that
-- protected columns (status, organization_id, is_system, created_by ...) cannot be written directly.
-- Every later migration that creates a table must do the same for that table.
-- =====================================================================
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon;

-- ---------------------------------------------------------------- table privileges
grant all on all tables in schema public to service_role;

grant select on public.platform_settings, public.subscription_plans, public.organizations, public.organization_settings,
  public.subscriptions, public.subscription_invoices, public.platform_features, public.organization_features,
  public.usage_metrics, public.branches, public.departments, public.positions, public.persons, public.user_accounts,
  public.organization_memberships, public.permissions, public.roles, public.role_permissions, public.user_roles,
  public.user_permission_overrides, public.user_branch_access, public.user_department_access, public.identifier_schemes,
  public.identifier_sequences, public.issued_identifiers, public.registration_codes, public.audit_logs,
  public.activity_logs, public.devices, public.support_access_grants to authenticated;

grant update (platform_name_ar, platform_name_en, logo_path, default_language, default_timezone, supported_countries,
  supported_currencies, registration_defaults) on public.platform_settings to authenticated;
grant insert (code, name_ar, name_en, price, currency_code, billing_interval, max_branches, max_users, max_students, features, is_active, sort_order),
      update (name_ar, name_en, price, currency_code, billing_interval, max_branches, max_users, max_students, features, is_active, sort_order)
  on public.subscription_plans to authenticated;
grant update (name, name_en, country_code, currency_code, locale, timezone, logo_path, contact_email, contact_phone, address)
  on public.organizations to authenticated;
grant update (date_format, number_format, week_start, branding) on public.organization_settings to authenticated;
grant insert (organization_id, feature_key, enabled, updated_by), update (enabled, updated_by, updated_at) on public.organization_features to authenticated;
grant insert (organization_id, name, code, address, phone, email, manager_membership_id, status, created_by),
      update (name, code, address, phone, email, manager_membership_id, status) on public.branches to authenticated;
grant insert (organization_id, branch_id, name, code, status, created_by), update (branch_id, name, code, status) on public.departments to authenticated;
grant insert (organization_id, department_id, title), update (department_id, title), delete on public.positions to authenticated;
grant update (full_name, full_name_en, phone, gender, date_of_birth, national_id) on public.persons to authenticated;
grant update (display_name, avatar_url, preferred_locale) on public.user_accounts to authenticated;
grant insert (organization_id, scope, key, name_ar, name_en, description, created_by), update (name_ar, name_en, description), delete on public.roles to authenticated;
grant insert (role_id, permission_key), delete on public.role_permissions to authenticated;
grant insert (organization_id, membership_id, role_id, scope_type, branch_id, department_id), delete on public.user_roles to authenticated;
grant insert (organization_id, membership_id, permission_key, effect, branch_id, reason, expires_at, created_by), delete on public.user_permission_overrides to authenticated;
grant insert (organization_id, membership_id, branch_id, granted_by), delete on public.user_branch_access to authenticated;
grant insert (organization_id, membership_id, department_id, granted_by), delete on public.user_department_access to authenticated;
grant insert (organization_id, name, entity_type, prefix, suffix, separator, include_year, academic_year, include_branch_code,
        include_department_code, sequence_length, start_number, reset_policy, allow_manual, is_active, created_by),
      update (name, prefix, suffix, separator, include_year, academic_year, include_branch_code, include_department_code,
        sequence_length, start_number, reset_policy, allow_manual, is_active) on public.identifier_schemes to authenticated;
grant insert (organization_id, purpose, person_id, expires_at, created_by) on public.registration_codes to authenticated;
grant insert (organization_id, user_id, activity, metadata) on public.activity_logs to authenticated;
grant insert (user_id, platform, device_name, app_version, push_token), update (device_name, app_version, push_token, last_seen_at), delete on public.devices to authenticated;
grant insert (organization_id, grantee_user_id, reason, granted_by, expires_at), update (revoked_at) on public.support_access_grants to authenticated;
-- audit_logs: read only. Rows are written by database triggers and can never be edited or removed through the app.


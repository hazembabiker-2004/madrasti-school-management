-- =====================================================================
-- MADRASTI · Phase 01 baseline (core) — canonical migration copy
-- =====================================================================
-- The SQL body below this header is byte-identical to the frozen
-- docs/sql/phase01_core.sql (scripts/check-sql-source.mjs enforces a comment-only
-- header followed by the exact frozen body). Pre-live amendment 2026-12-24
-- (vuln2 RLS/grants closure): nothing is applied on the live project yet and
-- this baseline is unmerged, so the frozen copies were amended together
-- (default-privilege revokes, rls_auto_enable EXECUTE revoke, search_path
-- pg_temp-last). After the first live application this file is immutable;
-- schema fixes then belong in a new, later migration.
--
-- Fresh project (phase 01 not applied yet): let `supabase db push`
-- apply this baseline in filename order, before phase 06.
--
-- Live project where phase 01 is ALREADY applied: do NOT execute
-- this file against the existing tables. Mark it as applied without
-- executing it, but only after verifying the recorded migration
-- history (supabase_migrations.schema_migrations) and that the
-- phase-01 tables already exist:
--   supabase migration repair --status applied 20261223233700
-- `migration repair` only records the version; it runs no SQL.
-- This core baseline must be recorded/applied before the grants
-- baseline (20261223233701) and before phase 06 (20261223233800).
-- Full checklist: docs/database-security.md, "Phase 01 baseline".
-- =====================================================================

-- =====================================================================
-- MADRASTI · Phase 01 · Core SaaS foundation: schema
-- =====================================================================

-- Least-privilege default privileges (pre-live RLS/grants closure, vuln2):
-- Supabase default privileges grant anon/authenticated full rights on future
-- public tables/sequences and EXECUTE on future functions. Revoke those
-- defaults for the migration role at the start of the baseline and of every
-- phase, so objects created below (and later) inherit nothing; every object
-- still gets explicit grants plus an explicit revoke below (belt and braces
-- for objects created by another role, e.g. supabase_admin via Dashboard,
-- whose default privileges this role cannot change). PUBLIC EXECUTE/USAGE
-- defaults only yield to the global (no-schema) form; the in-schema form
-- alone leaves =X/=U on new functions/types (verified on throwaway Postgres).
alter default privileges in schema public revoke all on tables from public, anon, authenticated;
alter default privileges in schema public revoke all on sequences from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke usage on types from anon, authenticated;
alter default privileges revoke usage on types from public;

-- Supabase platform helper: SECURITY DEFINER event-trigger function that
-- auto-enables RLS on new public tables. It must not be callable through the
-- API (advisors: anon/authenticated_security_definer_function_executable).
-- Revoking EXECUTE does not stop the ensure_rls event trigger (verified on
-- throwaway Postgres, incl. tables created by another role). Guarded so the
-- baseline also applies where the platform helper is absent (vanilla CI
-- simulates it in ci_bootstrap.sql).
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end $$;

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin new.updated_at = now(); return new; end $$;

create or replace function public.try_uuid(_v text) returns uuid
language plpgsql immutable set search_path = public, pg_temp as $$
begin return _v::uuid; exception when others then return null; end $$;

-- ---------------------------------------------------------------- platform
create table public.platform_settings (
  id boolean primary key default true check (id),
  platform_name_ar text not null default 'مدرستي',
  platform_name_en text not null default 'Madrasti',
  logo_path text,
  default_language text not null default 'ar' check (default_language in ('ar','en')),
  default_timezone text not null default 'Africa/Khartoum',
  supported_countries jsonb not null default '["SD","EG","SA","AE","QA","KE"]'::jsonb,
  supported_currencies jsonb not null default '["SDG","USD","EGP","SAR","AED","QAR","KES"]'::jsonb,
  registration_defaults jsonb not null default '{"separator":"-","sequence_length":5,"start_number":1}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]{2,32}$'),
  name_ar text not null,
  name_en text not null,
  price numeric(12,2) not null default 0 check (price >= 0),
  currency_code text not null default 'USD',
  billing_interval text not null default 'monthly' check (billing_interval in ('monthly','yearly')),
  max_branches integer check (max_branches is null or max_branches > 0),
  max_users integer check (max_users is null or max_users > 0),
  max_students integer check (max_students is null or max_students > 0),
  features jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  name_en text check (name_en is null or char_length(name_en) <= 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  status text not null default 'active' check (status in ('active','suspended','archived')),
  country_code text not null default 'SD' check (country_code ~ '^[A-Z]{2}$'),
  currency_code text not null default 'SDG' check (currency_code ~ '^[A-Z]{3}$'),
  locale text not null default 'ar' check (locale in ('ar','en')),
  timezone text not null default 'Africa/Khartoum',
  logo_path text,
  contact_email text,
  contact_phone text,
  address text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index organizations_status_idx on public.organizations (status);
create index organizations_created_at_idx on public.organizations (created_at desc);

create table public.organization_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  date_format text not null default 'dd/MM/yyyy' check (date_format in ('dd/MM/yyyy','MM/dd/yyyy','yyyy-MM-dd')),
  number_format text not null default 'latn' check (number_format in ('latn','arab')),
  week_start smallint not null default 6 check (week_start between 0 and 6),
  branding jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id),
  status text not null default 'active' check (status in ('trialing','active','past_due','canceled','expired')),
  period_start date not null default current_date,
  period_end date not null,
  max_branches_override integer check (max_branches_override is null or max_branches_override > 0),
  max_users_override integer check (max_users_override is null or max_users_override > 0),
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end >= period_start),
  unique (organization_id, id)
);
create unique index subscriptions_one_current_idx on public.subscriptions (organization_id) where status in ('trialing','active','past_due');
create index subscriptions_plan_id_idx on public.subscriptions (plan_id);
create index subscriptions_period_end_idx on public.subscriptions (period_end);

create table public.subscription_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid not null,
  amount numeric(12,2) not null check (amount >= 0),
  currency_code text not null,
  status text not null default 'draft' check (status in ('draft','open','paid','void')),
  period_start date not null,
  period_end date not null,
  due_date date,
  created_at timestamptz not null default now(),
  foreign key (organization_id, subscription_id) references public.subscriptions(organization_id, id) on delete cascade
);
create index subscription_invoices_sub_idx on public.subscription_invoices (organization_id, subscription_id);

create table public.platform_features (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  name_ar text not null,
  name_en text not null,
  is_core boolean not null default false,
  is_available boolean not null default true,
  sort_order integer not null default 0
);

create table public.organization_features (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  feature_key text not null references public.platform_features(key) on delete cascade,
  enabled boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, feature_key)
);
create index organization_features_feature_idx on public.organization_features (feature_key);

create table public.usage_metrics (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  metric text not null,
  value numeric not null default 0,
  measured_on date not null default current_date,
  unique (organization_id, metric, measured_on)
);

-- ---------------------------------------------------------------- organization structure
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  code text not null check (code ~ '^[A-Za-z0-9]{1,10}$'),
  address text,
  phone text,
  email text,
  manager_membership_id uuid,
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (organization_id, code),
  unique (organization_id, id)
);
create index branches_org_status_idx on public.branches (organization_id, status, created_at desc);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  code text not null check (code ~ '^[A-Za-z0-9]{1,10}$'),
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  foreign key (organization_id, branch_id) references public.branches(organization_id, id)
);
create index departments_org_branch_idx on public.departments (organization_id, branch_id);

create table public.positions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  department_id uuid,
  title text not null check (char_length(btrim(title)) between 2 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, department_id) references public.departments(organization_id, id)
);
create index positions_org_department_idx on public.positions (organization_id, department_id);

-- ---------------------------------------------------------------- identity
create table public.persons (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 2 and 160),
  full_name_en text,
  email text,
  phone text,
  gender text check (gender is null or gender in ('male','female')),
  date_of_birth date,
  national_id text,
  status text not null default 'active' check (status in ('active','archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index persons_org_name_idx on public.persons (organization_id, full_name);
create index persons_org_email_idx on public.persons (organization_id, lower(email));

-- Authentication account mirror. id equals the auth user id; kept as a plain uuid.
create table public.user_accounts (
  id uuid primary key,
  email text,
  display_name text,
  avatar_url text,
  preferred_locale text not null default 'ar' check (preferred_locale in ('ar','en')),
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index user_accounts_email_idx on public.user_accounts (lower(email));

create table public.organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  person_id uuid not null,
  user_id uuid references public.user_accounts(id),
  invite_email text not null check (invite_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status text not null default 'invited' check (status in ('invited','active','suspended','archived')),
  invited_by uuid,
  invited_at timestamptz not null default now(),
  activated_at timestamptz,
  suspended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, user_id),
  foreign key (organization_id, person_id) references public.persons(organization_id, id),
  check (status <> 'active' or user_id is not null)
);
create unique index memberships_org_email_idx on public.organization_memberships (organization_id, lower(invite_email)) where status <> 'archived';
create index memberships_user_idx on public.organization_memberships (user_id, organization_id);
create index memberships_person_idx on public.organization_memberships (organization_id, person_id);
create index memberships_invite_email_idx on public.organization_memberships (lower(invite_email)) where status = 'invited';

alter table public.branches add constraint branches_manager_fk
  foreign key (organization_id, manager_membership_id) references public.organization_memberships(organization_id, id);
create index branches_manager_idx on public.branches (organization_id, manager_membership_id);

-- ---------------------------------------------------------------- RBAC
create table public.permissions (
  key text primary key check (key ~ '^[a-z_.]{3,60}$'),
  module text not null,
  scope text not null check (scope in ('platform','organization')),
  name_ar text not null,
  name_en text not null,
  sort_order integer not null default 0
);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  scope text not null check (scope in ('platform','organization')),
  key text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  name_ar text not null check (char_length(btrim(name_ar)) between 2 and 80),
  name_en text not null check (char_length(btrim(name_en)) between 2 and 80),
  description text,
  is_system boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope = 'platform') = (organization_id is null)),
  unique (organization_id, id),
  unique nulls not distinct (organization_id, key)
);

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_key text not null references public.permissions(key) on delete cascade,
  organization_id uuid references public.organizations(id) on delete cascade,
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (role_id, permission_key)
);
create index role_permissions_org_idx on public.role_permissions (organization_id);
create index role_permissions_permission_idx on public.role_permissions (permission_key);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  user_id uuid references public.user_accounts(id),
  membership_id uuid,
  role_id uuid not null references public.roles(id) on delete cascade,
  scope_type text not null check (scope_type in ('platform','organization','branch','department')),
  branch_id uuid,
  department_id uuid,
  assigned_by uuid,
  created_at timestamptz not null default now(),
  check ((scope_type = 'platform') = (organization_id is null)),
  check (scope_type <> 'platform' or (user_id is not null and membership_id is null and branch_id is null and department_id is null)),
  check (scope_type = 'platform' or membership_id is not null),
  check ((scope_type = 'branch') = (branch_id is not null)),
  check ((scope_type = 'department') = (department_id is not null)),
  foreign key (organization_id, role_id) references public.roles(organization_id, id) on delete cascade,
  foreign key (organization_id, membership_id) references public.organization_memberships(organization_id, id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id) on delete cascade,
  foreign key (organization_id, department_id) references public.departments(organization_id, id) on delete cascade,
  unique nulls not distinct (membership_id, user_id, role_id, branch_id, department_id)
);
create index user_roles_membership_idx on public.user_roles (membership_id);
create index user_roles_user_idx on public.user_roles (user_id) where organization_id is null;
create index user_roles_role_idx on public.user_roles (role_id);
create index user_roles_org_branch_idx on public.user_roles (organization_id, branch_id);
create index user_roles_org_department_idx on public.user_roles (organization_id, department_id);

create table public.user_permission_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  membership_id uuid not null,
  permission_key text not null references public.permissions(key) on delete cascade,
  effect text not null check (effect in ('grant','deny')),
  branch_id uuid,
  reason text,
  expires_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, membership_id) references public.organization_memberships(organization_id, id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id) on delete cascade,
  unique nulls not distinct (membership_id, permission_key, branch_id)
);
create index overrides_org_idx on public.user_permission_overrides (organization_id, membership_id);
create index overrides_permission_idx on public.user_permission_overrides (permission_key);
create index overrides_branch_idx on public.user_permission_overrides (organization_id, branch_id);

create table public.user_branch_access (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  membership_id uuid not null,
  branch_id uuid not null,
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (membership_id, branch_id),
  foreign key (organization_id, membership_id) references public.organization_memberships(organization_id, id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id) on delete cascade
);
create index user_branch_access_org_branch_idx on public.user_branch_access (organization_id, branch_id);
create index user_branch_access_org_member_idx on public.user_branch_access (organization_id, membership_id);

create table public.user_department_access (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  membership_id uuid not null,
  department_id uuid not null,
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (membership_id, department_id),
  foreign key (organization_id, membership_id) references public.organization_memberships(organization_id, id) on delete cascade,
  foreign key (organization_id, department_id) references public.departments(organization_id, id) on delete cascade
);
create index user_department_access_org_dep_idx on public.user_department_access (organization_id, department_id);
create index user_department_access_org_member_idx on public.user_department_access (organization_id, membership_id);

-- ---------------------------------------------------------------- registration identifiers
create table public.identifier_schemes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  entity_type text not null default 'student' check (entity_type ~ '^[a-z_]{2,30}$'),
  prefix text not null default '' check (prefix ~ '^[A-Za-z0-9]{0,10}$'),
  suffix text not null default '' check (suffix ~ '^[A-Za-z0-9]{0,10}$'),
  separator text not null default '-' check (separator in ('-','/','.','_','')),
  include_year boolean not null default true,
  academic_year text check (academic_year is null or academic_year ~ '^[0-9]{2,4}$'),
  include_branch_code boolean not null default false,
  include_department_code boolean not null default false,
  sequence_length integer not null default 5 check (sequence_length between 1 and 12),
  start_number bigint not null default 1 check (start_number >= 0),
  reset_policy text not null default 'never' check (reset_policy in ('never','yearly','per_branch','yearly_per_branch')),
  allow_manual boolean not null default true,
  is_active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.identifier_sequences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  scheme_id uuid not null,
  scope_key text not null default '',
  current_value bigint not null,
  updated_at timestamptz not null default now(),
  foreign key (organization_id, scheme_id) references public.identifier_schemes(organization_id, id) on delete cascade,
  unique (scheme_id, scope_key)
);
create index identifier_sequences_org_scheme_idx on public.identifier_sequences (organization_id, scheme_id);

create table public.issued_identifiers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  scheme_id uuid not null,
  identifier text not null check (char_length(identifier) between 1 and 80),
  sequence_value bigint,
  person_id uuid,
  branch_id uuid,
  department_id uuid,
  is_manual boolean not null default false,
  issued_by uuid,
  issued_at timestamptz not null default now(),
  foreign key (organization_id, scheme_id) references public.identifier_schemes(organization_id, id) on delete cascade,
  foreign key (organization_id, person_id) references public.persons(organization_id, id),
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, department_id) references public.departments(organization_id, id),
  unique (organization_id, identifier)
);
create index issued_identifiers_scheme_idx on public.issued_identifiers (organization_id, scheme_id, issued_at desc);
create index issued_identifiers_person_idx on public.issued_identifiers (organization_id, person_id);
create index issued_identifiers_branch_idx on public.issued_identifiers (organization_id, branch_id);
create index issued_identifiers_department_idx on public.issued_identifiers (organization_id, department_id);

create table public.registration_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  purpose text not null default 'enrollment',
  person_id uuid,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, person_id) references public.persons(organization_id, id),
  unique (organization_id, code)
);
create index registration_codes_person_idx on public.registration_codes (organization_id, person_id);

-- ---------------------------------------------------------------- infrastructure
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  actor_user_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  correlation_id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create index audit_logs_org_created_idx on public.audit_logs (organization_id, created_at desc, id);
create index audit_logs_entity_idx on public.audit_logs (entity_type, created_at desc, id);
create index audit_logs_actor_idx on public.audit_logs (actor_user_id);

create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  user_id uuid not null,
  activity text not null check (activity ~ '^[a-z_.]{2,60}$'),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index activity_logs_org_idx on public.activity_logs (organization_id, created_at desc);
create index activity_logs_user_idx on public.activity_logs (user_id, created_at desc);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  platform text not null check (platform in ('ios','android','web')),
  device_name text,
  app_version text,
  push_token text,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index devices_user_idx on public.devices (user_id);

-- Explicit, time-limited, audited support access a tenant grants to a platform operator.
create table public.support_access_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  grantee_user_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  granted_by uuid not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at and expires_at <= created_at + interval '7 days')
);
create index support_access_org_idx on public.support_access_grants (organization_id, expires_at desc);
create index support_access_grantee_idx on public.support_access_grants (grantee_user_id, expires_at desc);

-- ---------------------------------------------------------------- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['platform_settings','subscription_plans','organizations','organization_settings','subscriptions',
    'branches','departments','positions','persons','user_accounts','organization_memberships','roles','identifier_schemes','identifier_sequences']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end $$;
-- =====================================================================
-- MADRASTI · Phase 01 · permission engine, trusted operations, audit
-- =====================================================================

-- ---------------------------------------------------------------- permission engine
create or replace function public.has_platform_permission(_perm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_id = ur.role_id
    join public.user_accounts ua on ua.id = ur.user_id
    where ur.organization_id is null
      and ur.user_id = (select auth.uid())
      and ua.status = 'active'
      and rp.permission_key = _perm
  )
$$;

create or replace function public.my_org_ids() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select m.organization_id from public.organization_memberships m
  where m.user_id = (select auth.uid()) and m.status = 'active'
$$;

-- Active membership of the caller in an organization that is itself active.
create or replace function public.current_membership(_org uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select m.id
  from public.organization_memberships m
  join public.organizations o on o.id = m.organization_id
  join public.user_accounts ua on ua.id = m.user_id
  where m.organization_id = _org
    and m.user_id = (select auth.uid())
    and m.status = 'active' and o.status = 'active' and ua.status = 'active'
$$;

-- Does the caller hold _perm in _org? With _branch null the permission must be organization-wide;
-- with a branch, a role scoped to that branch (or to a department of it) also counts.
create or replace function public.has_permission(_org uuid, _perm text, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with m as (select public.current_membership(_org) as id)
  select coalesce((
    select m.id is not null
      and not exists (
        select 1 from public.user_permission_overrides o
        where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'deny'
          and (o.expires_at is null or o.expires_at > now())
          and (o.branch_id is null or o.branch_id = _branch))
      and (
        exists (
          select 1 from public.user_permission_overrides o
          where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'grant'
            and (o.expires_at is null or o.expires_at > now())
            and (o.branch_id is null or o.branch_id = _branch))
        or exists (
          select 1 from public.user_roles ur
          join public.role_permissions rp on rp.role_id = ur.role_id
          where ur.membership_id = m.id and rp.permission_key = _perm
            and (ur.scope_type = 'organization'
              or (_branch is not null and ur.scope_type = 'branch' and ur.branch_id = _branch)
              or (_branch is not null and ur.scope_type = 'department' and exists (
                    select 1 from public.departments d where d.id = ur.department_id and d.branch_id = _branch))))
      )
    from m), false)
$$;

-- Does the caller hold _perm in _org at any scope (organization, branch or department)?
create or replace function public.has_permission_any(_org uuid, _perm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with m as (select public.current_membership(_org) as id)
  select coalesce((
    select m.id is not null
      and not exists (
        select 1 from public.user_permission_overrides o
        where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'deny'
          and (o.expires_at is null or o.expires_at > now()) and o.branch_id is null)
      and (
        exists (
          select 1 from public.user_permission_overrides o
          where o.membership_id = m.id and o.permission_key = _perm and o.effect = 'grant'
            and (o.expires_at is null or o.expires_at > now()))
        or exists (
          select 1 from public.user_roles ur
          join public.role_permissions rp on rp.role_id = ur.role_id
          where ur.membership_id = m.id and rp.permission_key = _perm)
      )
    from m), false)
$$;

-- A role may only be handed out by someone who already holds every permission in it.
create or replace function public.role_within_authority(_org uuid, _role uuid, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.roles r where r.id = _role and r.organization_id = _org and r.scope = 'organization')
    and not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = _role and not public.has_permission(_org, rp.permission_key, _branch))
$$;

create or replace function public.role_is_editable(_role uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.roles r where r.id = _role and not r.is_system and r.scope = 'organization')
$$;

create or replace function public.has_support_access(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.support_access_grants g
    where g.organization_id = _org and g.grantee_user_id = (select auth.uid())
      and g.revoked_at is null and g.expires_at > now()
      and public.has_platform_permission('platform.organizations.view'))
$$;

create or replace function public.can_see_branch(_org uuid, _branch uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.has_permission(_org, 'branches.view', _branch)
    or (public.has_permission_any(_org, 'branches.view') and exists (
      select 1 from public.user_branch_access a
      where a.branch_id = _branch and a.membership_id = public.current_membership(_org)))
$$;

-- Effective permissions of the caller in one organization, for rendering the interface.
create or replace function public.my_permissions(_org uuid)
returns table (permission_key text, org_wide boolean, branch_ids uuid[])
language sql stable security definer set search_path = public, pg_temp as $$
  select p.key,
         public.has_permission(_org, p.key),
         coalesce((select array_agg(b.id) from public.branches b
                   where b.organization_id = _org and public.has_permission(_org, p.key, b.id)), '{}'::uuid[])
  from public.permissions p
  where p.scope = 'organization' and public.has_permission_any(_org, p.key)
$$;

create or replace function public.platform_needs_setup() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (select 1 from public.user_roles where organization_id is null)
$$;

-- Everything the app needs to know about the signed-in person, in one call.
create or replace function public.my_context() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'user_id', (select auth.uid()),
    'account', (select jsonb_build_object('email', ua.email, 'display_name', ua.display_name,
                   'preferred_locale', ua.preferred_locale, 'status', ua.status)
                from public.user_accounts ua where ua.id = (select auth.uid())),
    'platform_permissions', coalesce((
        select jsonb_agg(distinct rp.permission_key)
        from public.user_roles ur join public.role_permissions rp on rp.role_id = ur.role_id
        join public.user_accounts ua on ua.id = ur.user_id
        where ur.organization_id is null and ur.user_id = (select auth.uid()) and ua.status = 'active'), '[]'::jsonb),
    'needs_setup', public.platform_needs_setup(),
    'memberships', coalesce((
        select jsonb_agg(jsonb_build_object(
          'membership_id', m.id, 'organization_id', o.id, 'name', o.name, 'name_en', o.name_en,
          'slug', o.slug, 'status', o.status, 'locale', o.locale) order by o.name)
        from public.organization_memberships m join public.organizations o on o.id = m.organization_id
        where m.user_id = (select auth.uid()) and m.status = 'active' and o.status <> 'archived'), '[]'::jsonb)
  )
$$;

-- ---------------------------------------------------------------- account lifecycle
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    insert into public.user_accounts (id, email, display_name)
    values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)))
    on conflict (id) do nothing;
  exception when others then
    raise warning 'handle_new_user failed: %', sqlerrm;
  end;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Links pending invitations to the signed-in account by its verified email address.
create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _uid uuid := auth.uid(); _email text := lower(nullif(auth.jwt()->>'email', '')); _n integer := 0;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(coalesce(_email, ''), '@', 1))
  on conflict (id) do update set last_seen_at = now();
  if _email is null then return 0; end if;
  update public.organization_memberships m
     set user_id = _uid, status = 'active', activated_at = now()
   where m.status = 'invited' and m.user_id is null and lower(m.invite_email) = _email
     and not exists (select 1 from public.organization_memberships x
                     where x.organization_id = m.organization_id and x.user_id = _uid);
  get diagnostics _n = row_count;
  return _n;
end $$;

-- One-time bootstrap: the first signed-in account may become the platform super admin.
create or replace function public.claim_platform_admin() returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare _uid uuid := auth.uid(); _role uuid;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  lock table public.user_roles in share row exclusive mode;
  if exists (select 1 from public.user_roles where organization_id is null) then
    raise exception 'ALREADY_CLAIMED' using errcode = '42501';
  end if;
  insert into public.user_accounts (id, email) values (_uid, lower(auth.jwt()->>'email')) on conflict (id) do nothing;
  select id into _role from public.roles where scope = 'platform' and key = 'platform_super_admin';
  insert into public.user_roles (user_id, role_id, scope_type, assigned_by) values (_uid, _role, 'platform', _uid);
  return true;
end $$;

-- ---------------------------------------------------------------- platform operations
create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org uuid; _person uuid; _membership uuid; _owner_role uuid; _r record; _rid uuid;
begin
  if not public.has_platform_permission('platform.organizations.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _period_months is null or _period_months < 1 or _period_months > 60 then raise exception 'INVALID_PERIOD'; end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;

  insert into public.organizations (name, name_en, slug, country_code, currency_code, locale, timezone, contact_email, created_by)
  values (btrim(_name), nullif(btrim(coalesce(_name_en, '')), ''), lower(btrim(_slug)), upper(_country), upper(_currency), _locale, _timezone, lower(btrim(_owner_email)), auth.uid())
  returning id into _org;

  insert into public.organization_settings (organization_id) values (_org);
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, created_by)
  values (_org, _plan_id, 'active', current_date, (current_date + make_interval(months => _period_months))::date, auth.uid());
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true from public.platform_features f where f.is_available;

  -- Starter roles, copied into the organization so each tenant can reshape them.
  for _r in select * from (values
      ('owner', 'مالك المؤسسة', 'Organization owner', true),
      ('admin', 'مدير النظام', 'Administrator', false),
      ('branch_manager', 'مدير فرع', 'Branch manager', false),
      ('registrar', 'مسؤول التسجيل', 'Registrar', false),
      ('viewer', 'مطّلع', 'Viewer', false)) as t(key, name_ar, name_en, is_system)
  loop
    insert into public.roles (organization_id, scope, key, name_ar, name_en, is_system, created_by)
    values (_org, 'organization', _r.key, _r.name_ar, _r.name_en, _r.is_system, auth.uid()) returning id into _rid;
    if _r.key = 'owner' then _owner_role := _rid; end if;
    insert into public.role_permissions (role_id, permission_key, organization_id, granted_by)
    select _rid, p.key, _org, auth.uid() from public.permissions p
    where p.scope = 'organization' and (
      _r.key = 'owner'
      or (_r.key = 'admin' and p.key not in ('organizations.manage', 'subscriptions.manage'))
      or (_r.key = 'branch_manager' and p.key in ('organizations.view','branches.view','branches.update','departments.view','users.view','registration.view','registration.generate'))
      or (_r.key = 'registrar' and p.key in ('organizations.view','branches.view','departments.view','users.view','registration.view','registration.generate','registration.import'))
      or (_r.key = 'viewer' and p.key in ('organizations.view','branches.view','departments.view','users.view','roles.view','registration.view','subscriptions.view')));
  end loop;

  insert into public.persons (organization_id, full_name, email, created_by)
  values (_org, btrim(_owner_name), lower(btrim(_owner_email)), auth.uid()) returning id into _person;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_by)
  values (_org, _person, lower(btrim(_owner_email)), 'invited', auth.uid()) returning id into _membership;
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type, assigned_by)
  values (_org, _membership, _owner_role, 'organization', auth.uid());

  insert into public.identifier_schemes (organization_id, name, entity_type, prefix, include_year, sequence_length, created_by)
  values (_org, 'أرقام تسجيل الطلاب', 'student', 'STD', true, 5, auth.uid());
  return _org;
end $$;

create or replace function public.platform_set_organization_status(_org uuid, _status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.has_platform_permission('platform.organizations.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _status not in ('active','suspended','archived') then raise exception 'INVALID_STATUS'; end if;
  update public.organizations
     set status = _status, archived_at = case when _status = 'archived' then now() else null end
   where id = _org;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;

create or replace function public.platform_assign_subscription(
  _org uuid, _plan_id uuid, _status text, _period_end date,
  _max_branches integer default null, _max_users integer default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if not public.has_platform_permission('platform.subscriptions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _status not in ('trialing','active','past_due') then raise exception 'INVALID_STATUS'; end if;
  if _period_end < current_date then raise exception 'INVALID_PERIOD'; end if;
  if not exists (select 1 from public.organizations where id = _org) then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;
  update public.subscriptions set status = 'canceled'
   where organization_id = _org and status in ('trialing','active','past_due');
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, max_branches_override, max_users_override, created_by)
  values (_org, _plan_id, _status, current_date, _period_end, _max_branches, _max_users, auth.uid())
  returning id into _id;
  return _id;
end $$;

create or replace function public.platform_dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.has_platform_permission('platform.organizations.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'total_organizations', (select count(*) from public.organizations),
    'active_organizations', (select count(*) from public.organizations where status = 'active'),
    'suspended_organizations', (select count(*) from public.organizations where status = 'suspended'),
    'archived_organizations', (select count(*) from public.organizations where status = 'archived'),
    'active_subscriptions', (select count(*) from public.subscriptions where status in ('active','trialing')),
    'expiring_subscriptions', (select count(*) from public.subscriptions
        where status in ('active','trialing') and period_end <= current_date + 30),
    'total_users', (select count(*) from public.user_accounts),
    'growth', (
      select jsonb_agg(jsonb_build_object('month', to_char(g.m, 'YYYY-MM'), 'count',
               (select count(*) from public.organizations o where date_trunc('month', o.created_at) = g.m)) order by g.m)
      from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') as g(m))
  );
end $$;

create or replace function public.platform_organization_summary(_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.has_platform_permission('platform.organizations.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'members_active', (select count(*) from public.organization_memberships where organization_id = _org and status = 'active'),
    'members_invited', (select count(*) from public.organization_memberships where organization_id = _org and status = 'invited'),
    'members_suspended', (select count(*) from public.organization_memberships where organization_id = _org and status = 'suspended'),
    'branches_active', (select count(*) from public.branches where organization_id = _org and status = 'active'),
    'branches_total', (select count(*) from public.branches where organization_id = _org),
    'owners', coalesce((
      select jsonb_agg(jsonb_build_object('name', p.full_name, 'email', m.invite_email, 'status', m.status))
      from public.organization_memberships m
      join public.persons p on p.id = m.person_id
      join public.user_roles ur on ur.membership_id = m.id
      join public.roles r on r.id = ur.role_id and r.key = 'owner'
      where m.organization_id = _org), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- organization operations
create or replace function public.invite_member(
  _org uuid, _full_name text, _email text, _role_id uuid,
  _scope_type text default 'organization', _branch_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _person uuid; _membership uuid; _mail text := lower(btrim(_email));
begin
  if not public.has_permission(_org, 'users.create') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if _scope_type not in ('organization','branch') then raise exception 'INVALID_SCOPE'; end if;
  if (_scope_type = 'branch') <> (_branch_id is not null) then raise exception 'BRANCH_REQUIRED'; end if;
  if _role_id is not null then
    if not public.has_permission(_org, 'users.assign_roles', _branch_id) or not public.role_within_authority(_org, _role_id, _branch_id) then
      raise exception 'ROLE_EXCEEDS_AUTHORITY' using errcode = '42501';
    end if;
  end if;
  if exists (select 1 from public.organization_memberships where organization_id = _org and lower(invite_email) = _mail and status <> 'archived') then
    raise exception 'MEMBER_EXISTS';
  end if;
  insert into public.persons (organization_id, full_name, email, created_by)
  values (_org, btrim(_full_name), _mail, auth.uid()) returning id into _person;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_by)
  values (_org, _person, _mail, 'invited', auth.uid()) returning id into _membership;
  if _role_id is not null then
    insert into public.user_roles (organization_id, membership_id, role_id, scope_type, branch_id, assigned_by)
    values (_org, _membership, _role_id, _scope_type, _branch_id, auth.uid());
  end if;
  return _membership;
end $$;

create or replace function public.set_membership_status(_membership uuid, _status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.organization_memberships; _new text;
begin
  select * into m from public.organization_memberships where id = _membership;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.has_permission(m.organization_id, 'users.suspend') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if _status not in ('active','suspended','archived') then raise exception 'INVALID_STATUS'; end if;
  if m.user_id = auth.uid() then raise exception 'CANNOT_CHANGE_SELF'; end if;
  if exists (select 1 from public.user_roles ur where ur.membership_id = m.id
             and not public.role_within_authority(m.organization_id, ur.role_id, ur.branch_id)) then
    raise exception 'ROLE_EXCEEDS_AUTHORITY' using errcode = '42501';
  end if;
  if _status <> 'active'
     and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.membership_id = m.id and r.key = 'owner')
     and not exists (
       select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
       join public.organization_memberships o on o.id = ur.membership_id
       where o.organization_id = m.organization_id and r.key = 'owner' and o.id <> m.id and o.status in ('active','invited')) then
    raise exception 'LAST_OWNER';
  end if;
  _new := case when _status = 'active' and m.user_id is null then 'invited' else _status end;
  update public.organization_memberships
     set status = _new, suspended_at = case when _new = 'suspended' then now() else null end
   where id = _membership;
end $$;

-- ---------------------------------------------------------------- identifier engine
create or replace function public.generate_identifier(
  _scheme uuid, _branch uuid default null, _department uuid default null, _person uuid default null
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.identifier_schemes; _bcode text; _dcode text; _year text; _scope text := '';
        _val bigint; _ident text; _parts text[]; _tz text; _try integer := 0;
begin
  select * into s from public.identifier_schemes where id = _scheme;
  if not found then raise exception 'SCHEME_NOT_FOUND'; end if;
  if not public.has_permission(s.organization_id, 'registration.generate', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not s.is_active then raise exception 'SCHEME_INACTIVE'; end if;

  if _branch is not null then
    select code into _bcode from public.branches where id = _branch and organization_id = s.organization_id and status = 'active';
    if _bcode is null then raise exception 'BRANCH_NOT_FOUND'; end if;
  elsif s.include_branch_code or s.reset_policy in ('per_branch','yearly_per_branch') then
    raise exception 'BRANCH_REQUIRED';
  end if;
  if _department is not null then
    select code into _dcode from public.departments where id = _department and organization_id = s.organization_id;
    if _dcode is null then raise exception 'DEPARTMENT_NOT_FOUND'; end if;
  elsif s.include_department_code then
    raise exception 'DEPARTMENT_REQUIRED';
  end if;
  if _person is not null and not exists (select 1 from public.persons where id = _person and organization_id = s.organization_id) then
    raise exception 'PERSON_NOT_FOUND';
  end if;

  select timezone into _tz from public.organizations where id = s.organization_id;
  _year := coalesce(nullif(s.academic_year, ''), to_char(now() at time zone coalesce(_tz, 'UTC'), 'YYYY'));
  if s.reset_policy in ('yearly','yearly_per_branch') then _scope := 'y:' || _year; end if;
  if s.reset_policy in ('per_branch','yearly_per_branch') then _scope := _scope || '|b:' || _branch::text; end if;

  loop
    _try := _try + 1;
    -- Atomic: the row lock taken by the upsert serializes concurrent callers on the same sequence.
    insert into public.identifier_sequences (organization_id, scheme_id, scope_key, current_value)
    values (s.organization_id, s.id, _scope, s.start_number)
    on conflict (scheme_id, scope_key)
    do update set current_value = public.identifier_sequences.current_value + 1
    returning current_value into _val;

    _parts := array[]::text[];
    if s.prefix <> '' then _parts := _parts || s.prefix; end if;
    if s.include_year then _parts := _parts || _year; end if;
    if s.include_branch_code then _parts := _parts || _bcode; end if;
    if s.include_department_code then _parts := _parts || _dcode; end if;
    _parts := _parts || case when length(_val::text) >= s.sequence_length then _val::text else lpad(_val::text, s.sequence_length, '0') end;
    if s.suffix <> '' then _parts := _parts || s.suffix; end if;
    _ident := array_to_string(_parts, s.separator);

    begin
      insert into public.issued_identifiers (organization_id, scheme_id, identifier, sequence_value, person_id, branch_id, department_id, is_manual, issued_by)
      values (s.organization_id, s.id, _ident, _val, _person, _branch, _department, false, auth.uid());
      return _ident;
    exception when unique_violation then
      if _try >= 100 then raise exception 'IDENTIFIER_SPACE_EXHAUSTED'; end if;
    end;
  end loop;
end $$;

create or replace function public.assign_manual_identifier(
  _scheme uuid, _identifier text, _branch uuid default null, _person uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.identifier_schemes; _id uuid;
begin
  select * into s from public.identifier_schemes where id = _scheme;
  if not found then raise exception 'SCHEME_NOT_FOUND'; end if;
  if not public.has_permission(s.organization_id, 'registration.generate', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not s.allow_manual then raise exception 'MANUAL_NOT_ALLOWED'; end if;
  if btrim(coalesce(_identifier, '')) !~ '^[A-Za-z0-9./_-]{1,60}$' then raise exception 'INVALID_IDENTIFIER'; end if;
  if _branch is not null and not exists (select 1 from public.branches where id = _branch and organization_id = s.organization_id) then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _person is not null and not exists (select 1 from public.persons where id = _person and organization_id = s.organization_id) then
    raise exception 'PERSON_NOT_FOUND';
  end if;
  begin
    insert into public.issued_identifiers (organization_id, scheme_id, identifier, person_id, branch_id, is_manual, issued_by)
    values (s.organization_id, s.id, btrim(_identifier), _person, _branch, true, auth.uid()) returning id into _id;
  exception when unique_violation then
    raise exception 'IDENTIFIER_TAKEN';
  end;
  return _id;
end $$;

-- ---------------------------------------------------------------- integrity triggers
create or replace function public.role_permissions_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.roles; p public.permissions;
begin
  select * into r from public.roles where id = new.role_id;
  select * into p from public.permissions where key = new.permission_key;
  if r.id is null or p.key is null then raise exception 'NOT_FOUND'; end if;
  if r.scope <> p.scope then raise exception 'PERMISSION_SCOPE_MISMATCH'; end if;
  new.organization_id := r.organization_id;
  new.granted_by := coalesce(auth.uid(), new.granted_by);
  return new;
end $$;
create trigger role_permissions_guard before insert or update on public.role_permissions
  for each row execute function public.role_permissions_guard();

create or replace function public.user_roles_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.roles;
begin
  select * into r from public.roles where id = new.role_id;
  if r.id is null then raise exception 'NOT_FOUND'; end if;
  if r.organization_id is distinct from new.organization_id then raise exception 'ROLE_TENANT_MISMATCH'; end if;
  if (r.scope = 'platform') <> (new.scope_type = 'platform') then raise exception 'ROLE_SCOPE_MISMATCH'; end if;
  new.assigned_by := coalesce(auth.uid(), new.assigned_by);
  return new;
end $$;
create trigger user_roles_guard before insert or update on public.user_roles
  for each row execute function public.user_roles_guard();

-- An organization can never be left without an owner.
create or replace function public.protect_last_owner() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.organization_id is not null
     and exists (select 1 from public.roles r where r.id = old.role_id and r.key = 'owner')
     and exists (select 1 from public.organization_memberships m where m.id = old.membership_id)
     and exists (select 1 from public.organizations o where o.id = old.organization_id)
     and not exists (
       select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
       where ur.organization_id = old.organization_id and r.key = 'owner' and ur.id <> old.id) then
    raise exception 'LAST_OWNER';
  end if;
  return old;
end $$;
create trigger user_roles_protect_last_owner before delete on public.user_roles
  for each row execute function public.protect_last_owner();

-- Plan limits are enforced in the database, not in the interface.
create or replace function public.enforce_plan_limits() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _max integer; _count integer; _found boolean;
begin
  perform 1 from public.organizations where id = new.organization_id for update;
  if tg_table_name = 'branches' then
    if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
    select coalesce(s.max_branches_override, p.max_branches), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id and s.status in ('trialing','active','past_due');
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.branches where organization_id = new.organization_id and status = 'active' and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_BRANCHES_REACHED'; end if;
  else
    if new.status not in ('invited','active') or (tg_op = 'UPDATE' and old.status in ('invited','active')) then return new; end if;
    select coalesce(s.max_users_override, p.max_users), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id and s.status in ('trialing','active','past_due');
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.organization_memberships
     where organization_id = new.organization_id and status in ('invited','active') and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_USERS_REACHED'; end if;
  end if;
  return new;
end $$;
create trigger branches_enforce_limits before insert or update of status on public.branches
  for each row execute function public.enforce_plan_limits();
create trigger memberships_enforce_limits before insert or update of status on public.organization_memberships
  for each row execute function public.enforce_plan_limits();

create or replace function public.stamp_branch_archive() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.archived_at := case when new.status = 'archived' then coalesce(old.archived_at, now()) else null end;
  return new;
end $$;
create trigger branches_stamp_archive before update of status on public.branches
  for each row execute function public.stamp_branch_archive();

-- ---------------------------------------------------------------- audit trail
create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _row jsonb; _old jsonb; _org uuid; _meta jsonb := '{}'::jsonb; _changed text[]; _corr uuid;
begin
  if tg_op = 'DELETE' then _row := to_jsonb(old); else _row := to_jsonb(new); end if;
  _org := case when tg_table_name = 'organizations' then (_row->>'id')::uuid else nullif(_row->>'organization_id', '')::uuid end;
  if _org is not null and not exists (select 1 from public.organizations where id = _org) then return null; end if;

  if tg_op = 'UPDATE' then
    _old := to_jsonb(old);
    select array_agg(n.key order by n.key) into _changed
      from jsonb_each(_row) n
     where n.value is distinct from (_old -> n.key) and n.key not in ('updated_at', 'last_seen_at');
    if _changed is null then return null; end if;
    _meta := jsonb_build_object('changed', to_jsonb(_changed));
    if 'status' = any(_changed) then _meta := _meta || jsonb_build_object('status_from', _old->'status'); end if;
  end if;
  -- Only descriptive, non-secret fields are copied into the trail.
  _meta := _meta || jsonb_strip_nulls(jsonb_build_object(
    'name', coalesce(_row->'name', _row->'name_ar'), 'code', _row->'code', 'key', _row->'key', 'status', _row->'status',
    'permission_key', _row->'permission_key', 'role_id', _row->'role_id', 'membership_id', _row->'membership_id',
    'scope_type', _row->'scope_type', 'branch_id', _row->'branch_id', 'plan_id', _row->'plan_id', 'effect', _row->'effect',
    'period_end', _row->'period_end'));

  begin
    _corr := nullif(current_setting('request.headers', true)::jsonb->>'x-correlation-id', '')::uuid;
  exception when others then _corr := null; end;

  insert into public.audit_logs (organization_id, actor_user_id, action, entity_type, entity_id, metadata, correlation_id)
  values (_org, auth.uid(), tg_table_name || '.' || lower(tg_op), tg_table_name,
          coalesce(_row->>'id', _row->>'role_id', _row->>'membership_id', _row->>'organization_id'),
          _meta, coalesce(_corr, gen_random_uuid()));
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['organizations','organization_settings','organization_features','branches','departments',
    'organization_memberships','roles','role_permissions','user_roles','user_permission_overrides','user_branch_access',
    'user_department_access','subscriptions','subscription_plans','identifier_schemes','platform_settings','support_access_grants']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $$;
-- =====================================================================
-- MADRASTI · Phase 01 · grants, row level security, seed catalogue
-- =====================================================================

-- ---------------------------------------------------------------- function privileges
revoke execute on function public.has_platform_permission(text) from public, anon;
grant execute on function public.has_platform_permission(text) to authenticated, service_role;
revoke execute on function public.my_org_ids() from public, anon;
grant execute on function public.my_org_ids() to authenticated, service_role;
revoke execute on function public.current_membership(uuid) from public, anon;
grant execute on function public.current_membership(uuid) to authenticated, service_role;
revoke execute on function public.has_permission(uuid,text,uuid) from public, anon;
grant execute on function public.has_permission(uuid,text,uuid) to authenticated, service_role;
revoke execute on function public.has_permission_any(uuid,text) from public, anon;
grant execute on function public.has_permission_any(uuid,text) to authenticated, service_role;
revoke execute on function public.role_within_authority(uuid,uuid,uuid) from public, anon;
grant execute on function public.role_within_authority(uuid,uuid,uuid) to authenticated, service_role;
revoke execute on function public.role_is_editable(uuid) from public, anon;
grant execute on function public.role_is_editable(uuid) to authenticated, service_role;
revoke execute on function public.has_support_access(uuid) from public, anon;
grant execute on function public.has_support_access(uuid) to authenticated, service_role;
revoke execute on function public.can_see_branch(uuid,uuid) from public, anon;
grant execute on function public.can_see_branch(uuid,uuid) to authenticated, service_role;
revoke execute on function public.my_permissions(uuid) from public, anon;
grant execute on function public.my_permissions(uuid) to authenticated, service_role;
revoke execute on function public.platform_needs_setup() from public, anon;
grant execute on function public.platform_needs_setup() to authenticated, service_role;
revoke execute on function public.my_context() from public, anon;
grant execute on function public.my_context() to authenticated, service_role;
revoke execute on function public.accept_invitations() from public, anon;
grant execute on function public.accept_invitations() to authenticated, service_role;
revoke execute on function public.claim_platform_admin() from public, anon;
grant execute on function public.claim_platform_admin() to authenticated, service_role;
revoke execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) from public, anon;
grant execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) to authenticated, service_role;
revoke execute on function public.platform_set_organization_status(uuid,text) from public, anon;
grant execute on function public.platform_set_organization_status(uuid,text) to authenticated, service_role;
revoke execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) from public, anon;
grant execute on function public.platform_assign_subscription(uuid,uuid,text,date,integer,integer) to authenticated, service_role;
revoke execute on function public.platform_dashboard_stats() from public, anon;
grant execute on function public.platform_dashboard_stats() to authenticated, service_role;
revoke execute on function public.platform_organization_summary(uuid) from public, anon;
grant execute on function public.platform_organization_summary(uuid) to authenticated, service_role;
revoke execute on function public.invite_member(uuid,text,text,uuid,text,uuid) from public, anon;
grant execute on function public.invite_member(uuid,text,text,uuid,text,uuid) to authenticated, service_role;
revoke execute on function public.set_membership_status(uuid,text) from public, anon;
grant execute on function public.set_membership_status(uuid,text) to authenticated, service_role;
revoke execute on function public.generate_identifier(uuid,uuid,uuid,uuid) from public, anon;
grant execute on function public.generate_identifier(uuid,uuid,uuid,uuid) to authenticated, service_role;
revoke execute on function public.assign_manual_identifier(uuid,text,uuid,uuid) from public, anon;
grant execute on function public.assign_manual_identifier(uuid,text,uuid,uuid) to authenticated, service_role;
revoke execute on function public.try_uuid(text) from public, anon;
grant execute on function public.try_uuid(text) to authenticated, service_role;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.role_permissions_guard() from public, anon, authenticated;
revoke execute on function public.user_roles_guard() from public, anon, authenticated;
revoke execute on function public.protect_last_owner() from public, anon, authenticated;
revoke execute on function public.enforce_plan_limits() from public, anon, authenticated;
revoke execute on function public.stamp_branch_archive() from public, anon, authenticated;
revoke execute on function public.audit_row_change() from public, anon, authenticated;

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

-- ---------------------------------------------------------------- row level security
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- platform catalogue
create policy platform_settings_read on public.platform_settings for select to authenticated using (true);
create policy platform_settings_update on public.platform_settings for update to authenticated
  using ((select public.has_platform_permission('platform.settings.manage')))
  with check ((select public.has_platform_permission('platform.settings.manage')));

create policy plans_read on public.subscription_plans for select to authenticated using (true);
create policy plans_insert on public.subscription_plans for insert to authenticated
  with check ((select public.has_platform_permission('platform.plans.manage')));
create policy plans_update on public.subscription_plans for update to authenticated
  using ((select public.has_platform_permission('platform.plans.manage')))
  with check ((select public.has_platform_permission('platform.plans.manage')));

create policy features_read on public.platform_features for select to authenticated using (true);
create policy permissions_read on public.permissions for select to authenticated using (true);

-- organizations
create policy organizations_read on public.organizations for select to authenticated
  using (id in (select public.my_org_ids()) or (select public.has_platform_permission('platform.organizations.view')));
create policy organizations_update on public.organizations for update to authenticated
  using (public.has_permission(id, 'organizations.update') or (select public.has_platform_permission('platform.organizations.manage')))
  with check (public.has_permission(id, 'organizations.update') or (select public.has_platform_permission('platform.organizations.manage')));

create policy organization_settings_read on public.organization_settings for select to authenticated
  using (organization_id in (select public.my_org_ids()));
create policy organization_settings_update on public.organization_settings for update to authenticated
  using (public.has_permission(organization_id, 'organizations.update'))
  with check (public.has_permission(organization_id, 'organizations.update'));

create policy organization_features_read on public.organization_features for select to authenticated
  using (organization_id in (select public.my_org_ids()) or (select public.has_platform_permission('platform.organizations.view')));
create policy organization_features_insert on public.organization_features for insert to authenticated
  with check (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')));
create policy organization_features_update on public.organization_features for update to authenticated
  using (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')))
  with check (public.has_permission(organization_id, 'organizations.manage') or (select public.has_platform_permission('platform.organizations.manage')));

create policy subscriptions_read on public.subscriptions for select to authenticated
  using (public.has_permission_any(organization_id, 'subscriptions.view') or (select public.has_platform_permission('platform.organizations.view')));
create policy invoices_read on public.subscription_invoices for select to authenticated
  using (public.has_permission_any(organization_id, 'subscriptions.view') or (select public.has_platform_permission('platform.organizations.view')));
create policy usage_read on public.usage_metrics for select to authenticated
  using (public.has_permission_any(organization_id, 'subscriptions.view') or (select public.has_platform_permission('platform.organizations.view')));

-- branches, departments, positions
create policy branches_read on public.branches for select to authenticated
  using ((organization_id in (select public.my_org_ids()) and public.can_see_branch(organization_id, id))
      or (select public.has_platform_permission('platform.organizations.view')));
create policy branches_insert on public.branches for insert to authenticated
  with check (public.has_permission(organization_id, 'branches.create') and status <> 'archived');
create policy branches_update on public.branches for update to authenticated
  using (public.has_permission(organization_id, 'branches.update', id) or public.has_permission(organization_id, 'branches.archive', id))
  with check ((public.has_permission(organization_id, 'branches.update', id) and status <> 'archived')
           or public.has_permission(organization_id, 'branches.archive', id));

create policy departments_read on public.departments for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'departments.view'));
create policy departments_insert on public.departments for insert to authenticated
  with check (public.has_permission(organization_id, 'departments.manage'));
create policy departments_update on public.departments for update to authenticated
  using (public.has_permission(organization_id, 'departments.manage'))
  with check (public.has_permission(organization_id, 'departments.manage'));

create policy positions_read on public.positions for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'departments.view'));
create policy positions_insert on public.positions for insert to authenticated
  with check (public.has_permission(organization_id, 'departments.manage'));
create policy positions_update on public.positions for update to authenticated
  using (public.has_permission(organization_id, 'departments.manage'))
  with check (public.has_permission(organization_id, 'departments.manage'));
create policy positions_delete on public.positions for delete to authenticated
  using (public.has_permission(organization_id, 'departments.manage'));

-- identity
create policy persons_read on public.persons for select to authenticated
  using ((organization_id in (select public.my_org_ids()) and (public.has_permission_any(organization_id, 'users.view')
            or id in (select m.person_id from public.organization_memberships m where m.user_id = (select auth.uid()))))
      or public.has_support_access(organization_id));
create policy persons_update on public.persons for update to authenticated
  using (public.has_permission(organization_id, 'users.update'))
  with check (public.has_permission(organization_id, 'users.update'));

create policy user_accounts_read on public.user_accounts for select to authenticated using (id = (select auth.uid()));
create policy user_accounts_update on public.user_accounts for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy memberships_read on public.organization_memberships for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'users.view'))
      or public.has_support_access(organization_id));

-- roles and permissions
create policy roles_read on public.roles for select to authenticated
  using ((organization_id in (select public.my_org_ids())
          and (public.has_permission_any(organization_id, 'roles.view') or public.has_permission_any(organization_id, 'users.view')))
      or (organization_id is null and (select public.has_platform_permission('platform.organizations.view'))));
create policy roles_insert on public.roles for insert to authenticated
  with check (scope = 'organization' and public.has_permission(organization_id, 'roles.create'));
create policy roles_update on public.roles for update to authenticated
  using (not is_system and public.has_permission(organization_id, 'roles.update'))
  with check (not is_system and public.has_permission(organization_id, 'roles.update'));
create policy roles_delete on public.roles for delete to authenticated
  using (not is_system and public.has_permission(organization_id, 'roles.delete')
         and not exists (select 1 from public.user_roles ur where ur.role_id = roles.id));

create policy role_permissions_read on public.role_permissions for select to authenticated
  using ((organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'roles.view'))
      or (organization_id is null and (select public.has_platform_permission('platform.organizations.view'))));
-- Nobody can put a permission into a role unless they hold that permission themselves.
create policy role_permissions_insert on public.role_permissions for insert to authenticated
  with check (organization_id is not null and public.role_is_editable(role_id)
              and public.has_permission(organization_id, 'roles.assign_permissions')
              and public.has_permission(organization_id, permission_key));
create policy role_permissions_delete on public.role_permissions for delete to authenticated
  using (organization_id is not null and public.role_is_editable(role_id)
         and public.has_permission(organization_id, 'roles.assign_permissions'));

create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids())
          and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)))
      or (organization_id is null and (select public.has_platform_permission('platform.organizations.view'))));
-- Nobody can hand out a role that carries more than they hold at that scope.
create policy user_roles_insert on public.user_roles for insert to authenticated
  with check (organization_id is not null and scope_type in ('organization','branch','department')
              and public.has_permission(organization_id, 'users.assign_roles', branch_id)
              and public.role_within_authority(organization_id, role_id, branch_id));
create policy user_roles_delete on public.user_roles for delete to authenticated
  using (organization_id is not null
         and public.has_permission(organization_id, 'users.assign_roles', branch_id)
         and public.role_within_authority(organization_id, role_id, branch_id));

create policy overrides_read on public.user_permission_overrides for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));
create policy overrides_insert on public.user_permission_overrides for insert to authenticated
  with check (public.has_permission(organization_id, 'permissions.manage')
              and membership_id <> public.current_membership(organization_id)
              and (effect = 'deny' or public.has_permission(organization_id, permission_key, branch_id)));
create policy overrides_delete on public.user_permission_overrides for delete to authenticated
  using (public.has_permission(organization_id, 'permissions.manage')
         and membership_id <> public.current_membership(organization_id));

create policy branch_access_read on public.user_branch_access for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));
create policy branch_access_insert on public.user_branch_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles'));
create policy branch_access_delete on public.user_branch_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles'));

create policy department_access_read on public.user_department_access for select to authenticated
  using (organization_id in (select public.my_org_ids())
         and (public.has_permission_any(organization_id, 'users.view') or membership_id = public.current_membership(organization_id)));
create policy department_access_insert on public.user_department_access for insert to authenticated
  with check (public.has_permission(organization_id, 'users.assign_roles'));
create policy department_access_delete on public.user_department_access for delete to authenticated
  using (public.has_permission(organization_id, 'users.assign_roles'));

-- registration identifiers
create policy schemes_read on public.identifier_schemes for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'registration.view'));
create policy schemes_insert on public.identifier_schemes for insert to authenticated
  with check (public.has_permission(organization_id, 'registration.configure'));
create policy schemes_update on public.identifier_schemes for update to authenticated
  using (public.has_permission(organization_id, 'registration.configure'))
  with check (public.has_permission(organization_id, 'registration.configure'));
create policy sequences_read on public.identifier_sequences for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'registration.view'));
create policy issued_read on public.issued_identifiers for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission(organization_id, 'registration.view', branch_id));
create policy registration_codes_read on public.registration_codes for select to authenticated
  using (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'registration.view'));
create policy registration_codes_insert on public.registration_codes for insert to authenticated
  with check (public.has_permission(organization_id, 'registration.generate'));

-- infrastructure
create policy audit_read on public.audit_logs for select to authenticated
  using ((organization_id is not null and organization_id in (select public.my_org_ids())
          and public.has_permission_any(organization_id, 'audit_logs.view'))
      or ((select public.has_platform_permission('platform.audit_logs.view'))
          and (organization_id is null or entity_type in ('organizations','subscriptions','support_access_grants'))));

create policy activity_read on public.activity_logs for select to authenticated
  using (user_id = (select auth.uid())
      or (organization_id in (select public.my_org_ids()) and public.has_permission_any(organization_id, 'audit_logs.view')));
create policy activity_insert on public.activity_logs for insert to authenticated
  with check (user_id = (select auth.uid()) and (organization_id is null or organization_id in (select public.my_org_ids())));

create policy devices_read on public.devices for select to authenticated using (user_id = (select auth.uid()));
create policy devices_insert on public.devices for insert to authenticated with check (user_id = (select auth.uid()));
create policy devices_update on public.devices for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy devices_delete on public.devices for delete to authenticated using (user_id = (select auth.uid()));

create policy support_access_read on public.support_access_grants for select to authenticated
  using (public.has_permission(organization_id, 'organizations.manage') or grantee_user_id = (select auth.uid()));
create policy support_access_insert on public.support_access_grants for insert to authenticated
  with check (public.has_permission(organization_id, 'organizations.manage') and granted_by = (select auth.uid()));
create policy support_access_update on public.support_access_grants for update to authenticated
  using (public.has_permission(organization_id, 'organizations.manage'))
  with check (public.has_permission(organization_id, 'organizations.manage'));

-- organization logo files: <organization id>/<file>
create policy org_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'org-assets' and (public.try_uuid((storage.foldername(name))[1]) in (select public.my_org_ids())
         or (select public.has_platform_permission('platform.organizations.view'))));
create policy org_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
create policy org_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'))
  with check (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));
create policy org_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'org-assets' and public.has_permission(public.try_uuid((storage.foldername(name))[1]), 'organizations.update'));

-- ---------------------------------------------------------------- seed catalogue
insert into public.platform_settings default values;

insert into public.permissions (key, module, scope, name_ar, name_en, sort_order) values
  ('organizations.view','organizations','organization','عرض بيانات المؤسسة','View organization',10),
  ('organizations.update','organizations','organization','تعديل بيانات المؤسسة','Edit organization',11),
  ('organizations.manage','organizations','organization','إدارة الوحدات والدعم الفني','Manage modules and support access',12),
  ('branches.view','branches','organization','عرض الفروع','View branches',20),
  ('branches.create','branches','organization','إضافة فرع','Create branches',21),
  ('branches.update','branches','organization','تعديل الفروع','Edit branches',22),
  ('branches.archive','branches','organization','أرشفة الفروع','Archive branches',23),
  ('departments.view','departments','organization','عرض الأقسام','View departments',30),
  ('departments.manage','departments','organization','إدارة الأقسام','Manage departments',31),
  ('users.view','users','organization','عرض المستخدمين','View users',40),
  ('users.create','users','organization','دعوة مستخدمين','Invite users',41),
  ('users.update','users','organization','تعديل بيانات المستخدمين','Edit users',42),
  ('users.suspend','users','organization','إيقاف المستخدمين','Suspend users',43),
  ('users.assign_roles','users','organization','إسناد الأدوار','Assign roles',44),
  ('roles.view','roles','organization','عرض الأدوار','View roles',50),
  ('roles.create','roles','organization','إنشاء أدوار','Create roles',51),
  ('roles.update','roles','organization','تعديل الأدوار','Edit roles',52),
  ('roles.delete','roles','organization','حذف الأدوار','Delete roles',53),
  ('roles.assign_permissions','roles','organization','تحديد صلاحيات الأدوار','Set role permissions',54),
  ('permissions.view','permissions','organization','عرض الصلاحيات','View permissions',60),
  ('permissions.manage','permissions','organization','إدارة الاستثناءات الفردية','Manage individual overrides',61),
  ('registration.view','registration','organization','عرض أرقام التسجيل','View registration numbers',70),
  ('registration.configure','registration','organization','ضبط أنظمة الترقيم','Configure numbering',71),
  ('registration.generate','registration','organization','إصدار أرقام التسجيل','Issue registration numbers',72),
  ('registration.import','registration','organization','استيراد أرقام التسجيل','Import registration numbers',73),
  ('subscriptions.view','subscriptions','organization','عرض الاشتراك','View subscription',80),
  ('subscriptions.manage','subscriptions','organization','إدارة الاشتراك','Manage subscription',81),
  ('audit_logs.view','audit_logs','organization','عرض سجل التدقيق','View audit log',90),
  ('platform.organizations.view','platform','platform','عرض المؤسسات','View organizations',100),
  ('platform.organizations.manage','platform','platform','إدارة المؤسسات','Manage organizations',101),
  ('platform.subscriptions.manage','platform','platform','إدارة الاشتراكات','Manage subscriptions',102),
  ('platform.plans.manage','platform','platform','إدارة الباقات','Manage plans',103),
  ('platform.settings.manage','platform','platform','إعدادات المنصة','Platform settings',104),
  ('platform.audit_logs.view','platform','platform','سجل تدقيق المنصة','Platform audit log',105);

insert into public.roles (id, organization_id, scope, key, name_ar, name_en, is_system) values
  ('00000000-0000-4000-a000-000000000001', null, 'platform', 'platform_super_admin', 'مدير المنصة', 'Platform super admin', true);
insert into public.role_permissions (role_id, permission_key)
select '00000000-0000-4000-a000-000000000001', key from public.permissions where scope = 'platform';

insert into public.platform_features (key, name_ar, name_en, is_core, is_available, sort_order) values
  ('core','الأساس والمؤسسة','Core and organization',true,true,1),
  ('branches','الفروع والأقسام','Branches and departments',true,true,2),
  ('identity','المستخدمون والأدوار','Users and roles',true,true,3),
  ('registration','أرقام التسجيل','Registration numbers',false,true,4),
  ('audit','سجل التدقيق','Audit log',false,true,5),
  ('academics','الشؤون الأكاديمية','Academics',false,false,10),
  ('finance','الشؤون المالية','Finance',false,false,11),
  ('hr','الموارد البشرية','Human resources',false,false,12);

insert into public.subscription_plans (code, name_ar, name_en, price, currency_code, billing_interval, max_branches, max_users, max_students, features, sort_order) values
  ('starter','الباقة الأساسية','Starter',49,'USD','monthly',1,10,300,'["core","branches","identity","registration"]',1),
  ('growth','باقة النمو','Growth',129,'USD','monthly',5,50,2000,'["core","branches","identity","registration","audit"]',2),
  ('enterprise','باقة المؤسسات','Enterprise',399,'USD','monthly',null,null,null,'["core","branches","identity","registration","audit"]',3);

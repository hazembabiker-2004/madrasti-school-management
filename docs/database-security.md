# أمان قاعدة البيانات وإعداد المنصة — Database security & platform setup

## مصدر SQL الموحّد — Single source of truth

- **`supabase/migrations/` is the canonical home of every new migration**,
  named `<14-digit UTC timestamp>_<snake_case>.sql`.
- `docs/sql/phase01_*.sql` and their `drizzle/migrations/000*_*.sql` copies are
  the frozen phase-01 baseline. They must stay byte-identical to each other;
  `bun run check:sql` (run in CI) fails on drift or on new SQL added to the
  legacy locations.
- Apply order on a fresh database: phase-01 core, phase-01 grants, then
  `supabase/migrations/*.sql` in filename order (06, 07, 08, 09, 10,
  pre-live hardening `20261224043000`, 11). CI does exactly this against a
  throwaway Postgres (`scripts/ci-db.sh`, with
  `supabase/tests/ci_bootstrap.sql` standing in for the Supabase-managed
  `auth`/`storage` schemas and mirroring Supabase default privileges) and
  runs `tenant_isolation.sql` (167 assertions) plus
  `pre_live_hardening.sql` (40), both with pinned counts.
- When the phase-01 baseline lands inside `supabase/migrations/`
  (`20261223233700`/`233701`), it is applied by the same filename order and
  `docs/sql` is never applied again; `ci-db.sh` detects this automatically.
  On the current live project (verified empty: no tables/migrations) the
  baseline is **executed**, not marked with `migration repair` — repair is
  only for a project where phase 01 already exists. The baseline package's
  hash manifest must be regenerated on the final migration hashes after
  this integration merges, before it is pushed.

## إعداد أول مدير للمنصة — First platform admin (secure bootstrap)

`claim_platform_admin()` fails closed. Before anyone can claim the role, the
operator allowlists exactly one email through a privileged channel (Supabase
dashboard SQL editor or service role — never through the app API, and the
allowlisted value is not readable by authenticated users):

```sql
update public.platform_settings
set bootstrap_admin_email = 'owner@example.com';
```

Then that person signs up / signs in with the **same email, confirmed**, and
claims the role from `/setup`. The function verifies the confirmed email
against `auth.users`, clears the allowlist, and stamps
`setup_completed_at`. Once any platform role exists, further claims raise
`ALREADY_CLAIMED`. After setup, close or restrict public sign-up in Supabase
Auth settings and keep email confirmation enabled.

If the admin account is ever lost, recovery is an operator action in the SQL
editor (insert a `user_roles` row for the `platform_super_admin` role), not a
re-opened bootstrap.

## قواعد مرحلة 06 — Phase 06 rules

- `accept_invitations()` requires a confirmed email (`auth.users`), not just
  a JWT email claim: `EMAIL_NOT_CONFIRMED`.
- Partial platform grants compose safely: creating an organization requires
  `platform.organizations.manage` + `.view` + `platform.subscriptions.manage`
  (it also creates the first subscription and owner); changing organization
  status requires manage + view; assigning a subscription requires
  `platform.subscriptions.manage` + `platform.organizations.view`.
- Subscription caps in SQL: period end at most 5 years out, branch/user
  overrides between 1 and 100000 (`INVALID_PERIOD` / `INVALID_LIMIT`), plus
  `NOT VALID` check constraints so legacy rows cannot block the migration.
- Reserved organization slugs (`admin`, `api`, `auth`, `platform`, …) are
  rejected with `RESERVED_SLUG`.
- Inactive subscription plans are visible only to platform plan/organization
  viewers; tenants see active plans only.
- The `org-assets` storage bucket is created private by migration, capped at
  2 MiB, raster images only (`image/png`, `image/jpeg`, `image/webp`, no
  SVG). Phase-01 object policies scope every object to
  `<organization id>/<file>`.

## ما يزال على المشغّل — Operator responsibilities

- Rotate any real secrets that were ever committed (historical `.env`) and
  decide on Git-history cleanup; code cannot rotate credentials.
- Verify live Supabase Auth settings (email confirmation on, public sign-up
  restricted after setup) and that migrations were applied to the live
  project; CI proves the SQL on a throwaway database, not on production.

## بوابة الباقة والمنح — Plan gate & grants (pre-live integration)

- `sync_organization_features(org, plan)` (phase 06) is the single definition
  of plan-gated modules: core features always on, non-core only when the
  plan lists them. Every `create_organization` redefinition (06–11) and
  `platform_assign_subscription` call it, so a phase copying
  `create_organization` forward cannot silently drop the gate;
  `check:sql` fails any redefinition that does not. Plan changes disable
  out-of-plan features immediately and preserve owner toggles inside the
  plan. School modules (academics/attendance/grades/timetable/finance) are
  seeded into every plan by their phase migrations; narrowing a plan later
  re-gates through the same sync.
- Owners cannot unlock out-of-plan features directly:
  `organization_features` insert/update policies require
  `feature_in_current_plan()` for `enabled = true` (platform organization
  managers keep an explicit override; disabling always works).
- Every phase table (07–11, 27 tables) revokes Supabase default grants from
  `public, anon, authenticated` before its intended grants and grants
  `service_role` explicitly. Pre-live hardening additionally revokes
  default privileges for future tables/sequences and explicit function
  execute; PostgreSQL's built-in PUBLIC execute on new functions cannot be
  removed by default privileges, so each function still revokes execute in
  its own migration (`check:sql` enforces table/function revokes and pinned
  `search_path` on security-definer functions).
- `public.rls_auto_enable()` execute is revoked from anon/authenticated by
  hardening when present (security-advisor warnings).
- Rollback/compensation scripts for 06–11 and hardening live in
  `supabase/rollback/` (strict reverse order, confirm flags, forward-fix
  preferred after real data); `scripts/test-rollback.sh` rehearses
  apply → suites → reverse rollback → re-apply → suites on a throwaway DB.
- Phase 06/07 vulnerability closure (`20261224070000_phase67_vuln_fixes.sql`,
  corrective, stacked on this integration): the permission engine itself
  enforces module entitlement (`has_permission`/`has_permission_any` check
  the permission's feature is in the live subscription plan — past_due has
  a 30-day grace — and switched on; `role_within_authority` uses raw RBAC),
  guardians follow their students' branches (unlinked = organization-wide
  permission only, shared = every linked branch), section capacity is
  re-checked on transfer and cannot shrink below headcount, enrollment
  requires a live subscription period/year/term/branch and an enrollable
  student, direct updates keep section/student/staff/year/department/
  position/branch invariants, clearly-custom starter-key roles lose the
  phase-07 widening (`repair_starter_role_widening`, service-role only),
  suspended accounts cannot claim platform admin or accept invitations,
  registration codes pin `created_by`, are 16 hex chars and redeem once
  atomically (`redeem_registration_code`), subscription assignment is
  serialized on the organization row and plan-disabled features re-enable
  on upgrade (`disabled_by_plan`), organization timezone/country/currency
  validate against platform lists on every write, activity logs are
  RPC-only (`log_activity`) with PII-value redaction, and student/staff
  creation validates contact/birth/hire dates, national-id uniqueness,
  identifier-scheme type, department/branch match and the applicant cap.
  Forward-fix only, no rollback script. Tests: `supabase/tests/phase67_fixes.sql`
  (47 assertions) wired into `scripts/ci-db.sh`.

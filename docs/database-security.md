# أمان قاعدة البيانات وإعداد المنصة — Database security & platform setup

## مصدر SQL الموحّد — Single source of truth

- **`supabase/migrations/` is the canonical home of every new migration**,
  named `<14-digit UTC timestamp>_<snake_case>.sql`.
- `docs/sql/phase01_*.sql` and their `drizzle/migrations/000*_*.sql` copies are
  the frozen phase-01 baseline. They must stay byte-identical to each other;
  `bun run check:sql` (run in CI) fails on drift or on new SQL added to the
  legacy locations.
- Apply order on a fresh database: phase-01 core, phase-01 grants, then
  `supabase/migrations/*.sql` in filename order. The unified gate
  `scripts/ci-db.sh` (`bun run quality:db`) does exactly this against a
  throwaway Postgres — baseline from `supabase/migrations/` once those
  migrations land, otherwise the frozen pair — with
  `supabase/tests/ci_bootstrap.sql` standing in for the Supabase-managed
  `auth`/`storage` schemas, then runs every suite in `supabase/tests/`
  against its pinned `TESTS_PASSED` count in
  `supabase/tests/expected-counts.txt`. See [ci.md](ci.md) for the CI
  workflow status; until it is uploaded, this gate is local and binding.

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

## قواعد الواجهة مفروضة في قاعدة البيانات — Interface rules in the DB

The same migration also enforces, in RLS policies, column grants,
constraints and triggers, every rule the interface already applied, so
direct API callers cannot bypass them (tenant-isolation suite T14):

- **Branches:** an archived branch can only be touched (edited, kept
  archived, or reactivated) with `branches.archive`; archiving a live
  branch also needs `branches.archive`; editing a live branch needs
  `branches.update` or `branches.archive`.
- **Overrides & access:** a `deny` override can never target an owner
  (the last owner cannot be locked out person-by-person), no override
  on an owner can be removed through the API, and branch/department
  access is never granted to oneself or to an owner, nor into a
  branch/department the caller cannot see.
- **Roles:** a role that is still assigned cannot be deleted — the
  `roles_delete` policy refuses it and a trigger raises `ROLE_IN_USE`
  for every other writer (organization cascade deletion still works).
- **PII scope & columns:** `persons` and `organization_memberships`
  rows follow the caller's `users.view` scope (organization-wide, or
  the branches/departments they hold it in, or themselves, or an
  explicit support-access grant). `persons.email`, `gender`,
  `date_of_birth`, `national_id` and `created_by` are not readable
  through the API at all; membership/audit/activity/registration-code
  column grants name exactly what the interface reads.
- **Features vs plan:** `organization_features` can only enable an
  available feature that is core or included in the current
  subscription plan (`FEATURE_NOT_IN_PLAN` / `FEATURE_UNAVAILABLE`);
  organization creation enables in-plan features only and assigning a
  smaller plan disables out-of-plan features.
- **Registration codes:** reading/creating needs organization-wide
  `registration.view`/`registration.generate`; expiry must be in the
  future and within 366 days; a code is single-use (`used_at` stamped
  once, never moved, cleared, or after expiry) and its identity
  fields are immutable.
- **Manual identifiers:** `assign_manual_identifier` refuses inactive
  schemes (`SCHEME_INACTIVE`), archived branches, branch-scoped
  schemes without a branch, and department-coded schemes, and
  respects the caller's `registration.generate` scope.
- **Audit & activity:** rows are readable only with organization-wide
  `audit_logs.view` in that organization (platform audit viewers keep
  platform-level entities only); `correlation_id` is not exposed;
  metadata is sanitized on write so credential/PII-shaped keys
  (`password`, `token`, `email`, `phone`, …) never enter the trail,
  and activity metadata is capped at 2 KiB.
- **org-assets:** private bucket, 2 MiB, PNG/JPEG/WebP only; object
  policies pin the exact `<organization id>/<file>` shape with a
  raster extension and no nested folders, writes need
  `organizations.update`, and `organizations.logo_path` must point
  inside the organization's own folder.

## ما يزال على المشغّل — Operator responsibilities

- Rotate any real secrets that were ever committed (historical `.env`) and
  decide on Git-history cleanup; code cannot rotate credentials.
- Verify live Supabase Auth settings (email confirmation on, public sign-up
  restricted after setup) and that migrations were applied to the live
  project; the database gate proves the SQL on a throwaway database, not
  on production.
- Backups with a proven restore trial and PITR are launch gates, not
  optional hardening; the full list is in
  [launch-checklist.md](launch-checklist.md).

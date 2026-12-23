# أمان قاعدة البيانات وإعداد المنصة — Database security & platform setup

## مصدر SQL الموحّد — Single source of truth

- **`supabase/migrations/` is the canonical home of every new migration**,
  named `<14-digit UTC timestamp>_<snake_case>.sql`.
- `docs/sql/phase01_*.sql` and their `drizzle/migrations/000*_*.sql` copies are
  the frozen phase-01 baseline. They must stay byte-identical to each other;
  `bun run check:sql` (run in CI) fails on drift or on new SQL added to the
  legacy locations.
- Apply order on a fresh database: phase-01 core, phase-01 grants, then
  `supabase/migrations/*.sql` in filename order. CI does exactly this against
  a throwaway Postgres (with `supabase/tests/ci_bootstrap.sql` standing in for
  the Supabase-managed `auth`/`storage` schemas) and runs
  `supabase/tests/tenant_isolation.sql`.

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
  SVG). Rollout order before any branding use: phase 01 creates the four
  `org_assets_*` object policies, phase 06 creates the bucket they guard,
  `20261224043000` re-asserts both, and
  `20261224043100_org_assets_storage_hardening.sql` pins the final shape —
  object names exactly `<organization uuid>/logo-<digits>.(png|jpg|webp)`,
  reads for active members of that organization (or platform organization
  viewers), writes only with `organizations.update` on that organization,
  nothing for `anon`, at most 10 logo objects per organization, and the
  migration refuses to apply while any other permissive policy exists on
  `storage.objects`. `organizations.logo_path` can only point at the
  organization's own logo object; `platform_settings.logo_path` stays null
  until a platform-logo bucket and policies ship. The app signs logo URLs
  for 15 minutes, validates type/size/file signature before upload, and
  sweeps unreferenced logo objects older than one hour. Any future file
  type (student documents, attachments) needs its own bucket, limits, and
  policies — never reuse `org-assets`.

## ما يزال على المشغّل — Operator responsibilities

- Rotate any real secrets that were ever committed (historical `.env`) and
  decide on Git-history cleanup; code cannot rotate credentials.
- Verify live Supabase Auth settings (email confirmation on, public sign-up
  restricted after setup) and that migrations were applied to the live
  project; CI proves the SQL on a throwaway database, not on production.

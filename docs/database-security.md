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
  for 15 minutes and only for the organization's own logo path, validates
  type/size/file signature before upload, and — on each logo upload or
  removal, with no scheduled retry — sweeps unreferenced logo objects
  older than one hour, surfacing any cleanup it could not complete. Any
  future file type (student documents, attachments) needs its own bucket,
  limits, and policies — never reuse `org-assets`.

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
- Verify live Supabase Auth settings (email confirmation on; public sign-up
  is already closed live, `disable_signup=true` verified 2026-12-24) and
  that migrations were applied to the live
  project; the database gate proves the SQL on a throwaway database, not
  on production.
- Backups with a proven restore trial and PITR are launch gates, not
  optional hardening; the full list is in
  [launch-checklist.md](launch-checklist.md).

## بوابة إعدادات Auth الحية — Live Auth settings gate (NO-GO until done)

Verified live state (2026-12-24, read-only): the project is empty and clean
(no users, no platform admin claimed) and public sign-up is closed
(`disable_signup=true`, verified read-only 2026-12-24), **but** `site_url`
is still `http://localhost:3000`, the redirect allow-list is empty, and
there are no backups/PITR — those items remain open. No live write may happen
until this gate passes; the required settings are codified in
`supabase/config.toml` (`[auth]` / `[auth.email]`) and pinned by
`src/test/auth-config.test.ts`:

- `enable_signup = false` and `enable_anonymous_sign_ins = false` — the app
  has no sign-up screen; accounts are operator-created (dashboard invite /
  service role), which still works with sign-up closed. Never rely on the
  bootstrap allowlist alone while strangers can register.
- `enable_confirmations = true` (no autoconfirm), `double_confirm_changes`
  and `secure_password_change` on, `minimum_password_length = 10`.
- `site_url` comes from the `SITE_URL` environment value at config-push
  time and must be the production HTTPS origin — **never localhost** — and
  `additional_redirect_urls` must list the exact production redirect URLs
  (no wildcards beyond the app's own paths) before pushing.
- Refresh-token rotation on, JWT expiry 3600s.

Operator checklist, in order, before any live migration or launch:

1. `project_id` in `supabase/config.toml` was fixed to the verified live ref
   (PR #38); confirm no linked CLI command targets another project.
2. Set `SITE_URL` + redirect URLs, push Auth config, then re-read the live
   Auth settings and confirm: sign-up closed, anonymous off, confirmation
   on, site/redirect URLs are production HTTPS (no localhost).
3. Create the first admin account through the privileged channel with a
   confirmed email, allowlist that exact email in `bootstrap_admin_email`,
   claim once from `/setup`, and verify the allowlist was cleared and
   `setup_completed_at` stamped. A second claim must raise
   `ALREADY_CLAIMED`.
4. Enable backups (and PITR if the plan allows) and prove a restore on a
   throwaway project before real tenant data exists.
5. Rotate every secret that was ever committed (historical `.env`).
6. Known gap to close before inviting real users: there is no
   set-password / password-reset screen yet, so invited users cannot set a
   password from the invite link inside the app; until that screen ships,
   the operator sets initial passwords through the privileged channel.

### SMTP + domain execution plan (ready to run, awaiting Hazem's domain decision)

No value below is decided here: `<PROD_DOMAIN>`, the sender address, and the
SMTP provider are Hazem's call. Everything else is prepared so the gate is a
single sitting once he decides. Nothing in this section is executed live yet.

1. **Domain/DNS (operator, after decision):** point `<PROD_DOMAIN>` at the
   production deployment with HTTPS; add the SMTP provider's SPF and DKIM
   records and a DMARC record (`p=none` first, tighten after a clean week);
   verify the sender identity in the provider before sending anything.
2. **Config values:** set `SITE_URL=https://<PROD_DOMAIN>`,
   `additional_redirect_urls = ["https://<PROD_DOMAIN>/login",
"https://<PROD_DOMAIN>/setup"]` (add the set-password route when it
   ships; no localhost, no bare wildcards), and the `SMTP_*` environment
   values named in the commented `[auth.email.smtp]` template in
   `supabase/config.toml`. Secrets live only in the operator environment /
   Secure Vault, never in git or chat.
3. **Email templates:** Arabic-first invite/confirmation/recovery templates
   with the production sender name; links must land on `SITE_URL` paths
   only. Raise `rate_limit_email_sent` from the live value of 2 to the
   provider's agreed quota in the same change, so invites are not throttled.
4. **Apply + verify (one sitting, with rollback):** push Auth config, then
   re-read live Auth settings and assert: sign-up closed, anonymous off,
   confirmation on, site/redirect URLs are production HTTPS, custom SMTP
   enabled. Send one invite + one confirmation to an operator mailbox and
   complete both flows end to end. Rollback = re-push the previous config
   values; no schema or data is touched by this gate.
5. **Then** the bootstrap claim (checklist item 3 above) and only after it
   the staged migrations, per the migration-gates plan.

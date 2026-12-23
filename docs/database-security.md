# أمان قاعدة البيانات وإعداد المنصة — Database security & platform setup

## مصدر SQL الموحّد — Single source of truth

- **`supabase/migrations/` is the canonical home of every migration**,
  including the phase-01 baseline, named
  `<14-digit UTC timestamp>_<snake_case>.sql`.
- The baseline lives in migrations as
  `20261223233700_phase01_core.sql` and `20261223233701_phase01_grants.sql`
  (comment-only header + body byte-identical to the frozen copies below), so
  `supabase db push` on a fresh project applies phase 01 first, then phase 06
  (`20261223233800`) and later phases in filename order.
- `docs/sql/phase01_*.sql` and their `drizzle/migrations/000*_*.sql` copies are
  now a frozen archive of that baseline. They must stay byte-identical to
  each other and to the baseline bodies; `bun run check:sql` (run in CI)
  fails on drift or on new SQL added to `docs/sql/` or anywhere under
  `drizzle/`. Never apply the archive copies directly.
- Apply order on a fresh database is simply `supabase/migrations/*.sql` in
  filename order. CI does exactly this against a throwaway Postgres (with
  `supabase/tests/ci_bootstrap.sql` standing in for the Supabase-managed
  `auth`/`storage` schemas) and runs `supabase/tests/tenant_isolation.sql`.

## خط الأساس مرحلة 01 — Phase 01 baseline: fresh vs already-applied projects

The baseline files create the phase-01 tables, so they must only ever
**execute** on a project where phase 01 does not exist yet. On a live project
where phase 01 was already applied (for example by hand, before the baseline
entered `supabase/migrations/`), executing them against the existing tables
will fail and must not be attempted or forced. Instead, mark both versions as
applied **without executing them** — but only after verifying the live state
with read-only checks. Do not run `supabase db push` before this decision:
push would try to execute the baseline first.

1. Verify what the project has recorded and what actually exists:

   ```sql
   -- Is there a recorded migration history at all?
   select to_regclass('supabase_migrations.schema_migrations') as history_table;

   -- If the history table exists, which versions are recorded?
   select version from supabase_migrations.schema_migrations order by version;

   -- Do the phase-01 tables already exist? (spot checks; all must be non-null)
   select to_regclass('public.platform_settings') as platform_settings,
          to_regclass('public.organizations') as organizations,
          to_regclass('public.organization_memberships') as organization_memberships,
          to_regclass('public.roles') as roles;
   ```

   Marking the grants baseline applied also asserts the phase-01
   least-privilege grants are already in place, so spot-check them too (for
   a project with only phase 01 applied, `anon` holds no table privileges):

   ```sql
   select has_table_privilege('anon', 'public.organizations', 'select') as anon_can_select,
          has_table_privilege('authenticated', 'public.organizations', 'select')
            as authenticated_can_select;
   ```

2. Act on exactly one of these states:
   - **Tables exist, versions `20261223233700`/`20261223233701` not recorded**
     (the expected state of a hand-applied live project): record both as
     applied without executing them, core first, then grants:

     ```bash
     supabase migration repair --status applied 20261223233700
     supabase migration repair --status applied 20261223233701
     ```

     `migration repair` only writes the version into
     `supabase_migrations.schema_migrations`; it runs no SQL from the files.
     Re-run the history query to confirm both versions are recorded, and
     only then may `supabase db push` apply phase 06 and later.

   - **Tables do not exist, versions not recorded** (fresh project): do
     **not** repair anything. `supabase db push` executes the baseline, then
     the later phases, in filename order.
   - **Tables exist and both versions are already recorded**: nothing to do;
     push applies only the later phases.
   - **Anything partial or contradictory** (some phase-01 tables missing,
     only one baseline version recorded, grants spot-check unexpected):
     stop. Do not repair and do not execute the baseline; investigate the
     project's real state first. Repairing over a partial schema would make
     the recorded history lie about what is actually applied.

Never edit the baseline files to make them re-runnable on existing tables;
that would fork them from the frozen phase-01 archive. Schema corrections
always ship as a new, later migration.

## إغلاق RLS والمنح — RLS/grants closure (pre-live, 2026-12-24)

Live read-only inventory found the project empty (no public tables, policies
or migrations) but with Supabase default privileges granting
`anon`/`authenticated` full rights (`arwdDxtm`) on future public tables,
`rwU` on future sequences and `EXECUTE` on future functions, plus two advisor
WARNs for `public.rls_auto_enable()` being EXECUTE-able by
`anon`/`authenticated`. The closure, applied in the baseline and at the start
of every phase (06-11) while nothing is merged/applied live yet:

- `alter default privileges ... revoke ... from public, anon, authenticated`
  for tables and sequences in schema `public`, `revoke execute on functions`
  from `anon, authenticated` in schema plus the **global** (no-schema)
  `revoke execute on functions from public` and `revoke usage on types from
public` forms. The in-schema form alone does **not** remove the PUBLIC
  `=X`/`=U` defaults on new functions/types (verified on throwaway
  Postgres); both forms are required.
- Default privileges are per creator role: this revokes the migration
  role's defaults. Objects created by another role (e.g. `supabase_admin`
  via Dashboard) keep that role's defaults, so every phase also revokes
  per-object grants `from public, anon, authenticated` and grants
  `service_role` explicitly (it no longer inherits access once defaults are
  revoked; phase 11 originally missed that explicit grant).
- `revoke execute on function public.rls_auto_enable() from public, anon,
authenticated` (guarded by `to_regprocedure`, in the baseline and phase
  06). Revoking EXECUTE does not stop the `ensure_rls` event trigger from
  auto-enabling RLS on new public tables (verified, including tables
  created by another role).
- Every function pins `set search_path = public, pg_temp` (`pg_temp` last,
  so a temp table cannot shadow a public table inside SECURITY DEFINER
  code; `search_path = public` alone searches `pg_temp` first), and every
  SECURITY DEFINER function revokes EXECUTE from `public, anon` and grants
  only the intended callers. Internal trigger/helper functions grant
  EXECUTE to nobody.
- CI simulates the live defaults in `supabase/tests/ci_bootstrap.sql`
  (tables/sequences/functions/types, plus `rls_auto_enable`/`ensure_rls`)
  and `tenant_isolation.sql` section T19 (9 assertions; T18 is phase-11
  finance) checks the 27 phase 07-11 tables, default privileges, probe
  objects, `rls_auto_enable`, function EXECUTE/search_path, RLS+policies on
  all 57 public tables and sequences using `has_*_privilege` and
  `pg_default_acl` -- not `information_schema` grant views, which are
  caller-filtered and blind to PUBLIC grants. Total: `TESTS_PASSED 163`.

After the first live application, migrations are immutable again: further
grant/RLS fixes ship as new migrations, never by editing these files or
their manifest hashes.

## قواعد الترحيلات — Migration rules enforced by `check:sql`

`scripts/check-sql-source.mjs` (`bun run check:sql`, run in CI) enforces:

- Migration names are `<14-digit UTC timestamp>_<snake_case>.sql`; timestamps
  are unique and calendar-valid, and increase together with the phase number
  (the two phase-01 baseline files share phase 1; every later phase sorts
  after all earlier phases).
- No migration file is empty or comments-only, and no new SQL may appear in
  `docs/sql/` or anywhere under `drizzle/` (both frozen; see above).
- The phase-01 baseline bodies match the frozen `docs/sql` copies exactly,
  behind a comment-only header.
- **Hash manifest:** every migration is pinned by SHA-256 in
  `supabase/migrations-manifest.json`. Editing, renaming, or deleting a
  recorded (merged/applied) migration fails the check. The intended update
  mechanism is append-only: when adding a brand-new migration, run
  `node scripts/check-sql-source.mjs --write-manifest`, which appends only
  the new file's hash and refuses to change or drop an existing entry, and
  commit the manifest in the same PR. If the check reports a hash mismatch,
  revert the migration and ship the fix as a new migration — never update an
  existing hash to make it pass. A PR that changes an existing manifest hash
  is a red flag for the Tech Lead to reject, with the single exception of a
  documented pre-live decision (renumbering, or the 2026-12-24 vuln2
  RLS/grants closure below, which amended unmerged/unapplied migrations and
  the frozen baseline copies together before any live application).
- **Future timestamps:** phases 07–10 (and 11 when it lands) currently carry
  timestamps ahead of real time. The check reports this as a notice, not a
  failure, because renumbering them is a Tech Lead decision. Until that
  decision (or until real time passes the last timestamp), the binding rule
  is: **no new migration may carry a timestamp less than or equal to the
  latest existing timestamp** (`20261224050000` in the phase-11 stack), or
  it would sort into the middle of the already-reviewed sequence. Pick the
  new timestamp manually above that bound; do not trust a generator's
  wall-clock timestamp while the sequence is ahead of it.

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
- Before the first `supabase db push` against a project where phase 01 was
  already applied, complete the baseline verification and
  `migration repair` steps above; never execute the baseline files against
  existing tables.

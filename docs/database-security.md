# أمان قاعدة البيانات وإعداد المنصة — Database security & platform setup

## مصدر SQL الموحّد — Single source of truth

- **`supabase/migrations/` is the canonical home of every new migration**,
  named `<14-digit UTC timestamp>_<snake_case>.sql`.
- `docs/sql/phase01_*.sql` and their `drizzle/migrations/000*_*.sql` copies are
  the frozen phase-01 baseline. They must stay byte-identical to each other;
  `bun run check:sql` (local quality gate today; in CI once the
  workflow is pushed and green) fails on drift or on new SQL added to the
  legacy locations.
- Apply order on a fresh database: `supabase/migrations/*.sql` in
  filename order (the phase-01 baseline and grants are the first
  canonical migrations there). The unified gate `scripts/ci-db.sh`
  (`bun run quality:db`) does exactly this against a throwaway
  Postgres, with
  `supabase/tests/ci_bootstrap.sql` standing in for the Supabase-managed
  `auth`/`storage` schemas, then runs every suite in `supabase/tests/`
  against its pinned `TESTS_PASSED` count in
  `supabase/tests/expected-counts.txt`. See [ci.md](ci.md) for the CI
  workflow status; until it is uploaded, this gate is local and binding.

## إعداد أول مدير للمنصة — First platform admin (secure bootstrap)

`claim_platform_admin()` fails closed. Before anyone can claim the role, the
operator allowlists exactly one email through a privileged channel (Supabase
dashboard SQL editor or service role — never through the app API, and the
allowlisted value is not readable by authenticated users). The address is
passed only through that privileged parameter channel: it is never written
in this repository, in shell commands, in logs, or in chat, and no example
address is documented here on purpose.

The account itself is created or invited through the same privileged
channel with a **confirmed email** (public sign-up is closed; there is no
sign-up screen), and its owner chooses the password personally — a
password is never sent in chat or stored in a file. That person then signs
in at `/login`, is routed to `/setup`, and claims the role there. The
function verifies the confirmed email against `auth.users`, clears the
allowlist, and stamps `setup_completed_at`. Once any platform role exists,
further claims raise `ALREADY_CLAIMED`. Public sign-up stays closed and
email confirmation stays enabled after setup; verify a non-admin is denied
in the UI and by direct API alike.

Current state (2026-12-24): this path is built and locally tested but has
**not** been executed live; it is deferred by the owner's decision, and
the live project still has zero users and zero platform admins.

If the admin account is ever lost, recovery is an operator action in the SQL
editor (insert a `user_roles` row for the `platform_super_admin` role), not a
re-opened bootstrap.

## قواعد مرحلة 06 — Phase 06 rules

- Invitations are never accepted automatically (wave324 items 7/8): no
  client calls the bulk `accept_invitations()` on sign-in, session
  restore, or password set, and the server revokes it outright
  (`INVITATION_CONSENT_REQUIRED`). Consent is explicit per organization
  through `list_my_invitations()` / `respond_to_invitation()` with
  `pending|expired|blocked|org_inactive` states and explicit errors;
  `invite_member` atomically renews an expired invitation (or revives
  an archived account-less one) in place, an `auth.users` trigger plus
  every invitation response keep `user_accounts.email` synced to the
  confirmed Auth e-mail, and removing or replacing a
  governance-permission grant is owner-only. This SQL is in the local,
  unpublished migration `20261225160000`; see
  [invitation-consent-and-delivery.md](invitation-consent-and-delivery.md).
  Creating an invitation still sends no e-mail and creates no Auth
  account today (the server-only Auth-invite delivery endpoint is the
  remaining operator step), and the UI says so.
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
  type/size/file signature before upload, and sweeps unreferenced logo
  objects older than one hour on each logo upload or removal and when an
  admin opens the branding page, re-reading `organizations.logo_path` at
  sweep time and surfacing any cleanup it could not complete (objects
  whose `created_at` is unprovable are reported, never deleted).
  `scripts/sweep-logo-orphans.ts` is the schedulable server-side sweep for
  idle organizations (dry-run by default, `--apply` to delete, operator
  environment credentials only, pinned-project HTTPS destination,
  `logo_path` re-read per organization before planning, removals
  confirmed from the Storage response); it is not scheduled live yet — wiring it
  to cron/a scheduled function is an operator step. Any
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
  metadata is sanitized on write by an allowlist (110000, V-02):
  only the audit producer's own keys (`changed`, `status_from`,
  `name`, `code`, `key`, `status`, `permission_key`, the id keys,
  `scope_type`, `branch_id`, `plan_id`, `effect`, `period_end`)
  survive, each in its strict operational shape with total-digit
  accounting across keys/arrays, so split or separator-hidden PII
  never enters the trail; activity metadata is capped at 2 KiB.
- **org-assets:** private bucket, 2 MiB, PNG/JPEG/WebP only; object
  names are pinned to `<organization uuid>/logo-<digits>.(png|jpg|webp)`
  with at most 10 logo objects per organization and no other permissive
  policy on `storage.objects`, writes need `organizations.update`, and
  `organizations.logo_path` must point at the organization's own logo.

## التقارير المتقدمة: خصوصية وتصدير — Advanced reports privacy & export

Migration `20261224140000` (g31-05; applied live on 2026-12-24 together
with `110000`/`120000`/`130000`, under Hazem's documented explicit
bypass of the actual-backup condition for those four migrations only)
closes two
report findings in SQL, because the RPC is the surface a direct API
caller reaches:

- **Small-cohort privacy threshold.** In `advanced_report` grades rows,
  `average_pct`, `lowest_pct` and `highest_pct` are `null` unless at
  least **5 distinct students** are scored in that section × subject
  cohort (`count(distinct student_id)`, A-D1: one student repeated
  across assessments must not reach the threshold alone; the
  displayed `scored` count stays a row count). At one distinct
  student the mean/min/max are one identifiable student's result,
  and the average leaks exactly as much as the extremes, so all three
  share the threshold. The value 5 is the Tech Lead decision recorded
  for g31-05 (adopted 2026-12-24): ordinary sections still report,
  while no single student's score is the mean, minimum or maximum.
  Counts (`scored`/`absent`/`excused`/`assessments`) stay visible at
  any size; the UI renders the nulls as «—» and CSV inherits the same
  rows, so no client change was needed for the threshold itself.
- **`reports.export` is enforced server-side.** Viewing stays on
  `advanced_report` (`reports.view` plus the source-module permission
  and feature gates). Exporting goes through the new
  `export_advanced_report` wrapper, which requires `reports.export`
  on the named branch — or organization-wide when no branch is named,
  because exporting every branch is an organization-wide act and a
  branch-scoped exporter must name their branch. An all-branches
  export also **fails closed when any branch carries an explicit
  `reports.export` deny** for the caller (A-D2: the organization-wide
  check alone ignores branch denies, so a denied branch would
  otherwise ride along in the all-branches CSV while naming it is
  refused; refusing the whole export instead of silently filtering
  rows keeps a partial export from masquerading as complete — the
  caller exports each allowed branch by name, which still works).
  The web client mirrors this (`hasPermAllWithoutDeny` in
  `src/lib/org.ts`, used by the reports CSV/print buttons). Only
  then does the wrapper delegate to `advanced_report` with all its
  gates unchanged.
  Permission is checked before branch existence, so the wrapper is not
  a branch-existence oracle. Execute is granted to `authenticated`
  only (revoked from `public`, `anon` and `service_role`): exporting
  is a signed-in user's act, never an anonymous or server-key
  shortcut. The web CSV button calls this export path and builds the
  file from its rows, never from the view rows already on screen.
- **Printing is export, by explicit decision.** The reports print
  button is bound to the same branch-aware `canExport` as CSV (a
  printed report is an exported copy), rather than remaining a
  view-only side door around `reports.export`. This is a client-side
  binding over data the caller already viewed; the server-side
  guarantee above covers the export RPC itself.

## ما يزال على المشغّل — Operator responsibilities

- Rotate any real secrets that were ever committed (historical `.env`) and
  run the coordinated Git-history cleanup after rotation; code cannot
  rotate credentials. Owner-approved, not yet executed.
- Re-verify live Supabase Auth settings after every config push (email
  confirmation on, public sign-up closed); the database gate proves the
  SQL on a throwaway database, not on production.
- A first actual backup with a proven, documented restore trial is a
  launch gate, not optional hardening (daily backups instead of PITR for
  first launch, by owner decision); backups are still empty and PITR is
  still off, so both remain required before real users or launch. The
  documented bypass covered applying migrations `110000`–`140000` only
  and does not close this gate; the full list is in
  [launch-checklist.md](launch-checklist.md).

## بوابة إعدادات Auth الحية — Live Auth settings gate

Verified live state (2026-12-24, read-only): all 20 canonical migrations
applied stage by stage — 20 unique names in 21 entries, the old duplicate
being `100000` only. The last four (`20261224110000`–`20261224140000`)
were applied live on 2026-12-24 under Hazem's documented explicit bypass
of the actual-backup condition for those four only (new project, zero
users and zero organizations). Result: 60 tables, RLS on 60/60; 99
policies; 184 functions; zero table grants to `anon`/`PUBLIC`; private
`org-assets` bucket,
public sign-up **closed** (`disable_signup=true`), anonymous users off,
email confirmation on, and still zero users, zero organizations, and no
platform admin claimed (deferred by the owner's decision). Executed live
2026-12-24 and verified by an independent read: `site_url` is
`https://madrasti-azure.vercel.app` (the project site, separate from the
phone apps) and the redirect allow-list holds
`https://madrasti-azure.vercel.app/set-password` and
`madrasti://set-password`, with public sign-up still closed. That read
proves the Auth settings only: it does not prove the deployed site's
commit matches `main`, and no live QA is claimed. Still open: the
planned `/login` and `/setup` redirect entries (see the SMTP plan
below), SMTP, and backups are still empty and PITR is off — the bypass
for migrations `110000`–`140000` does not close the backup gate, and a
first actual backup plus a documented restore trial remain required
before real users or launch. No launch
to users until the open items in [launch-checklist.md](launch-checklist.md)
close with evidence. The required settings are codified in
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

Operator checklist, in order, before launch to users (items already done
are marked; the rest remain open gates):

1. [x] `project_id` in `supabase/config.toml` points at the verified live
       project; confirm no linked CLI command targets another project.
2. [x] Public sign-up closed live and re-read verified: sign-up closed,
       anonymous off, confirmation on. Also executed live 2026-12-24 and
       verified by an independent read: `site_url` =
       `https://madrasti-azure.vercel.app` and redirect allow-list =
       `https://madrasti-azure.vercel.app/set-password` +
       `madrasti://set-password` (no localhost in either). The planned
       `/login` and `/setup` entries on the same origin are not executed
       yet; they stay tracked in the SMTP plan below and in
       [launch-checklist.md](launch-checklist.md), which remains open.
3. [ ] Create the first admin account through the privileged channel with
       a confirmed email, allowlist that exact email in
       `bootstrap_admin_email` through the privileged parameter channel only,
       claim once from `/setup`, and verify the allowlist was cleared and
       `setup_completed_at` stamped. A second claim must raise
       `ALREADY_CLAIMED`. Deferred by the owner's decision.
4. [ ] First actual daily backup present, and a documented restore trial
       proven on a throwaway project before real tenant data exists.
5. [ ] Rotate every secret that was ever committed (historical `.env`),
       then run the coordinated Git-history cleanup in an announced window.
6. The set-password / password-recovery screen ships at `/set-password`
   (invite and recovery links land there; without a session it requests a
   recovery link). Both clients use PKCE with `detectSessionInUrl` off:
   credential links are parsed strictly (scheme/host/path/type, V-01),
   scrubbed from the URL, and confirmed explicitly — showing both
   e-mails — before replacing an active session of a different or
   unknown account; admin invitations (fragment tokens, `type=invite`)
   keep working through the same path, and the Expo screen applies the
   same rules to `madrasti://set-password`. The set-password redirects
   are now allow-listed live (web + `madrasti://set-password`,
   2026-12-24), but it only works end-to-end once SMTP can send and a
   real invite/recovery flow is proven live — neither is claimed yet;
   until then the operator still sets initial passwords through the
   privileged channel. Captcha code likewise ships behind optional configuration
   (web `VITE_CAPTCHA_*`, Expo `EXPO_PUBLIC_CAPTCHA_URL`, both off by
   default): set the client configuration first, verify the widget, and
   only then enable Captcha in the Supabase dashboard.

### SMTP execution plan (SMTP still open; site_url + set-password redirects executed 2026-12-24)

The site origin is no longer undecided: `site_url` =
`https://madrasti-azure.vercel.app` and the two set-password redirects
below were executed live 2026-12-24 and verified by an independent read,
with public sign-up closed. The sender address and the SMTP provider are
still Hazem's call and SMTP is not executed live yet; neither is any
claim that the deployed site's commit matches `main`, nor any live QA.

1. **Sender DNS (operator, after the SMTP decision):** add the SMTP
   provider's SPF and DKIM records and a DMARC record (`p=none` first,
   tighten after a clean week); verify the sender identity in the
   provider before sending anything.
2. **Config values:** `SITE_URL=https://madrasti-azure.vercel.app` is
   already set live. Of the planned exactly-four
   `additional_redirect_urls` — three web redirects plus the mobile
   deep link, no more — the two set-password entries are executed live
   and the `/login` + `/setup` entries are not yet:
   `["https://madrasti-azure.vercel.app/login",
"https://madrasti-azure.vercel.app/setup",
"https://madrasti-azure.vercel.app/set-password", "madrasti://set-password"]`
   (no localhost, no wildcards). The mobile entry is the Expo
   set-password deep link; without it mobile recovery falls back to the
   web `site_url` instead of the app. `productionAuthUrlIssues()` in
   `src/lib/url-safety.ts` carries one documented narrow exception for
   this exact string only (`MOBILE_SET_PASSWORD_REDIRECT`): a trailing
   slash, query, fragment, extra path segment, or any other custom
   scheme is still rejected, and the exception must not be widened
   silently. Also set the `SMTP_*` environment values named in the
   commented `[auth.email.smtp]` template in `supabase/config.toml`.
   Secrets live only in the operator environment / Secure Vault, never
   in git or chat.
3. **Email templates:** the Arabic-first RTL invite/confirmation/recovery
   templates now exist as canonical files in `supabase/templates/`
   (`invite.html`, `confirmation.html`, `recovery.html`, «دفتر المدرسة»
   identity), wired in `supabase/config.toml` under
   `[auth.email.template.invite|confirmation|recovery]` with Arabic
   subjects, plus preventive `magic_link.html` / `email_change.html` /
   `reauthentication.html` wired the same way: no code path triggers
   those three today (no `signInWithOtp`, no email `updateUser`, no
   `reauthenticate()` nonce UI), and they exist so enabling any of those
   flows later can never fall back to Supabase's English defaults. The
   link templates use only Supabase template variables
   (`{{ .ConfirmationURL }}`, `{{ .SiteURL }}`) — no pinned domain,
   localhost, or wildcard — while `reauthentication.html` is code-only
   in Supabase's official format (`{{ .Token }}`, zero links, code kept
   out of the subject), and `src/test/auth-config.test.ts` guards all
   six. They are **not live yet**: at this gate, apply them to the
   hosted project (dashboard Email Templates) with the production
   sender name and prove the three launched flows with real sends; the
   three preventive templates must be applied and proven the same way
   before their flows are ever enabled. The seven security-notification
   templates (`password_changed`, `email_changed`, `phone_changed`,
   `mfa_factor_enrolled`, `mfa_factor_unenrolled`, `identity_linked`,
   `identity_unlinked`) also exist as Arabic RTL
   `*_notification.html` files wired under
   `[auth.email.notification.*]`, each declaring `enabled = false`
   explicitly: per Supabase's official format `enabled` is the separate
   project-level switch and a notification is sent only when it is
   turned on, so wiring subject/`content_path` cannot enable one
   implicitly. They are informational only (zero links, zero codes) and
   guarded by the same test. Enabling any of them is a separate
   documented decision — apply its Arabic template to the hosted
   project and prove it with a real send first — and before any config
   push, snapshot the hosted notification states and stop if one is
   unexpectedly on instead of letting the push silently turn it off.
   Raise
   `rate_limit_email_sent` from the live value of 2 to the provider's
   agreed quota in the same change, so invites are not throttled.
4. **Apply + verify (one sitting, with rollback):** apply the remaining
   values above (SMTP, templates, `/login` + `/setup` redirects), then
   re-read live Auth settings and assert: sign-up closed, anonymous off,
   confirmation on, site URL is `https://madrasti-azure.vercel.app`, the redirect
   allow-list is exactly the four entries in step 2 (three web HTTPS +
   `madrasti://set-password` — the mobile captcha return
   `madrasti://captcha` is a client-side auth-browser redirect Supabase
   never sees, so it is deliberately not a fifth entry), custom SMTP
   enabled, the Arabic templates are the hosted ones, and all seven
   security notifications are still disabled (unless a separate
   documented decision enabled one with its template proven). Send one invite + one confirmation +
   one recovery (web and mobile deep link) to an operator mailbox and
   complete every flow end to end. Rollback = re-push the previous config
   values; no schema or data is touched by this gate.
5. **Then** the bootstrap claim (checklist item 3 above), followed by
   full live QA across roles on web, mobile, API, and storage with zero
   test-data residue. All 20 canonical migrations are applied live and
   verified (20 unique names in 21 entries), including the four
   corrective migrations `20261224110000`, `20261224120000`,
   `20261224130000`, and `20261224140000`, applied on 2026-12-24 under
   the documented bypass for those four only; the first actual backup
   and restore trial remain open gates before real users or launch.

### Operator activation pack — Captcha, logo sweep, SMTP (prepared, not live)

Everything code-side for these three gates is in the tree and inert;
each remaining step needs only Hazem's account/key, in this order:

1. **Captcha (never server-first):** Hazem creates the provider
   account (hCaptcha or Turnstile) and its site key + secret. Set the
   client values only (`VITE_CAPTCHA_PROVIDER`, `VITE_CAPTCHA_SITE_KEY`,
   Expo `EXPO_PUBLIC_CAPTCHA_URL=https://madrasti-azure.vercel.app/captcha`),
   deploy, and prove the widget on web and mobile while the server is
   still off. Only then enable Captcha in the Supabase dashboard with
   the matching secret (the commented `[auth.captcha]` template in
   `supabase/config.toml` names `CAPTCHA_PROVIDER`/`CAPTCHA_SECRET` for
   the CLI path) and re-prove sign-in on both clients. Rollback:
   disable in the dashboard first, then clear the client values.
2. **Logo-orphan sweep:** `.github/workflows/logo-orphan-sweep.yml` is
   ready (weekly `--apply`, manual dry-run by default, pinned actions,
   `contents: read`). Hazem grants the `workflows` permission so it can
   be pushed with `ci.yml`, and adds the `SUPABASE_URL` and
   `SUPABASE_SERVICE_ROLE_KEY` repository secrets (values never in git
   or chat; the script refuses any destination but the pinned project).
   First run: manual dry-run, review the per-organization audit lines,
   then trust the schedule.
3. **SMTP:** the 13 Arabic templates and the commented
   `[auth.email.smtp]` template are ready. Hazem picks the provider and
   sender address, adds SPF/DKIM/DMARC, and supplies `SMTP_HOST`,
   `SMTP_USER`, `SMTP_PASS`, `SMTP_ADMIN_EMAIL` through the operator
   environment only; then follow the SMTP execution plan above
   (templates + `/login`/`/setup` redirects + rate limit + real sends).

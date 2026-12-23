# Secret rotation gate (operator action required before launch)

Status: **BLOCKING for any live deployment.** This document records names and
procedures only — never paste secret values into this repository, issues, or
chat.

## Why

A real `.env` file was tracked in this repository's history. Deleting it from
the current tree (done in the supply-chain hardening PR) does not remove it
from history: anyone with a clone can still read every value it contained.
Those values must therefore be treated as compromised, whether or not they
were ever used in production.

## Operator checklist (Hazem / operator only — agents must not do this)

1. In the Supabase dashboard for the live project (`lprrpexfdfpfegyqnjny`,
   the ref now recorded in `supabase/config.toml`):
   - Rotate/reset the database password.
   - Rotate the publishable/anon key and the secret/service-role key
     (or disable legacy JWT keys once the new keys are in use).
   - Review Auth settings, redirect URLs, and any webhook/edge-function
     secrets; rotate anything that ever appeared in the tracked `.env`.
2. Generate a fresh `LOVABLE_CRON_SECRET` per environment (keep the old value
   only in `LOVABLE_CRON_SECRET_PREVIOUS` during the rotation window, then
   remove it).
3. Rotate any other credential that shared the tracked `.env` or the Lovable
   workspace (third-party API keys, SMTP, storage keys).
4. Put the new values only in the deployment platform's secret manager and in
   a local, untracked `.env.local`. Never set `SUPABASE_SERVICE_ROLE_KEY` in
   the web/Expo application environment: no application code reads it, and it
   bypasses Row Level Security.
5. Decide with the Tech Lead whether to purge the file from git history
   (e.g. `git filter-repo`) and force-push, knowing every clone and open PR
   branch must then be re-based. Rotation is required either way; history
   purge alone is not sufficient.
6. Verify after rotation: the old publishable key is rejected, the app boots
   with only the variables documented in `.env.example`, and
   `supabase/config.toml` still points at the live project ref.

## What the code now enforces

- `.env*` (except `.env.example`), credential files, and Expo/EAS local state
  are git-ignored at the root and inside `expo/`.
- The dead service-role client was removed; `SUPABASE_SERVICE_ROLE_KEY` is
  documented as forbidden in `.env.example`.
- A least-privilege CI workflow (`permissions: contents: read`, SHA-pinned
  actions, frozen lockfiles, `bun audit` for web and Expo) is prepared in
  `docs/github-actions-ci.yml`; it activates once an operator moves it to
  `.github/workflows/ci.yml` (the agent GitHub App cannot write workflows).
- `bunfig.toml` keeps the 24-hour `minimumReleaseAge` supply-chain guard with
  no per-package bypass list.

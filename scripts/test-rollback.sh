#!/usr/bin/env bash
# Local rollback rehearsal entry point (salvaged name from PR #39).
# The rehearsal itself lives in scripts/ci-rollback.sh so the local and
# CI runs can never drift: apply all migrations to a throwaway Postgres,
# run every pinned suite, exercise the rollback guards, roll back in
# strict reverse order, verify the phase-01 baseline, re-apply, and run
# every suite again. The shared destination guard in ci-rollback.sh
# refuses Supabase and non-local hosts before anything runs.
#
# Required: DATABASE_URL (throwaway database), psql on PATH.
# Success marker: ROLLBACK_REHEARSAL_PASSED (from ci-rollback.sh).
set -u
: "${DATABASE_URL:?DATABASE_URL is required (throwaway database only)}"
exec bash "$(dirname "$0")/ci-rollback.sh"

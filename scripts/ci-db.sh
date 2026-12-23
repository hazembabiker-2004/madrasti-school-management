#!/usr/bin/env bash
# Applies the full database stack to a throwaway Postgres (CI service or a
# local container) and runs the tenant-isolation suite. The suite rolls back
# by raising TESTS_PASSED, so success is that marker, not a zero exit code.
# Order mirrors `supabase db push` on a fresh project: CI bootstrap stand-ins
# first (including the platform's permissive default privileges and
# rls_auto_enable/ensure_rls, so the guard is actually exercised), then every
# migration in filename order — which starts with the phase-01 guard
# (20261223233659 default privileges), then the baseline (20261223233700
# core, 20261223233701 grants) inside supabase/migrations/, before phase 06.
# The frozen docs/sql copies are an archive and are never applied directly.
set -u
: "${DATABASE_URL:?DATABASE_URL is required}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -f supabase/tests/ci_bootstrap.sql || exit 1
for migration in supabase/migrations/*.sql; do
  echo "applying $migration"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$migration" || exit 1
done
output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/tenant_isolation.sql 2>&1)"
echo "$output"
echo "$output" | grep -q "TESTS_PASSED" || exit 1

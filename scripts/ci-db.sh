#!/usr/bin/env bash
# Applies the full database stack to a throwaway Postgres (CI service or a
# local container) and runs the tenant-isolation + pre-live hardening suites.
# Each suite rolls back by raising TESTS_PASSED <n>, so success is the exact
# pinned marker, not a zero exit code: a silently dropped assertion fails CI.
#
# Order mirrors `supabase db push` on a fresh (empty) project: CI bootstrap
# stand-ins first, then every migration in filename order. Until the phase-01
# baseline lands inside supabase/migrations/ (20261223233700/233701), the
# frozen docs/sql copies are applied first; once the baseline files exist
# they are picked up by the migration loop and docs/sql is never applied.
set -u
: "${DATABASE_URL:?DATABASE_URL is required}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -f supabase/tests/ci_bootstrap.sql || exit 1
if [ ! -f supabase/migrations/20261223233700_phase01_core.sql ]; then
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
    -f docs/sql/phase01_core.sql \
    -f docs/sql/phase01_grants.sql || exit 1
fi
for migration in supabase/migrations/*.sql; do
  echo "applying $migration"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$migration" || exit 1
done
run_suite() {
  local file="$1" expected="$2"
  local output
  output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$file" 2>&1)"
  echo "$output"
  echo "$output" | grep -q "TESTS_PASSED $expected " || {
    echo "FAIL: $file did not report TESTS_PASSED $expected"
    exit 1
  }
}
run_suite supabase/tests/tenant_isolation.sql 167
run_suite supabase/tests/pre_live_hardening.sql 40
run_suite supabase/tests/phase67_fixes.sql 47
echo "CI DB suites passed: tenant_isolation 167, pre_live_hardening 40, phase67_fixes 47."

#!/usr/bin/env bash
# Applies the full database stack to a throwaway Postgres (CI service or a
# local container) and runs the tenant-isolation and plan-feature-gate suites. The suites roll back
# by raising TESTS_PASSED, so success is that marker, not a zero exit code.
set -u
: "${DATABASE_URL:?DATABASE_URL is required}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -f supabase/tests/ci_bootstrap.sql \
  -f docs/sql/phase01_core.sql \
  -f docs/sql/phase01_grants.sql || exit 1
for migration in supabase/migrations/*.sql; do
  echo "applying $migration"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$migration" || exit 1
done
output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/tenant_isolation.sql 2>&1)"
echo "$output"
echo "$output" | grep -q "TESTS_PASSED" || exit 1
output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/plan_feature_gate.sql 2>&1)"
echo "$output"
echo "$output" | grep -q "TESTS_PASSED" || exit 1

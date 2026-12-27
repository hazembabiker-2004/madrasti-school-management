#!/usr/bin/env bash
# Automated rollback rehearsal (بقايا #26/#39, adapted to the unified
# stack through 20261226200000): applies ci_bootstrap + every migration
# to a throwaway local Postgres, runs every pinned SQL suite, exercises
# the rollback guards (missing confirm flag, out-of-order, missing
# security-regression flag), rolls back in strict reverse order
# (26 -> 25 -> 24 -> 23 -> 22 -> 21 -> 20 -> 19 -> 18 -> 17 -> 16 -> 15 -> 14 -> 13 -> 12 -> 11 -> 10c -> 10b -> 10 -> 09 ->
# 08 -> 07 -> 06) to the phase-01 baseline, re-applies 06..200000, and runs the
# suites again. The public-schema fingerprint after re-apply must equal
# the fingerprint before rollback, so a rollback that silently leaves
# (or a re-apply that silently loses) a table/function/policy/trigger
# fails here instead of on a clone during an incident.
#
# Never point this at a real Supabase project: ci_bootstrap.sql creates
# stand-in auth/storage schemas and the rehearsal deletes phase tables.
# The shared destination guard (scripts/db-guard.sh) refuses Supabase
# hosts, every libpq alternate-destination parameter, and — unlike
# ci-db.sh — every non-local host with no override at all.
#
# Required: DATABASE_URL (throwaway local Postgres), psql on PATH.
# Missing either fails closed; there is no skip that reports success.
# Success marker: ROLLBACK_REHEARSAL_PASSED. Any ERROR or WARNING in a
# step that must succeed, a missing/duplicated ROLLBACK_*_OK marker, or
# a suite count drift fails the gate.
set -u
: "${DATABASE_URL:?DATABASE_URL is required (throwaway local Postgres only)}"

DB_GUARD_PREFIX="ci-rollback"
DB_GUARD_ALLOW_NONLOCAL=0
. "$(dirname "$0")/db-guard.sh"
# WARNING/NOTICE classifier: zero warnings, and the single classified
# NOTICE of the published 150000 migration (see that file).
. "$(dirname "$0")/db-notice-classifier.sh"

command -v psql >/dev/null 2>&1 || {
  echo "ci-rollback: psql not found on PATH; install the Postgres client or run inside the CI db job — refusing to report a rehearsal that never ran" >&2
  exit 1
}
cd "$(dirname "$0")/.." || exit 1

failures=0
last_out=""

# run_step <label> <psql-args...>: must exit 0 with no WARNING and no
# NOTICE except the single classified 150000 line when the label is
# "apply <that migration>".
run_step() {
  local label="$1"
  shift
  local out rc
  out="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@" 2>&1)"
  rc=$?
  echo "$out"
  last_out="$out"
  if [ "$rc" -ne 0 ]; then
    echo "ci-rollback: FAIL $label (exit $rc)" >&2
    failures=$((failures + 1))
  fi
  local applied_file=""
  case "$label" in
  "apply "*) applied_file="${label#apply }" ;;
  esac
  if ! check_no_warning_notice "$applied_file" "$out"; then
    echo "ci-rollback: FAIL $label emitted an unclassified WARNING/NOTICE" >&2
    failures=$((failures + 1))
  fi
}

# expect_refusal <label> <marker> <psql-args...>: must fail with marker.
expect_refusal() {
  local label="$1" marker="$2"
  shift 2
  local out rc
  out="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@" 2>&1)"
  rc=$?
  echo "$out"
  if ! check_no_warning_notice "" "$out"; then
    echo "ci-rollback: FAIL $label refusal emitted an unclassified WARNING/NOTICE" >&2
    failures=$((failures + 1))
  fi
  if [ "$rc" -eq 0 ]; then
    echo "ci-rollback: FAIL $label succeeded, expected refusal $marker" >&2
    failures=$((failures + 1))
    return
  fi
  case "$out" in
  *"$marker"*) echo "ci-rollback: OK $label refused with $marker" ;;
  *)
    echo "ci-rollback: FAIL $label refused without $marker (exit $rc)" >&2
    failures=$((failures + 1))
    ;;
  esac
}

scalar() {
  # Capture stderr too: a WARNING/NOTICE from a fingerprint/assertion
  # query must fail the gate, not vanish into /dev/null. On any
  # unclassified output (or psql failure) print it and return empty,
  # which every caller compares against a pinned value, so the gate
  # fails closed instead of comparing a silently truncated result.
  local out rc
  out="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q -t -A -c "$1" 2>&1)"
  rc=$?
  if [ "$rc" -ne 0 ] || ! check_no_warning_notice "" "$out"; then
    echo "ci-rollback: FAIL scalar query emitted an unclassified WARNING/NOTICE or error: $out" >&2
    return 0
  fi
  printf '%s' "$out" | tr -d '[:space:]'
}

assert_eq() { # assert_eq <label> <actual> <expected>
  if [ "$2" != "$3" ]; then
    echo "ci-rollback: FAIL $1 = '$2' (expected '$3')" >&2
    failures=$((failures + 1))
  else
    echo "ci-rollback: OK $1 = $3"
  fi
}

# Public-schema shape: tables/functions/policies/triggers. Compared
# before rollback vs after re-apply, never against a hardcoded count,
# so adding a migration does not require editing this script.
fingerprint() {
  scalar "select
    (select count(*) from pg_tables where schemaname = 'public') || '/' ||
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public') || '/' ||
    (select count(*) from pg_policies where schemaname = 'public') || '/' ||
    (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and not t.tgisinternal)"
}

apply_migration() { # apply_migration <file>
  local file="$1" version
  version="$(basename "$file" | cut -d_ -f1)"
  echo "applying $file"
  run_step "apply $file" -f "$file"
  # Mirror the Supabase migration history so the rollback scripts'
  # out-of-order guard has a real ledger to check, exactly as on a
  # clone of the live project.
  run_step "record $version" -c \
    "insert into supabase_migrations.schema_migrations (version) values ('$version') on conflict do nothing"
}

run_suites() { # run_suites <label>
  local label="$1" suite name expected out rc markers count
  for suite in supabase/tests/*.sql; do
    name="$(basename "$suite" .sql)"
    [ "$name" = "ci_bootstrap" ] && continue
    expected="$(awk -v n="$name" '$1 == n { print $2 }' supabase/tests/expected-counts.txt)"
    if [ -z "$expected" ]; then
      echo "ci-rollback: FAIL no pinned count for suite '$name' ($label)" >&2
      failures=$((failures + 1))
      continue
    fi
    echo "running suite $suite ($label, pinned TESTS_PASSED $expected)"
    out="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$suite" 2>&1)"
    rc=$?
    echo "$out"
    if ! check_no_warning_notice "" "$out"; then
      echo "ci-rollback: FAIL suite '$name' ($label) emitted an unclassified WARNING/NOTICE" >&2
      failures=$((failures + 1))
    fi
    markers="$(echo "$out" | grep -oE 'TESTS_PASSED [0-9]+' | wc -l | tr -d ' ')"
    count="$(echo "$out" | grep -oE 'TESTS_PASSED [0-9]+' | tail -n 1 | awk '{ print $2 }')"
    if [ "$rc" -ne 0 ] && [ "$markers" != "1" ]; then
      echo "ci-rollback: FAIL suite '$name' ($label) exit $rc without its marker" >&2
      failures=$((failures + 1))
    elif [ "$markers" != "1" ] || [ "$count" != "$expected" ]; then
      echo "ci-rollback: FAIL suite '$name' ($label) reported $markers marker(s) count ${count:-<none>}, pinned $expected" >&2
      failures=$((failures + 1))
    fi
  done
}

# rollback_step <file> <version> <confirm> <security-phrase-or-empty> <marker>
rollback_step() {
  local file="supabase/rollback/$1" version="$2" confirm="$3" security="$4" marker="$5"
  echo "rolling back $file"
  if [ -n "$security" ]; then
    run_step "rollback $1" \
      -c "set madrasti.rollback_confirm = '$confirm'" \
      -c "set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA'" \
      -c "set madrasti.rollback_allow_security_regression = '$security'" \
      -f "$file"
  else
    run_step "rollback $1" \
      -c "set madrasti.rollback_confirm = '$confirm'" \
      -c "set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA'" \
      -f "$file"
  fi
  local markers
  markers="$(echo "$last_out" | grep -o "$marker" | wc -l | tr -d ' ')"
  if [ "$markers" != "1" ]; then
    echo "ci-rollback: FAIL rollback $1 reported $markers $marker marker(s), exactly one required" >&2
    failures=$((failures + 1))
  fi
  # Simulate `supabase migration repair --status reverted <version>`.
  run_step "mark $version reverted" -c \
    "delete from supabase_migrations.schema_migrations where version = '$version'"
}

# The rehearsal is defined from an empty database, and CI runs it right
# after quality:db on the same throwaway Postgres. Re-applying the
# stack over that migrated database is not idempotent: phase-01 grants
# re-apply, later hardening migrations then fail "already exists"
# before re-revoking, and the suites fail on the half-reverted grants
# (measured wave307-E: ROLLBACK_REHEARSAL_FAILED failures=12). Reset
# the throwaway schemas first — the destination guard above already
# refuses every non-local host with no override, so this can only ever
# drop schemas in a local throwaway database. `grant usage ... to
# public` mirrors a fresh database's public-schema default.
echo "== reset throwaway schemas (rehearsal starts from empty)"
# client_min_messages=warning for this step only: dropping a populated
# throwaway schema emits informational cascade NOTICEs (and a skipping
# NOTICE for a schema quality:db never created); the destination guard
# already proved this is a local throwaway, and every later step runs
# under the strict classifier above.
run_step "reset throwaway schemas" -c \
  "set client_min_messages = warning;
   drop schema if exists public cascade;
   drop schema if exists auth cascade;
   drop schema if exists storage cascade;
   drop schema if exists supabase_migrations cascade;
   create schema public;
   grant usage on schema public to public"

echo "== bootstrap (throwaway only)"
run_step "bootstrap" -f supabase/tests/ci_bootstrap.sql
run_step "migration history table" -c \
  "create schema if not exists supabase_migrations;
   create table if not exists supabase_migrations.schema_migrations (version text primary key)"

echo "== apply baseline -> 200000"
for migration in supabase/migrations/*.sql; do
  apply_migration "$migration"
done
fingerprint_before="$(fingerprint)"
echo "ci-rollback: fingerprint before rollback = $fingerprint_before"
assert_eq "anon table grants after apply" \
  "$(scalar "select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'")" "0"
run_suites "after apply"

echo "== rollback guards refuse"
expect_refusal "26 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/26_family_portal_200000_rollback.sql
expect_refusal "25 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'pentest5_190000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_PENTEST5_SQL_FINDINGS'" \
  -f supabase/rollback/25_pentest5_190000_rollback.sql
expect_refusal "25 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/25_pentest5_190000_rollback.sql
expect_refusal "25 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'pentest5_190000'" \
  -f supabase/rollback/25_pentest5_190000_rollback.sql
expect_refusal "24 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'pentest4_180000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_PENTEST4_SQL_FINDINGS'" \
  -f supabase/rollback/24_pentest4_180000_rollback.sql
expect_refusal "24 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/24_pentest4_180000_rollback.sql
expect_refusal "24 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'pentest4_180000'" \
  -f supabase/rollback/24_pentest4_180000_rollback.sql
expect_refusal "23 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'pentest3_170000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_PENTEST3_SQL_FINDINGS'" \
  -f supabase/rollback/23_pentest3_170000_rollback.sql
expect_refusal "23 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/23_pentest3_170000_rollback.sql
expect_refusal "23 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'pentest3_170000'" \
  -f supabase/rollback/23_pentest3_170000_rollback.sql
expect_refusal "22 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'wave324160000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_WAVE324_RBAC_FINDINGS'" \
  -f supabase/rollback/22_wave324160000_rollback.sql
expect_refusal "22 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/22_wave324160000_rollback.sql
expect_refusal "22 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'wave324160000'" \
  -f supabase/rollback/22_wave324160000_rollback.sql
expect_refusal "21 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'advisors150000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_ADVISORS_FK_INDEX_FINDINGS'" \
  -f supabase/rollback/21_advisors150000_rollback.sql
expect_refusal "21 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/21_advisors150000_rollback.sql
expect_refusal "21 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'advisors150000'" \
  -f supabase/rollback/21_advisors150000_rollback.sql
expect_refusal "20 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'reports140000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_REPORTS_PRIVACY_EXPORT_FINDINGS'" \
  -f supabase/rollback/20_reports_privacy_export140000_rollback.sql
expect_refusal "20 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/20_reports_privacy_export140000_rollback.sql
expect_refusal "20 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'reports140000'" \
  -f supabase/rollback/20_reports_privacy_export140000_rollback.sql
expect_refusal "19 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'digitscripts130000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_DIGIT_SCRIPT_GAP'" \
  -f supabase/rollback/19_digit_scripts130000_rollback.sql
expect_refusal "19 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/19_digit_scripts130000_rollback.sql
expect_refusal "19 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'digitscripts130000'" \
  -f supabase/rollback/19_digit_scripts130000_rollback.sql
expect_refusal "18 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'be120000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_TEAM150_BE_SQL_B_FINDINGS'" \
  -f supabase/rollback/18_be_sql_b120000_rollback.sql
expect_refusal "18 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/18_be_sql_b120000_rollback.sql
expect_refusal "18 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'be120000'" \
  -f supabase/rollback/18_be_sql_b120000_rollback.sql
expect_refusal "17 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/17_team150_sql_a_rollback.sql
expect_refusal "17 without security-regression flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'team150sqla110000'" \
  -f supabase/rollback/17_team150_sql_a_rollback.sql
expect_refusal "17 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'team150sqla110000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_TEAM150_SQL_A_FINDINGS'" \
  -f supabase/rollback/17_team150_sql_a_rollback.sql
expect_refusal "16 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'f345100000'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_F345_FINDINGS'" \
  -f supabase/rollback/16_f345_rollback.sql
expect_refusal "12 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'phase12'" \
  -f supabase/rollback/12_phase12_rollback.sql

echo "== reverse rollback 26 -> 06"
rollback_step 26_family_portal_200000_rollback.sql 20261226200000 family_portal_200000 \
  "" ROLLBACK_FAMILY_PORTAL_200000_OK
rollback_step 25_pentest5_190000_rollback.sql 20261226190000 pentest5_190000 \
  I_UNDERSTAND_THIS_REOPENS_PENTEST5_SQL_FINDINGS ROLLBACK_PENTEST5_190000_OK
rollback_step 24_pentest4_180000_rollback.sql 20261226180000 pentest4_180000 \
  I_UNDERSTAND_THIS_REOPENS_PENTEST4_SQL_FINDINGS ROLLBACK_PENTEST4_180000_OK
rollback_step 23_pentest3_170000_rollback.sql 20261225170000 pentest3_170000 \
  I_UNDERSTAND_THIS_REOPENS_PENTEST3_SQL_FINDINGS ROLLBACK_PENTEST3_170000_OK
rollback_step 22_wave324160000_rollback.sql 20261225160000 wave324160000 \
  I_UNDERSTAND_THIS_REOPENS_WAVE324_RBAC_FINDINGS ROLLBACK_WAVE324160000_OK
rollback_step 21_advisors150000_rollback.sql 20261224150000 advisors150000 \
  I_UNDERSTAND_THIS_REOPENS_ADVISORS_FK_INDEX_FINDINGS ROLLBACK_ADVISORS150000_OK
rollback_step 20_reports_privacy_export140000_rollback.sql 20261224140000 reports140000 \
  I_UNDERSTAND_THIS_REOPENS_REPORTS_PRIVACY_EXPORT_FINDINGS ROLLBACK_REPORTS140000_OK
rollback_step 19_digit_scripts130000_rollback.sql 20261224130000 digitscripts130000 \
  I_UNDERSTAND_THIS_REOPENS_DIGIT_SCRIPT_GAP ROLLBACK_DIGITSCRIPTS130000_OK
rollback_step 18_be_sql_b120000_rollback.sql 20261224120000 be120000 \
  I_UNDERSTAND_THIS_REOPENS_TEAM150_BE_SQL_B_FINDINGS ROLLBACK_BE120000_OK
rollback_step 17_team150_sql_a_rollback.sql 20261224110000 team150sqla110000 \
  I_UNDERSTAND_THIS_REOPENS_TEAM150_SQL_A_FINDINGS ROLLBACK_TEAM150SQLA110000_OK
rollback_step 16_f345_rollback.sql 20261224100000 f345100000 \
  I_UNDERSTAND_THIS_REOPENS_F345_FINDINGS ROLLBACK_F345100000_OK
rollback_step 15_p0p1_rollback.sql 20261224090000 p0p1090000 \
  I_UNDERSTAND_THIS_REOPENS_P0P1_FINDINGS ROLLBACK_P0P1090000_OK
rollback_step 14_server_p1_rollback.sql 20261224080000 serverp1080000 \
  I_UNDERSTAND_THIS_REOPENS_SERVER_P1_FINDINGS ROLLBACK_SERVERP1080000_OK
rollback_step 13_corrective070000_rollback.sql 20261224070000 corrective070000 \
  I_UNDERSTAND_THIS_REOPENS_GATE_AND_PHASE67_FINDINGS ROLLBACK_CORRECTIVE070000_OK
rollback_step 12_phase12_rollback.sql 20261224060000 phase12 \
  "" ROLLBACK_PHASE12_OK
rollback_step 11_phase11_rollback.sql 20261224050000 phase11 \
  "" ROLLBACK_PHASE11_OK
rollback_step 10c_storage043100_rollback.sql 20261224043100 storage043100 \
  I_UNDERSTAND_THIS_REOPENS_STORAGE_FINDINGS ROLLBACK_STORAGE043100_OK
rollback_step 10b_hardening043000_rollback.sql 20261224043000 hardening043000 \
  I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS ROLLBACK_HARDENING043000_OK
rollback_step 10_phase10_rollback.sql 20261224040000 phase10 \
  "" ROLLBACK_PHASE10_OK
rollback_step 09_phase09_rollback.sql 20261224030000 phase09 \
  "" ROLLBACK_PHASE09_OK
rollback_step 08_phase08_rollback.sql 20261224020000 phase08 \
  "" ROLLBACK_PHASE08_OK
rollback_step 07_phase07_rollback.sql 20261224010000 phase07 \
  "" ROLLBACK_PHASE07_OK
rollback_step 06_phase06_rollback.sql 20261223233800 phase06 \
  I_UNDERSTAND_THIS_REOPENS_PHASE06_VULNERABILITIES ROLLBACK_PHASE06_OK

echo "== phase-01 baseline state after full rollback"
assert_eq "notifications table absent at baseline" \
  "$(scalar "select to_regclass('public.notifications') is null")" "t"
assert_eq "academics_feature_enabled absent at baseline" \
  "$(scalar "select to_regprocedure('public.academics_feature_enabled(uuid)') is null")" "t"
assert_eq "org-assets bucket absent at baseline" \
  "$(scalar "select count(*) from storage.buckets where id = 'org-assets'")" "0"
assert_eq "migration ledger back to baseline trio" \
  "$(scalar "select count(*) from supabase_migrations.schema_migrations")" "3"

echo "== re-apply 06 -> 200000"
for migration in supabase/migrations/*.sql; do
  case "$migration" in
  *_phase01_*)
    echo "skipping baseline $migration (already applied)"
    ;;
  *)
    apply_migration "$migration"
    ;;
  esac
done
fingerprint_after="$(fingerprint)"
echo "ci-rollback: fingerprint after re-apply = $fingerprint_after"
assert_eq "fingerprint after re-apply equals before rollback" \
  "$fingerprint_after" "$fingerprint_before"
assert_eq "anon table grants after re-apply" \
  "$(scalar "select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'")" "0"
run_suites "after re-apply"

if [ "$failures" -ne 0 ]; then
  echo "ROLLBACK_REHEARSAL_FAILED failures=$failures" >&2
  exit 1
fi
echo "ROLLBACK_REHEARSAL_PASSED"

#!/usr/bin/env bash
# Deterministic two-session concurrency harness (SUPA-G5-03).
#
# Drives two real psql sessions against the throwaway ci-db Postgres
# through named pipes, interleaving them step by step so the overlap
# is forced, not hoped for:
#   1. F3 announcement cap: 29 seeded + A sends the 30th inside an
#      open transaction; B's send must block on the advisory lock and
#      then fail NOTIFICATION_RATE_LIMITED once A commits.
#   2. Attendance double-open: A opens today's daily session inside an
#      open transaction; B's identical open must block and then return
#      A's session id (idempotent), never a second session.
#   3. Financial idempotency: A records a payment with a fixed
#      idempotency key inside an open transaction; B's identical retry
#      must block and then return A's payment id, never a second row.
# B is proven blocked via pg_stat_activity (wait_event_type = 'Lock'
# on the tagged query) before A is allowed to commit; if B completes
# without blocking, or any pinned final count in assert.sql drifts,
# the harness fails closed.
set -u
: "${DATABASE_URL:?DATABASE_URL is required (throwaway Postgres only)}"

# Same destination guard as ci-db: this harness writes fixture data,
# so it must never point at Supabase or a non-throwaway host.
DB_GUARD_PREFIX="concurrency-harness"
DB_GUARD_ALLOW_NONLOCAL=1
. "$(dirname "$0")/db-guard.sh"
# WARNING/NOTICE classifier: the harness is part of quality:db, so its
# setup/assert/session output is held to the same zero rule.
. "$(dirname "$0")/db-notice-classifier.sh"

command -v psql >/dev/null 2>&1 || {
  echo "concurrency-harness: psql not found on PATH" >&2
  exit 1
}
cd "$(dirname "$0")/.." || exit 1

OWNER_ID="22222222-2222-4222-8222-222222222222"
OWNER_EMAIL="concurrency-owner@test.madrasti"
FIXTURE="(select value from madrasti_concurrency.fixture where key = '%s')"
ORG_SQL="$(printf "$FIXTURE" org)"
SECTION_SQL="$(printf "$FIXTURE" section)"
INVOICE_SQL="$(printf "$FIXTURE" invoice)"
IDEM_SQL="$(printf "$FIXTURE" idempotency_key)"

tmp="$(mktemp -d)"
pid_a=""
pid_b=""
cleanup() {
  [ -n "$pid_a" ] && kill "$pid_a" 2>/dev/null
  [ -n "$pid_b" ] && kill "$pid_b" 2>/dev/null
  exec 3>&- 4>&- 2>/dev/null
  rm -rf "$tmp"
}
trap cleanup EXIT

fail() {
  echo "concurrency-harness: $1" >&2
  echo "--- session A output ---" >&2
  cat "$tmp/a.out" >&2 2>/dev/null
  echo "--- session B output ---" >&2
  cat "$tmp/b.out" >&2 2>/dev/null
  exit 1
}

# wait_for <file> <pattern> <seconds> <label>
wait_for() {
  local file="$1" pattern="$2" seconds="$3" label="$4" waited=0
  while [ "$waited" -lt $((seconds * 10)) ]; do
    if grep -q "$pattern" "$file" 2>/dev/null; then return 0; fi
    sleep 0.1
    waited=$((waited + 1))
  done
  fail "timed out waiting for $label ($pattern)"
}

# Session B must be parked on a lock held by session A's open
# transaction before A commits; otherwise the race never overlapped.
wait_blocked() {
  local tag="$1" waited=0 blocked
  while [ "$waited" -lt 150 ]; do
    blocked="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q -A -t -c \
      "select count(*) from pg_stat_activity where wait_event_type = 'Lock' and query like '%$tag%'" \
      2>/dev/null)"
    if [ "${blocked:-0}" -ge 1 ] 2>/dev/null; then return 0; fi
    sleep 0.1
    waited=$((waited + 1))
  done
  fail "session B never blocked on $tag; the two sessions did not overlap"
}

send_a() { printf '%s\n' "$1" >&3; }
send_b() { printf '%s\n' "$1" >&4; }

# One raced path: A begins and performs the operation, B performs the
# identical operation and must block, A commits, B resolves.
#   $1 tag, $2 A statement, $3 B statement, $4 B resolution
#      (commit|rollback), $5 marker prefix, $6 pattern proving B
#      resolved (an erroring B aborts its transaction, so its marker
#      select never prints; wait on the error text instead)
race() {
  local tag="$1" stmt_a="$2" stmt_b="$3" resolve_b="$4" marker="$5"
  local b_done="${6:-${marker}_B_DONE}"
  local begin_sql="begin;
select set_config('request.jwt.claims', json_build_object('sub', '$OWNER_ID', 'email', '$OWNER_EMAIL')::text, true);
set local role authenticated;"
  send_a "$begin_sql
$stmt_a
select '${marker}_A_DONE';"
  wait_for "$tmp/a.out" "${marker}_A_DONE" 30 "$tag session A"
  send_b "$begin_sql
$stmt_b
select '${marker}_B_DONE';"
  wait_blocked "$tag"
  send_a "commit;
select '${marker}_A_COMMITTED';"
  wait_for "$tmp/a.out" "${marker}_A_COMMITTED" 30 "$tag session A commit"
  wait_for "$tmp/b.out" "$b_done" 30 "$tag session B resolution"
  send_b "$resolve_b;
select '${marker}_B_RESOLVED';"
  wait_for "$tmp/b.out" "${marker}_B_RESOLVED" 30 "$tag session B $resolve_b"
  echo "concurrency-harness: $tag overlapped and resolved"
}

echo "concurrency-harness: applying fixture"
setup_output="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q -A -t \
  -f scripts/concurrency/setup.sql 2>&1)" || {
  echo "$setup_output" >&2
  fail "fixture setup failed"
}
echo "$setup_output"
if ! check_no_warning_notice "" "$setup_output"; then
  fail "fixture setup emitted an unclassified WARNING/NOTICE"
fi
case "$setup_output" in
*CONCURRENCY_SETUP_OK*) ;;
*) fail "fixture setup did not report CONCURRENCY_SETUP_OK" ;;
esac

mkfifo "$tmp/a.in" "$tmp/b.in"
psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=0 -q -A -t <"$tmp/a.in" >"$tmp/a.out" 2>&1 &
pid_a=$!
psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=0 -q -A -t <"$tmp/b.in" >"$tmp/b.out" 2>&1 &
pid_b=$!
exec 3>"$tmp/a.in"
exec 4>"$tmp/b.in"

# 1. F3 announcement cap (advisory lock per org+sender).
race "concurrency-b-announcement" \
  "select 'A_ANNOUNCEMENT=' || public.send_notification($ORG_SQL, 'organization', null, null, null, 'إعلان الجلسة أ', 'Session A announcement', null, null, 'info', '/org');" \
  "select /*concurrency-b-announcement*/ 'B_ANNOUNCEMENT=' || public.send_notification($ORG_SQL, 'organization', null, null, null, 'إعلان الجلسة ب', 'Session B announcement', null, null, 'info', '/org');" \
  "rollback" "MARKER_ANNOUNCE" "NOTIFICATION_RATE_LIMITED"
grep -q "A_ANNOUNCEMENT=" "$tmp/a.out" || fail "session A announcement did not land"
grep -q "NOTIFICATION_RATE_LIMITED" "$tmp/b.out" ||
  fail "session B announcement was not refused by the cap"

# 2. Attendance double-open (unique index + row lock, idempotent).
race "concurrency-b-attendance" \
  "select 'A_SESSION=' || public.open_attendance_session($ORG_SQL, $SECTION_SQL, current_date, 'daily', null, null, null);" \
  "select /*concurrency-b-attendance*/ 'B_SESSION=' || public.open_attendance_session($ORG_SQL, $SECTION_SQL, current_date, 'daily', null, null, null);" \
  "commit" "MARKER_ATTEND"
a_session="$(grep -o 'A_SESSION=[0-9a-f-]*' "$tmp/a.out" | tail -n 1 | cut -d= -f2)"
b_session="$(grep -o 'B_SESSION=[0-9a-f-]*' "$tmp/b.out" | tail -n 1 | cut -d= -f2)"
[ -n "$a_session" ] && [ "$a_session" = "$b_session" ] ||
  fail "attendance double-open returned different sessions: A=$a_session B=$b_session"

# 3. Financial idempotency (advisory lock per org+key, same receipt).
race "concurrency-b-payment" \
  "select 'A_PAYMENT=' || public.record_student_payment($INVOICE_SQL, 100, 'cash', null, current_date, $IDEM_SQL);" \
  "select /*concurrency-b-payment*/ 'B_PAYMENT=' || public.record_student_payment($INVOICE_SQL, 100, 'cash', null, current_date, $IDEM_SQL);" \
  "commit" "MARKER_PAY"
a_payment="$(grep -o 'A_PAYMENT=[0-9a-f-]*' "$tmp/a.out" | tail -n 1 | cut -d= -f2)"
b_payment="$(grep -o 'B_PAYMENT=[0-9a-f-]*' "$tmp/b.out" | tail -n 1 | cut -d= -f2)"
[ -n "$a_payment" ] && [ "$a_payment" = "$b_payment" ] ||
  fail "payment retry returned different receipts: A=$a_payment B=$b_payment"

send_a '\q'
send_b '\q'
exec 3>&- 4>&-
wait "$pid_a" 2>/dev/null
wait "$pid_b" 2>/dev/null
pid_a=""
pid_b=""

for session_out in "$tmp/a.out" "$tmp/b.out"; do
  if ! check_no_warning_notice "" "$(cat "$session_out")"; then
    fail "a raced session emitted an unclassified WARNING/NOTICE"
  fi
done

echo "concurrency-harness: asserting pinned final counts"
assert_output="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q -A -t \
  -f scripts/concurrency/assert.sql 2>&1)" || {
  echo "$assert_output" >&2
  fail "final count assertions failed"
}
echo "$assert_output"
if ! check_no_warning_notice "" "$assert_output"; then
  fail "final count assertions emitted an unclassified WARNING/NOTICE"
fi
case "$assert_output" in
*"CONCURRENCY_PASSED 3"*) ;;
*) fail "assertions did not report CONCURRENCY_PASSED 3" ;;
esac
echo "concurrency harness: CONCURRENCY_PASSED 3 (announcement cap, attendance double-open, payment idempotency)"

# Shared WARNING/NOTICE classifier for the database gates
# (ci-db.sh, ci-rollback.sh). Sourced, never executed directly.
#
# Zero-warning rule: any WARNING fails, and any NOTICE fails too —
# with exactly one classified exception. The published, live-applied
# migration 20261224150000_advisors_fk_indexes.sql contains
# `drop policy if exists finance_number_sequences_deny_all ...`
# before creating that deny-all policy; on a fresh database the
# policy does not exist yet, so Postgres emits one informational
# NOTICE ("... does not exist, skipping") at line 171. A published
# migration is never edited (docs/architecture.md), and no later
# migration can prevent that NOTICE on a fresh apply, so the gates
# classify this single exact line — same file, same line, same text,
# exactly once — and fail closed on every other WARNING/NOTICE,
# including a second copy of the classified line or the same text
# from any other file. This mirrors the PLUGIN_TIMINGS classifier
# precedent in scripts/check-build.mjs: a measured, named notice is
# classified; anything unclassified is a defect.
#
# check_no_warning_notice <file-or-empty> <output>
#   Returns 0 when the output is clean (or carries only the one
#   classified NOTICE for that exact migration file), 1 otherwise.
db_classified_notice_file="supabase/migrations/20261224150000_advisors_fk_indexes.sql"
db_classified_notice_line='psql:supabase/migrations/20261224150000_advisors_fk_indexes.sql:171: NOTICE:  policy "finance_number_sequences_deny_all" for relation "public.finance_number_sequences" does not exist, skipping'

check_no_warning_notice() {
  local file="$1" out="$2" notices
  case "$out" in
  *"WARNING:"*) return 1 ;;
  esac
  notices="$(printf '%s\n' "$out" | grep -c 'NOTICE:' || true)"
  if [ "$notices" -eq 0 ]; then
    return 0
  fi
  if [ "$notices" -ne 1 ] || [ "$file" != "$db_classified_notice_file" ]; then
    return 1
  fi
  printf '%s\n' "$out" | grep -qxF "$db_classified_notice_line"
}

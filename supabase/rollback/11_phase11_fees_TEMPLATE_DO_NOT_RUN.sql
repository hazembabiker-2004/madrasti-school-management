-- =====================================================================
-- MADRASTI · ROLLBACK TEMPLATE · Phase 11 (fees/finance) — DO NOT RUN
-- Phase 11 is not merged/applied yet and its tree was intentionally not
-- touched when this template was written. This file is a checklist-shaped
-- placeholder: it refuses to execute anything.
--
-- When phase 11 is merged AND before it is first applied anywhere live,
-- turn this template into a real script following the phase 07-10 pattern:
--   1. Inventory the phase-11 migration: new tables (child-first drop
--      order), new functions (exact signatures), replaced policies,
--      permission keys, platform/organization feature keys, identifier
--      schemes, starter-role backfills, added columns/constraints.
--   2. Copy the preflight from 10_phase10_timetable_rollback.sql, changing
--      the confirm flag to 'phase11', the version bound to the phase-11
--      migration version, and counting rows in every phase-11 table plus
--      user_permission_overrides for its permission keys. Finance data
--      (invoices/payments) must additionally require an export receipt:
--      refuse while any non-void financial row exists, even with the
--      data-loss flag, unless Tech Lead signs a written exception.
--   3. Drop tables with plain DROP (no CASCADE), then functions, then
--      seed rows (role_permissions -> overrides -> permissions ->
--      organization_features; disable, do not delete, platform_features).
--   4. Restore create_organization VERBATIM from the phase-10 migration
--      (the definition phase 11 replaced) with its revoke/grant pair.
--   5. Add the verification DO block (tables/functions/permissions gone,
--      create_organization present, ROLLBACK_PHASE11_OK notice).
--   6. Test on a restored clone: apply 06-11, run isolation tests,
--      roll back 11, re-apply 11, re-run isolation tests. Only then may
--      phase 11 be applied live (README.md, "قبل أي تطبيق حي").
-- =====================================================================

begin;
do $$
begin
  raise exception 'TEMPLATE_ONLY: phase-11 rollback is not written yet. Follow the checklist in this file header; do not improvise a live rollback.';
end $$;
rollback;

// Guards the single-source-of-truth rule for SQL (docs/database-security.md):
// supabase/migrations/ is canonical for everything new; the legacy
// docs/sql + drizzle copies of phase 01 are frozen and must stay identical
// to each other, and no new SQL may be added to the legacy locations.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const LEGACY_PAIRS = [
  ["docs/sql/phase01_core.sql", "drizzle/migrations/0000_madrasti_core_foundation.sql"],
  ["docs/sql/phase01_grants.sql", "drizzle/migrations/0001_madrasti_least_privilege_grants.sql"],
];
const MIGRATION_NAME = /^\d{14}_[a-z0-9_]+\.sql$/;

function hash(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

const problems = [];
for (const [a, b] of LEGACY_PAIRS) {
  if (hash(a) !== hash(b)) problems.push(`legacy SQL drift: ${a} != ${b}`);
}
for (const file of readdirSync("docs/sql")) {
  if (!LEGACY_PAIRS.some(([a]) => a === `docs/sql/${file}`)) {
    problems.push(`new SQL belongs in supabase/migrations/, not docs/sql/${file}`);
  }
}
for (const file of readdirSync("supabase/migrations")) {
  if (!MIGRATION_NAME.test(file)) {
    problems.push(`migration name must be <14-digit timestamp>_<snake_case>.sql: ${file}`);
  }
}

// Rollback scripts must keep the #27 plan-features gate in every restored
// create_organization, and the hardening/phase-11 scripts must exist as
// real scripts (never a template) before those migrations go live.
const REQUIRED_ROLLBACKS = [
  "06_phase06_db_security_rollback.sql",
  "07_phase07_school_core_rollback.sql",
  "08_phase08_attendance_rollback.sql",
  "09_phase09_grades_rollback.sql",
  "10_phase10_timetable_rollback.sql",
  "043000_pre_live_hardening_rollback.sql",
  "11_phase11_fees_rollback.sql",
];
for (const file of REQUIRED_ROLLBACKS) {
  let body;
  try {
    body = readFileSync(`supabase/rollback/${file}`, "utf8");
  } catch {
    problems.push(`missing rollback script: supabase/rollback/${file}`);
    continue;
  }
  if (body.includes("TEMPLATE_ONLY")) {
    problems.push(`rollback script is still a template: ${file}`);
  }
  if (
    body.includes("create or replace function public.create_organization(") &&
    !body.includes("p.features ? f.key")
  ) {
    problems.push(`rollback ${file} restores create_organization without the plan-features gate`);
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("SQL source check passed: legacy copies identical, migrations canonical.");

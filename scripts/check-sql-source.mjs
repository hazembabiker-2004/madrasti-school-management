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
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("SQL source check passed: legacy copies identical, migrations canonical.");

// Guards the single-source-of-truth rule for SQL (docs/database-security.md):
// supabase/migrations/ is canonical for everything new; the legacy
// docs/sql + drizzle copies of phase 01 are frozen and must stay identical
// to each other, and no new SQL may be added to the legacy locations.
//
// Also enforced here, because each one has bitten this project already:
// - migration timestamps are unique (two migrations must never share an
//   apply-order slot) and migration files are non-empty;
// - every canonical migration is pinned by sha256 in
//   supabase/migrations-manifest.json (and vice versa), so editing a
//   published migration — or adding one without pinning it — fails here
//   instead of drifting silently from what was applied;
// - SQL test suites raise exactly one TESTS_PASSED marker, carry a pinned count in
//   supabase/tests/expected-counts.txt, and assertion labels (T14a,
//   T16r2, ...) that are unique across every suite, so a failure message
//   always names exactly one assertion;
// - every post-baseline migration has exactly one rollback script in
//   supabase/rollback/ naming it (`Reverts migration <version>`), with
//   a confirm flag and exactly one ROLLBACK_*_OK marker, so a migration
//   can never land without its rehearsed way back (ci-rollback.sh
//   proves the same scripts dynamically on a throwaway Postgres);
// - tables created by canonical migrations appear in the generated
//   Supabase types, so a frozen types.ts cannot silently lag the schema.
//
// Usage: node scripts/check-sql-source.mjs [repo-root]
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? ".";
const at = (path) => join(root, path);

const LEGACY_PAIRS = [
  ["docs/sql/phase01_core.sql", "drizzle/migrations/0000_madrasti_core_foundation.sql"],
  ["docs/sql/phase01_grants.sql", "drizzle/migrations/0001_madrasti_least_privilege_grants.sql"],
];
const MIGRATION_NAME = /^(\d{14})_[a-z0-9_]+\.sql$/;
const MANIFEST_PATH = "supabase/migrations-manifest.json";
const TYPES_PATH = "src/integrations/supabase/types.ts";

function hash(path) {
  return createHash("sha256")
    .update(readFileSync(at(path)))
    .digest("hex");
}
function listSql(dir) {
  return existsSync(at(dir))
    ? readdirSync(at(dir))
        .filter((file) => file.endsWith(".sql"))
        .sort()
    : [];
}

const problems = [];

// Frozen legacy copies: present, identical, and closed to new SQL.
for (const [a, b] of LEGACY_PAIRS) {
  if (!existsSync(at(a)) || !existsSync(at(b))) {
    problems.push(`legacy SQL copy missing: ${a} / ${b}`);
  } else if (hash(a) !== hash(b)) {
    problems.push(`legacy SQL drift: ${a} != ${b}`);
  }
}
for (const file of listSql("docs/sql")) {
  if (!LEGACY_PAIRS.some(([a]) => a === `docs/sql/${file}`)) {
    problems.push(`new SQL belongs in supabase/migrations/, not docs/sql/${file}`);
  }
}
for (const file of listSql("drizzle/migrations")) {
  if (!LEGACY_PAIRS.some(([, b]) => b === `drizzle/migrations/${file}`)) {
    problems.push(`new SQL belongs in supabase/migrations/, not drizzle/migrations/${file}`);
  }
}

// Canonical migrations: naming, unique timestamps, non-empty.
const timestamps = new Map();
const migrationTables = new Set();
const migrationFiles = listSql("supabase/migrations");
for (const file of migrationFiles) {
  const match = MIGRATION_NAME.exec(file);
  if (!match) {
    problems.push(`migration name must be <14-digit timestamp>_<snake_case>.sql: ${file}`);
    continue;
  }
  if (timestamps.has(match[1])) {
    problems.push(
      `duplicate migration timestamp ${match[1]}: ${timestamps.get(match[1])} and ${file}`,
    );
  }
  timestamps.set(match[1], file);
  const body = readFileSync(at(`supabase/migrations/${file}`), "utf8");
  if (body.trim().length === 0) problems.push(`migration is empty: ${file}`);
  // Quoted ("public"."students"), schema-qualified (public.students) and
  // unqualified (students, resolved through the default public search_path)
  // forms all count; a table in another schema is not part of the public
  // generated types and is ignored.
  for (const table of body.matchAll(
    /create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"[^"]+"|[a-z0-9_]+)(?:\s*\.\s*(?:"[^"]+"|[a-z0-9_]+))?)/gi,
  )) {
    const parts = table[1].split(".").map((part) => part.trim().replace(/^"|"$/g, ""));
    if (parts.length === 1) migrationTables.add(parts[0]);
    else if (parts[0] === "public") migrationTables.add(parts[1]);
  }
}

// Manifest pins: the set of files and their sha256 hashes must match
// supabase/migrations/ exactly, in both directions.
if (!existsSync(at(MANIFEST_PATH))) {
  problems.push(`missing ${MANIFEST_PATH}: every migration needs a pinned sha256 hash`);
} else {
  let manifest = null;
  try {
    manifest = JSON.parse(readFileSync(at(MANIFEST_PATH), "utf8"));
  } catch (error) {
    problems.push(`invalid JSON in ${MANIFEST_PATH}: ${error.message}`);
  }
  if (manifest !== null) {
    if (manifest.algorithm !== "sha256") {
      problems.push(
        `${MANIFEST_PATH} algorithm must be "sha256", found ${JSON.stringify(manifest.algorithm)}`,
      );
    }
    const entries = manifest.migrations;
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
      problems.push(`${MANIFEST_PATH} must carry a "migrations" object of file -> sha256`);
    } else {
      for (const file of migrationFiles) {
        const recorded = entries[file];
        if (recorded === undefined) {
          problems.push(
            `migration missing from ${MANIFEST_PATH}: supabase/migrations/${file} has no pinned sha256`,
          );
        } else if (typeof recorded !== "string" || !/^[0-9a-f]{64}$/.test(recorded)) {
          problems.push(
            `malformed sha256 in ${MANIFEST_PATH} for supabase/migrations/${file}: ${JSON.stringify(recorded)}`,
          );
        } else {
          const computed = hash(`supabase/migrations/${file}`);
          if (computed !== recorded) {
            problems.push(
              `migration hash drift: supabase/migrations/${file} sha256 ${computed} ` +
                `does not match ${recorded} pinned in ${MANIFEST_PATH}; ` +
                `published migrations are frozen — add a new migration instead of editing this one`,
            );
          }
        }
      }
      for (const file of Object.keys(entries)) {
        if (!migrationFiles.includes(file)) {
          problems.push(
            `manifest entry has no migration file: ${file} in ${MANIFEST_PATH} ` +
              `is absent from supabase/migrations/`,
          );
        }
      }
    }
  }
}

// Generated types must cover every table the canonical migrations create.
if (migrationTables.size > 0) {
  if (!existsSync(at(TYPES_PATH))) {
    problems.push(`generated types missing: ${TYPES_PATH}`);
  } else {
    const types = readFileSync(at(TYPES_PATH), "utf8");
    for (const table of migrationTables) {
      // Anchor to a real Tables entry (table key with a Row block at the
      // generated indentation), not any same-named key elsewhere in the
      // file (a view, function argument or relationship column).
      const entry = new RegExp(`^ {6}${table}: \\{\\n {8}Row: \\{`, "m");
      if (!entry.test(types)) {
        problems.push(
          `types.ts is stale: table public.${table} from supabase/migrations/ is absent; regenerate types (docs/launch-checklist.md)`,
        );
      }
    }
  }
}

// Rollback completeness: one script per post-baseline migration.
const rollbackByVersion = new Map();
for (const file of listSql("supabase/rollback")) {
  const body = readFileSync(at(`supabase/rollback/${file}`), "utf8");
  const reverts = body.match(/Reverts migration (\d{14})\b/);
  if (!reverts) {
    problems.push(`rollback script ${file} does not name the migration it reverts`);
    continue;
  }
  if (rollbackByVersion.has(reverts[1])) {
    problems.push(
      `duplicate rollback scripts for migration ${reverts[1]}: ${rollbackByVersion.get(reverts[1])} and ${file}`,
    );
  }
  rollbackByVersion.set(reverts[1], file);
  const markers = [...body.matchAll(/select 'ROLLBACK_[A-Z0-9_]+_OK'/g)].length;
  if (markers !== 1) {
    problems.push(
      `rollback script ${file} must select exactly one ROLLBACK_*_OK marker, found ${markers}`,
    );
  }
  if (!/madrasti\.rollback_confirm/.test(body)) {
    problems.push(`rollback script ${file} has no madrasti.rollback_confirm guard`);
  }
}
for (const file of migrationFiles) {
  const match = MIGRATION_NAME.exec(file);
  if (!match || file.includes("_phase01_")) continue;
  if (!rollbackByVersion.has(match[1])) {
    problems.push(
      `migration ${file} has no rollback script in supabase/rollback/ naming it (Reverts migration ${match[1]})`,
    );
  }
}
for (const [version, file] of rollbackByVersion) {
  if (!timestamps.has(version)) {
    problems.push(`rollback script ${file} reverts unknown migration ${version}`);
  }
}

// SQL test suites: marker, pinned count, unique assertion labels.
const suites = listSql("supabase/tests").filter((file) => file !== "ci_bootstrap.sql");
if (!existsSync(at("supabase/tests/ci_bootstrap.sql"))) {
  problems.push("missing supabase/tests/ci_bootstrap.sql");
}
const pins = new Map();
const pinsPath = "supabase/tests/expected-counts.txt";
if (!existsSync(at(pinsPath))) {
  problems.push(`missing ${pinsPath}: every suite needs a pinned TESTS_PASSED count`);
} else {
  for (const line of readFileSync(at(pinsPath), "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const [name, count] = trimmed.split(/\s+/);
    if (!name || !/^[1-9]\d*$/.test(count ?? "")) {
      problems.push(`bad pin line in ${pinsPath}: ${line}`);
    } else if (pins.has(name)) {
      problems.push(`duplicate pin for suite ${name} in ${pinsPath}`);
    } else {
      pins.set(name, Number(count));
    }
  }
}
const labels = new Map();
for (const file of suites) {
  const name = file.replace(/\.sql$/, "");
  const body = readFileSync(at(`supabase/tests/${file}`), "utf8");
  // Static proof: exactly one success marker may be raised. A second
  // raise (or one hidden in a comment only) would let a suite report a
  // count it never earned; ci-db.sh re-proves the same rule dynamically
  // on the actual output, so the two gates agree by construction.
  const markers = [...body.matchAll(/raise exception 'TESTS_PASSED\b/g)].length;
  if (markers !== 1) {
    problems.push(`suite ${file} must raise exactly one TESTS_PASSED marker, found ${markers}`);
  }
  if (!pins.has(name)) {
    problems.push(`suite ${name} has no pinned count in ${pinsPath}`);
  }
  // Labels are T<digits> (tenant/RLS suites) or H<digits> (pre-live
  // hardening suite) plus an optional alphanumeric suffix (T14a,
  // T16r2, T17z9); requiring a digit right after T keeps the
  // TESTS_PASSED marker itself out of the label set.
  for (const label of body.matchAll(/raise exception '([TH]\d+[a-z0-9]*)\b/g)) {
    const seen = labels.get(label[1]);
    if (seen && seen !== file) {
      problems.push(`assertion label ${label[1]} is used by both ${seen} and ${file}`);
    } else if (seen === file) {
      problems.push(`assertion label ${label[1]} is duplicated inside ${file}`);
    }
    labels.set(label[1], file);
  }
}
for (const name of pins.keys()) {
  if (!suites.includes(`${name}.sql`)) {
    problems.push(`pin for unknown suite ${name} in ${pinsPath}`);
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  `SQL source check passed: legacy copies identical, ${timestamps.size} canonical migration(s) ` +
    `pinned in ${MANIFEST_PATH}, ` +
    `${suites.length} pinned suite(s), ${labels.size} unique assertion label(s), ` +
    `${rollbackByVersion.size} rollback script(s).`,
);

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
// - tables, columns and non-trigger functions created by canonical
//   migrations appear in BOTH generated Supabase types copies (web and
//   Expo), and neither copy names a table/column/function the migrations
//   do not define, so a frozen types.ts cannot silently lag the schema
//   at column or RPC level (the disabled_by_plan / 070000-RPC drift).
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
const TYPES_PATHS = ["src/integrations/supabase/types.ts", "expo/integrations/supabase/types.ts"];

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

// --- Schema extraction for the generated-types drift guard -------------
// Deliberately a small, strict reader for the DDL shapes this repo's
// migrations actually use (create table public.x (...), alter table
// add/drop/rename column, create or replace function public.f(...)
// returns ...), not a general SQL parser. Anything it cannot read is
// left to the dynamic ci-db gate; what it does read must match types.ts
// exactly, in both directions.

/** Index just past the closing paren matching the "(" at `open`. */
function closingParen(text, open) {
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "'") {
        if (text[i + 1] === "'") i += 1;
        else inString = false;
      }
      continue;
    }
    if (ch === "'") inString = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Split on commas that sit at paren depth 0 outside string literals. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "'") {
        if (text[i + 1] === "'") i += 1;
        else inString = false;
      }
      continue;
    }
    if (ch === "'") inString = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

const CONSTRAINT_STARTERS = new Set([
  "primary",
  "unique",
  "check",
  "constraint",
  "foreign",
  "exclude",
  "like",
]);

/**
 * Blank out -- and block comments (newlines preserved), respecting
 * single-quoted strings and dollar-quoted function bodies, so comment
 * commas/parentheses can never be read as DDL.
 */
function stripSqlComments(text) {
  const out = text.split("");
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'") {
      i += 1;
      while (i < text.length) {
        if (text[i] === "'") {
          if (text[i + 1] === "'") i += 2;
          else {
            i += 1;
            break;
          }
        } else i += 1;
      }
      continue;
    }
    const dollar =
      ch === "$" ? /^\$[a-zA-Z_][a-zA-Z0-9_]*\$|^\$\$/.exec(text.slice(i, i + 40)) : null;
    if (dollar) {
      const end = text.indexOf(dollar[0], i + dollar[0].length);
      i = end === -1 ? text.length : end + dollar[0].length;
      continue;
    }
    if (ch === "-" && text[i + 1] === "-") {
      while (i < text.length && text[i] !== "\n") {
        out[i] = " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] !== "\n") out[i] = " ";
        i += 1;
      }
      if (i < text.length) {
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
      }
      continue;
    }
    i += 1;
  }
  return out.join("");
}

/** table -> Set(column) and function -> Set(arg name), from one migration. */
function extractSchema(rawBody, columns, functions) {
  const body = stripSqlComments(rawBody);
  for (const match of body.matchAll(
    /^create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gim,
  )) {
    const open = body.indexOf("(", match.index);
    const close = closingParen(body, open);
    if (close === -1) continue;
    const cols = new Set();
    for (const part of splitTopLevel(body.slice(open + 1, close))) {
      const first = /^\s*(?:--[^\n]*\n\s*)*"?([a-z_][a-z0-9_]*)"?\s+/.exec(part);
      if (first && !CONSTRAINT_STARTERS.has(first[1].toLowerCase())) {
        cols.add(first[1].toLowerCase());
      }
    }
    columns.set(match[1].toLowerCase(), cols);
  }
  for (const match of body.matchAll(
    /^alter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?([\s\S]*?);/gim,
  )) {
    const cols = columns.get(match[1].toLowerCase());
    if (!cols) continue;
    for (const add of match[2].matchAll(
      /add\s+column\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi,
    )) {
      cols.add(add[1].toLowerCase());
    }
    for (const drop of match[2].matchAll(
      /drop\s+column\s+(?:if\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi,
    )) {
      cols.delete(drop[1].toLowerCase());
    }
    for (const rename of match[2].matchAll(
      /rename\s+column\s+"?([a-z_][a-z0-9_]*)"?\s+to\s+"?([a-z_][a-z0-9_]*)"?/gi,
    )) {
      cols.delete(rename[1].toLowerCase());
      cols.add(rename[2].toLowerCase());
    }
  }
  // Function creates/drops in textual order: a migration may drop a
  // function and recreate it with a new contract (120000 my_permissions),
  // so processing every create before every drop would delete the live
  // definition from the expected set.
  const functionEvents = [];
  for (const match of body.matchAll(
    /^create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gim,
  )) {
    functionEvents.push({ index: match.index, create: match });
  }
  for (const match of body.matchAll(
    /^drop\s+function\s+(?:if\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gim,
  )) {
    functionEvents.push({ index: match.index, drop: match });
  }
  functionEvents.sort((a, b) => a.index - b.index);
  for (const event of functionEvents) {
    if (event.drop) {
      functions.delete(event.drop[1].toLowerCase());
      continue;
    }
    const match = event.create;
    const open = body.indexOf("(", match.index);
    const close = closingParen(body, open);
    if (close === -1) continue;
    const rest = body.slice(close + 1, close + 1200);
    const returns = /\breturns\b([\s\S]*?)(?:\blanguage\b|\bas\s+\$|\bset\s+search_path\b)/i.exec(
      rest,
    );
    // Trigger functions never appear in generated types.
    if (!returns || /^\s*trigger\b/i.test(returns[1])) continue;
    const args = new Set(functions.get(match[1].toLowerCase()) ?? []);
    for (const part of splitTopLevel(body.slice(open + 1, close))) {
      const arg = /^\s*(?:in\s+|out\s+|inout\s+|variadic\s+)?"?(_?[a-z][a-z0-9_]*)"?\s+\S/i.exec(
        part,
      );
      if (arg) args.add(arg[1].toLowerCase());
    }
    functions.set(match[1].toLowerCase(), args);
  }
}

/** Parse one generated types.ts into table/column and function/arg sets. */
function extractTypes(text) {
  const tables = new Map();
  const tablesBlock = / {4}Tables: \{([\s\S]*?)\n {4}\}\n {4}Views:/.exec(text);
  if (tablesBlock) {
    const block = tablesBlock[1];
    const starts = [...block.matchAll(/^ {6}([a-z_][a-z0-9_]*): \{/gm)];
    starts.forEach((start, index) => {
      const end = index + 1 < starts.length ? starts[index + 1].index : block.length;
      const entry = block.slice(start.index, end);
      const shapes = {};
      for (const shape of ["Row", "Insert", "Update"]) {
        const shapeMatch = new RegExp(` {8}${shape}: \\{([\\s\\S]*?)\\n {8}\\}`).exec(entry);
        shapes[shape] = new Set(
          shapeMatch
            ? [...shapeMatch[1].matchAll(/^ {10}([a-z_][a-z0-9_]*)\??:/gm)].map((m) => m[1])
            : [],
        );
      }
      tables.set(start[1], shapes);
    });
  }
  const functions = new Map();
  const functionsBlock = / {4}Functions: \{([\s\S]*?)\n {4}\}\n {4}Enums:/.exec(text);
  if (functionsBlock) {
    const block = functionsBlock[1];
    const starts = [...block.matchAll(/^ {6}([a-z_][a-z0-9_]*):/gm)];
    starts.forEach((start, index) => {
      const end = index + 1 < starts.length ? starts[index + 1].index : block.length;
      const entry = block.slice(start.index, end);
      const args = new Set();
      // Arg keys sit between each "Args:" and its "Returns:" (overloads
      // repeat the pair); return-table columns are not arguments.
      for (const argsBlock of entry.matchAll(/Args: \{([\s\S]*?)\n\s*\}\n\s*Returns:/g)) {
        // Only the shallowest key level: a composite (rowtype) argument
        // expands its fields one level deeper and they are not args.
        const keys = [...argsBlock[1].matchAll(/^( +)(_?[a-z][a-z0-9_]*)\??:/gm)];
        if (keys.length === 0) continue;
        const shallow = Math.min(...keys.map((key) => key[1].length));
        for (const key of keys) {
          if (key[1].length === shallow) args.add(key[2]);
        }
      }
      functions.set(start[1], args);
    });
  }
  return { tables, functions };
}

function setDiff(a, b) {
  return [...a].filter((value) => !b.has(value)).sort();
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
const migrationColumns = new Map();
const migrationFunctions = new Map();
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
  extractSchema(body, migrationColumns, migrationFunctions);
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

// Generated types must cover every table, column and non-trigger
// function the canonical migrations define — and name nothing extra —
// in both the web and Expo copies.
for (const typesPath of TYPES_PATHS) {
  if (!existsSync(at(typesPath))) {
    problems.push(`generated types missing: ${typesPath}`);
    continue;
  }
  const { tables, functions } = extractTypes(readFileSync(at(typesPath), "utf8"));
  if (
    (migrationTables.size > 0 && tables.size === 0) ||
    (migrationFunctions.size > 0 && functions.size === 0)
  ) {
    problems.push(
      `generated types unparseable: ${typesPath} (Tables/Functions blocks not found); ` +
        "regenerate types (docs/launch-checklist.md)",
    );
  }
  for (const table of migrationTables) {
    if (!tables.has(table)) {
      problems.push(
        `types.ts is stale: table public.${table} from supabase/migrations/ is absent ` +
          `from ${typesPath}; regenerate types (docs/launch-checklist.md)`,
      );
    }
  }
  for (const table of tables.keys()) {
    if (!migrationTables.has(table)) {
      problems.push(
        `types.ts names unknown table public.${table} in ${typesPath}; ` +
          "no canonical migration creates it — regenerate types",
      );
    }
  }
  for (const [table, columns] of migrationColumns) {
    const shapes = tables.get(table);
    if (!shapes) continue;
    for (const shape of ["Row", "Insert", "Update"]) {
      for (const column of setDiff(columns, shapes[shape])) {
        problems.push(
          `types.ts is stale: column public.${table}.${column} from supabase/migrations/ ` +
            `is absent from ${shape} in ${typesPath}; regenerate types`,
        );
      }
      for (const column of setDiff(shapes[shape], columns)) {
        problems.push(
          `types.ts names unknown column public.${table}.${column} in ${shape} of ` +
            `${typesPath}; no canonical migration defines it — regenerate types`,
        );
      }
    }
  }
  for (const [fn, args] of migrationFunctions) {
    const typedArgs = functions.get(fn);
    if (!typedArgs) {
      problems.push(
        `types.ts is stale: function public.${fn} from supabase/migrations/ is absent ` +
          `from Functions in ${typesPath}; regenerate types`,
      );
      continue;
    }
    for (const arg of setDiff(args, typedArgs)) {
      problems.push(
        `types.ts is stale: argument ${arg} of public.${fn} is absent from ${typesPath}; ` +
          "regenerate types",
      );
    }
    for (const arg of setDiff(typedArgs, args)) {
      problems.push(
        `types.ts names unknown argument ${arg} of public.${fn} in ${typesPath}; ` +
          "regenerate types",
      );
    }
  }
  for (const fn of functions.keys()) {
    if (!migrationFunctions.has(fn)) {
      problems.push(
        `types.ts names unknown function public.${fn} in ${typesPath}; ` +
          "no canonical migration defines it (trigger functions are excluded) — regenerate types",
      );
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
    `${rollbackByVersion.size} rollback script(s), ` +
    `${migrationColumns.size} table(s)/${[...migrationColumns.values()].reduce((n, c) => n + c.size, 0)} column(s) and ` +
    `${migrationFunctions.size} non-trigger function(s) matched in both generated types copies.`,
);

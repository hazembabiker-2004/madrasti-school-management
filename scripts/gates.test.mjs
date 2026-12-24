// Negative tests for the quality gates themselves: a gate that cannot fail
// is decoration. Each case builds a minimal fixture tree, breaks one rule,
// and asserts the checker rejects it; the intact fixture must pass.
// Run with: bun run test:scripts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const roots = [];

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "madrasti-gate-"));
  roots.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

function run(script, root) {
  const result = spawnSync(process.execPath, [join(here, script), root], {
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

// sha256 of "select 1;\n", the fixture migration body below.
const PHASE06_HASH = "4a45092ccf992ea92250053a80b931b787924ba61648f420555511b84f10ab6c";
const manifestFor = (migrations) => JSON.stringify({ algorithm: "sha256", migrations });

const SQL_BASE = {
  "docs/sql/phase01_core.sql": "core\n",
  "drizzle/migrations/0000_madrasti_core_foundation.sql": "core\n",
  "docs/sql/phase01_grants.sql": "grants\n",
  "drizzle/migrations/0001_madrasti_least_privilege_grants.sql": "grants\n",
  "supabase/migrations/20261223233800_phase06.sql": "select 1;\n",
  "supabase/migrations-manifest.json": manifestFor({
    "20261223233800_phase06.sql": PHASE06_HASH,
  }),
  "supabase/tests/ci_bootstrap.sql": "select 1;\n",
  "supabase/tests/tenant_isolation.sql":
    "do $$ begin raise exception 'T1 broken'; raise exception 'TESTS_PASSED 1'; end $$;\n",
  "supabase/tests/expected-counts.txt": "tenant_isolation 1\n",
};

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("check-sql-source", () => {
  it("accepts an intact tree", () => {
    const { status, output } = run("check-sql-source.mjs", fixture(SQL_BASE));
    assert.equal(status, 0, output);
  });

  it("rejects legacy drift", () => {
    const root = fixture({ ...SQL_BASE, "docs/sql/phase01_core.sql": "changed\n" });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /legacy SQL drift/);
  });

  it("rejects new SQL in legacy locations", () => {
    const root = fixture({ ...SQL_BASE, "docs/sql/phase99.sql": "select 1;\n" });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /new SQL belongs in supabase\/migrations/);
  });

  it("rejects duplicate migration timestamps", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261223233800_other.sql": "select 2;\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /duplicate migration timestamp/);
  });

  it("rejects a migration whose hash drifted from the manifest", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261223233800_phase06.sql": "select 2;\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /migration hash drift: supabase\/migrations\/20261223233800_phase06\.sql/);
  });

  it("rejects a migration missing from the manifest", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations-manifest.json": manifestFor({}),
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(
      output,
      /migration missing from supabase\/migrations-manifest\.json: supabase\/migrations\/20261223233800_phase06\.sql/,
    );
  });

  it("rejects a manifest entry with no migration file", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations-manifest.json": manifestFor({
        "20261223233800_phase06.sql": PHASE06_HASH,
        "20261224000000_ghost.sql": PHASE06_HASH,
      }),
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /manifest entry has no migration file: 20261224000000_ghost\.sql/);
  });

  it("rejects a missing migrations manifest", () => {
    const { "supabase/migrations-manifest.json": _omitted, ...withoutManifest } = SQL_BASE;
    const { status, output } = run("check-sql-source.mjs", fixture(withoutManifest));
    assert.equal(status, 1);
    assert.match(output, /missing supabase\/migrations-manifest\.json/);
  });

  it("rejects a suite without a pinned count", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/pre_live_hardening.sql": "raise exception 'TESTS_PASSED 38';\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /pre_live_hardening has no pinned count/);
  });

  it("rejects a suite raising two TESTS_PASSED markers", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/tenant_isolation.sql":
        "raise exception 'TESTS_PASSED 1'; raise exception 'TESTS_PASSED 1';\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /exactly one TESTS_PASSED marker, found 2/);
  });

  it("rejects a marker that only appears in a comment", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/tenant_isolation.sql": "-- TESTS_PASSED 1\nselect 1;\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /exactly one TESTS_PASSED marker, found 0/);
  });

  it("rejects assertion labels duplicated across suites", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/finance.sql": "raise exception 'T1 finance';\n",
      "supabase/tests/expected-counts.txt": "tenant_isolation 1\nfinance 1\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /assertion label T1 is used by both/);
  });

  it("rejects letter-digit assertion labels duplicated across suites", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/tenant_isolation.sql":
        "do $$ begin raise exception 'T16r2 broken'; raise exception 'TESTS_PASSED 1'; end $$;\n",
      "supabase/tests/attendance.sql": "raise exception 'T16r2 attendance';\n",
      "supabase/tests/expected-counts.txt": "tenant_isolation 1\nattendance 1\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /assertion label T16r2 is used by both/);
  });

  it("rejects stale generated types for a quoted migration table", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql":
        'create table "public"."students" (id int);\n',
      "src/integrations/supabase/types.ts": "export type Database = { public: {} };\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });

  it("rejects stale generated types for an unqualified migration table", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql": "create table students (id int);\n",
      "src/integrations/supabase/types.ts": "export type Database = { public: {} };\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });

  it("rejects a same-named types key that is not a Tables Row entry", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql": "create table public.students (id int);\n",
      "src/integrations/supabase/types.ts":
        "export type Database = {\n  public: {\n    Functions: {\n      students: {\n        Args: { id: string }\n      }\n    }\n  }\n};\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });

  it("rejects stale generated types for a new migration table", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql": "create table public.students (id int);\n",
      "src/integrations/supabase/types.ts": "export type Database = { public: {} };\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });
});

const DOCS_BASE = {
  "README.md": "# Madrasti\n\nSee [quality](docs/quality.md).\n",
  "AGENTS.md": "# Agents\n",
  "docs/quality.md": "# Quality\n\nlint format:check typecheck test build\n",
  "package.json": JSON.stringify({
    scripts: {
      quality:
        "bun run lint && bun run format:check && bun run typecheck && bun run test && bun run build",
    },
  }),
};

describe("check-docs", () => {
  it("accepts an intact tree", () => {
    const { status, output } = run("check-docs.mjs", fixture(DOCS_BASE));
    assert.equal(status, 0, output);
  });

  it("rejects broken relative links", () => {
    const root = fixture({ ...DOCS_BASE, "README.md": "[gone](docs/gone.md)\n" });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /broken relative link/);
  });

  it("rejects Lovable workflow instructions in entry documents", () => {
    const root = fixture({ ...DOCS_BASE, "AGENTS.md": "Ask Lovable to change the schema.\n" });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /Lovable workflow instructions/);
  });

  it("rejects an undocumented quality step", () => {
    const root = fixture({ ...DOCS_BASE, "docs/quality.md": "# Quality\n\nlint only\n" });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /does not document quality step/);
  });

  it("does not count a longer step name as documenting its prefix", () => {
    const root = fixture({
      ...DOCS_BASE,
      "docs/quality.md": "# Quality\n\nlint:expo test:scripts\n",
      "package.json": JSON.stringify({
        scripts: { quality: "bun run lint && bun run test" },
      }),
    });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /does not document quality step: lint/);
  });
});

describe("ci-db destination guard", () => {
  function runCiDb(databaseUrl, extraEnv = {}) {
    const result = spawnSync("bash", [join(here, "ci-db.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        CI_DB_ALLOW_NONLOCAL: "",
        PGHOST: "",
        PGHOSTADDR: "",
        PGSERVICE: "",
        ...extraEnv,
      },
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it("refuses a Supabase host before applying anything", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@db.example.supabase.co:5432/postgres",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing Supabase host/);
  });

  it("refuses a Supabase pooler host", () => {
    const { status, output } = runCiDb(
      "postgres://postgres.example:postgres@aws-0-eu-west-1.pooler.supabase.com:6543/postgres",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing Supabase host/);
  });

  // Dynamic proof, mirroring the static single-marker rule: a fake psql
  // stands in for the throwaway Postgres, and ci-db.sh runs against a
  // fixture tree (its own suites and pin), so the marker accounting is
  // tested without a database and without coupling to the real tree.
  const pinned = 7;
  function runCiDbWithFakePsql(
    suiteOutput,
    databaseUrl = "postgres://postgres:postgres@localhost:5432/throwaway",
  ) {
    const root = fixture({
      "bin/psql": `#!/usr/bin/env bash\ncase "$*" in *tenant_isolation*) printf '%s\\n' "${suiteOutput}" ;; esac\nexit 0\n`,
      "scripts/ci-db.sh": readFileSync(join(here, "ci-db.sh"), "utf8"),
      "supabase/migrations/20261223233800_phase06.sql": "select 1;\n",
      "supabase/tests/ci_bootstrap.sql": "select 1;\n",
      "supabase/tests/tenant_isolation.sql": "select 1;\n",
      "supabase/tests/expected-counts.txt": `tenant_isolation ${pinned}\n`,
      "docs/sql/phase01_core.sql": "select 1;\n",
      "docs/sql/phase01_grants.sql": "select 1;\n",
    });
    chmodSync(join(root, "bin/psql"), 0o755);
    const result = spawnSync("bash", [join(root, "scripts/ci-db.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        DATABASE_URL: databaseUrl,
        CI_DB_ALLOW_NONLOCAL: "",
        PGHOST: "",
        PGHOSTADDR: "",
        PGSERVICE: "",
      },
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it("accepts exactly one marker with the pinned count", () => {
    const { status, output } = runCiDbWithFakePsql(`ERROR: TESTS_PASSED ${pinned}`);
    assert.equal(status, 0, output);
    assert.match(output, /all suites passed with pinned counts/);
  });

  it("rejects two markers even when the last count matches the pin", () => {
    const { status, output } = runCiDbWithFakePsql(`TESTS_PASSED ${pinned} TESTS_PASSED ${pinned}`);
    assert.equal(status, 1);
    assert.match(output, /reported 2 TESTS_PASSED markers/);
  });

  it("rejects a single marker whose count drifted from the pin", () => {
    const { status, output } = runCiDbWithFakePsql(`ERROR: TESTS_PASSED ${pinned - 1}`);
    assert.equal(status, 1);
    assert.match(output, new RegExp(`reported TESTS_PASSED ${pinned - 1}, pinned ${pinned}`));
  });

  it("refuses a non-local host without the explicit override", () => {
    const { status, output } = runCiDb("postgres://postgres:postgres@db.example.com:5432/app");
    assert.equal(status, 1);
    assert.match(output, /refusing non-local host/);
  });

  // VULN-1: libpq alternate destination parameters must not bypass the
  // checked authority host.
  it("refuses ?host= redirecting a local authority elsewhere", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?host=nonexistent.invalid",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses ?hostaddr= redirecting a local authority elsewhere", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?hostaddr=203.0.113.9",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses percent-encoded ?%68ost= in the query", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?%68ost=nonexistent.invalid",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses ?service= in the query", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?service=evil",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses a non-local PGHOST when the URL omits a host", () => {
    const { status, output } = runCiDb("postgres:///app", {
      PGHOST: "nonexistent.invalid",
    });
    assert.equal(status, 1);
    assert.match(output, /refusing non-local PGHOST\/PGHOSTADDR/);
  });

  it("refuses a non-local PGHOSTADDR", () => {
    const { status, output } = runCiDb("postgres://postgres:postgres@localhost:5432/app", {
      PGHOSTADDR: "203.0.113.9",
    });
    assert.equal(status, 1);
    assert.match(output, /refusing non-local PGHOST\/PGHOSTADDR/);
  });

  it("refuses PGSERVICE outright", () => {
    const { status, output } = runCiDb("postgres://postgres:postgres@localhost:5432/app", {
      PGSERVICE: "evil",
    });
    assert.equal(status, 1);
    assert.match(output, /refusing PGSERVICE/);
  });

  it("refuses hostaddr= in a keyword connection string", () => {
    const { status, output } = runCiDb("host=localhost hostaddr=203.0.113.9 dbname=app");
    assert.equal(status, 1);
    assert.match(output, /refusing hostaddr=\/service= in DATABASE_URL/);
  });

  // F1: libpq keyword names are case-insensitive and allow whitespace
  // around '=', so the guard must normalize both or HOSTADDR = <addr>
  // / HOST = <remote> slip a second, unchecked destination past it.
  for (const keywordUrl of [
    "host=localhost HOSTADDR=203.0.113.9 dbname=app",
    "host=localhost hostaddr = 203.0.113.9 dbname=app",
    "host=localhost HoStAdDr = 203.0.113.9 dbname=app",
    "host=localhost SERVICE=evil dbname=app",
    "host=localhost service = evil dbname=app",
    "host=localhost SeRvIcE = evil dbname=app",
  ]) {
    it(`refuses alternate keyword destination: ${keywordUrl}`, () => {
      const { status, output } = runCiDb(keywordUrl);
      assert.equal(status, 1);
      assert.match(output, /refusing hostaddr=\/service= in DATABASE_URL/);
    });
  }

  for (const keywordUrl of [
    "HOST=nonexistent.invalid dbname=app",
    "host = nonexistent.invalid dbname=app",
    "HoSt = nonexistent.invalid dbname=app",
    "host\t=\tnonexistent.invalid dbname=app",
  ]) {
    it(`checks the normalized keyword host: ${keywordUrl}`, () => {
      const { status, output } = runCiDb(keywordUrl);
      assert.equal(status, 1);
      assert.match(output, /refusing non-local host 'nonexistent\.invalid'/);
    });
  }

  it("refuses a Supabase host in normalized keyword form", () => {
    const { status, output } = runCiDb("HoSt = db.example.supabase.co dbname=app");
    assert.equal(status, 1);
    assert.match(output, /refusing Supabase host 'db\.example\.supabase\.co'/);
  });

  it("accepts a clean keyword localhost through the guard", () => {
    const { status, output } = runCiDbWithFakePsql(
      `ERROR: TESTS_PASSED ${pinned}`,
      "HOST = localhost dbname=throwaway user=postgres",
    );
    assert.equal(status, 0, output);
    assert.match(output, /all suites passed with pinned counts/);
  });

  it("refuses a multi-host authority", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost,db.example.com:5432/app",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing multi-host DATABASE_URL/);
  });
});

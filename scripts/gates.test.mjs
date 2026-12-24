// Negative tests for the quality gates themselves: a gate that cannot fail
// is decoration. Each case builds a minimal fixture tree, breaks one rule,
// and asserts the checker rejects it; the intact fixture must pass.
// Run with: bun run test:scripts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

const SQL_BASE = {
  "docs/sql/phase01_core.sql": "core\n",
  "drizzle/migrations/0000_madrasti_core_foundation.sql": "core\n",
  "docs/sql/phase01_grants.sql": "grants\n",
  "drizzle/migrations/0001_madrasti_least_privilege_grants.sql": "grants\n",
  "supabase/migrations/20261223233800_phase06.sql": "select 1;\n",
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

  it("rejects a suite without a pinned count", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/pre_live_hardening.sql": "raise exception 'TESTS_PASSED 38';\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /pre_live_hardening has no pinned count/);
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
});

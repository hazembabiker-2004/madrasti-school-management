import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { measurePageRequests } from "./measure-page-requests.mjs";

/**
 * Page-request baseline guard. The measured baseline (2026-12-27,
 * before the live-cache wave) was: /dashboard 10 hooks / 7 distinct /
 * 8 primitives, /org 14 / 10 / 14, /org/students 16 / 13 / 14,
 * /org/fees 21 / 18 / 19, /org/timetable 18 / 16 / 17,
 * /platform 10 / 8 / 11. The runtime before/after (cold open, from
 * the wave-wait baseline) is documented in docs/architecture.md;
 * this guard keeps the static shape from regressing past it and
 * pins the two doomed-request fixes in source.
 */
test("main pages stay within the measured request baseline", () => {
  const rows = measurePageRequests(process.cwd());
  const byPage = new Map(rows.map((row) => [row.page, row]));
  const budgets = {
    "/dashboard": { distinctQueries: 8, networkPrimitives: 8 },
    "/org": { distinctQueries: 10, networkPrimitives: 14 },
    "/org/students": { distinctQueries: 13, networkPrimitives: 14 },
    "/org/fees": { distinctQueries: 18, networkPrimitives: 19 },
    "/org/timetable": { distinctQueries: 16, networkPrimitives: 17 },
    "/platform": { distinctQueries: 8, networkPrimitives: 11 },
  };
  for (const [page, budget] of Object.entries(budgets)) {
    const row = byPage.get(page);
    assert.ok(row, `missing page ${page}`);
    assert.ok(
      row.distinctQueries <= budget.distinctQueries,
      `${page} distinct ${row.distinctQueries} > ${budget.distinctQueries}`,
    );
    assert.ok(
      row.networkPrimitives <= budget.networkPrimitives,
      `${page} primitives ${row.networkPrimitives} > ${budget.networkPrimitives}`,
    );
  }
});

test("doomed empty-argument requests stay gated", () => {
  const session = readFileSync("src/lib/session.ts", "utf8");
  assert.match(session, /enabled: Boolean\(orgId\)/);
  const fees = readFileSync("src/routes/org/fees.tsx", "utf8");
  assert.match(fees, /enabled: Boolean\(effectiveYear\)/);
  const shell = readFileSync("src/components/app/AppShell.tsx", "utf8");
  assert.match(shell, /enabled: Boolean\(ctx\.data\) && !hasMembership/);
  // Bundle keys must not change when ctx/permissions land, or a part
  // that finished first is refetched (dedupe shares only in-flight
  // work): dashboard role is constant, org bundle waits for perms.
  const dashboard = readFileSync("src/routes/dashboard.tsx", "utf8");
  assert.match(dashboard, /role: "account"/);
  const orgHome = readFileSync("src/routes/org/index.tsx", "utf8");
  assert.match(orgHome, /&& !perms\.loading/);
});

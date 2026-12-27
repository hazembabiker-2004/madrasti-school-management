import { describe, expect, test } from "bun:test";

import type { PermRow } from "./logic";
import {
  canSearch,
  homeShortcuts,
  MANAGEMENT_PERMISSIONS,
  meSections,
  persona,
  visibleTabs,
} from "./roles";

const orgWide = (permission_key: string): PermRow => ({
  permission_key,
  org_wide: true,
  branch_ids: [],
});
const branch = (permission_key: string, branch_ids: string[]): PermRow => ({
  permission_key,
  org_wide: false,
  branch_ids,
});

// Starter-role shapes from the migrations (phase07/08/09/11 seeds).
const teacher: PermRow[] = [
  "organizations.view",
  "branches.view",
  "departments.view",
  "academics.view",
  "students.view",
  "staff.view",
  "enrollments.view",
  "attendance.view",
  "attendance.record",
  "timetable.view",
  "grades.view",
].map(orgWide);
const accountant: PermRow[] = [
  "organizations.view",
  "branches.view",
  "finance.view",
  "finance.collect",
].map(orgWide);
const owner: PermRow[] = [
  ...MANAGEMENT_PERMISSIONS,
  "attendance.view",
  "attendance.record",
  "timetable.view",
  "grades.view",
  "finance.view",
  "students.view",
  "staff.view",
  "academics.view",
  "branches.view",
].map(orgWide);

describe("persona", () => {
  test("a member with no staff task is family (student/guardian-type)", () => {
    expect(persona([])).toBe("family");
    expect(persona([orgWide("organizations.view")])).toBe("family");
  });

  test("management keys win over staff tasks", () => {
    expect(persona(owner)).toBe("management");
    expect(persona([orgWide("subscriptions.view"), ...teacher])).toBe("management");
    expect(persona(teacher)).toBe("staff");
    expect(persona(accountant)).toBe("staff");
  });
});

describe("visibleTabs: each role sees only its tasks", () => {
  test("family sees home, my page, notifications, more — no register/timetable/results", () => {
    expect(visibleTabs([])).toEqual(["index", "me", "notifications", "more"]);
    expect(visibleTabs([orgWide("organizations.view")])).toEqual([
      "index",
      "me",
      "notifications",
      "more",
    ]);
  });

  test("teacher sees their working tabs and no family page", () => {
    expect(visibleTabs(teacher)).toEqual([
      "index",
      "attendance",
      "timetable",
      "results",
      "notifications",
      "more",
    ]);
  });

  test("accountant gets no attendance/timetable/results tabs", () => {
    expect(visibleTabs(accountant)).toEqual(["index", "notifications", "more"]);
  });

  test("subscription/audit/roles keys alone add no tab, for anyone", () => {
    const mgmtOnly = MANAGEMENT_PERMISSIONS.map(orgWide);
    expect(visibleTabs(mgmtOnly)).toEqual(["index", "notifications", "more"]);
    // And the full owner set still has no subscription/audit/roles tab:
    // those surfaces do not exist in this app at all.
    expect(visibleTabs(owner)).toEqual([
      "index",
      "attendance",
      "timetable",
      "results",
      "notifications",
      "more",
    ]);
  });

  test("branch-scoped and fully-denied grants are honored", () => {
    expect(visibleTabs([branch("attendance.record", ["b1"])])).toContain("attendance");
    const deniedEverywhere: PermRow = {
      permission_key: "attendance.record",
      org_wide: false,
      branch_ids: ["b1"],
      denied_branch_ids: ["b1"],
    };
    expect(visibleTabs([deniedEverywhere])).not.toContain("attendance");
    expect(persona([deniedEverywhere])).toBe("family");
  });
});

describe("homeShortcuts: daily tasks, exactly one primary", () => {
  test("family: my page first and primary, then notifications; no search", () => {
    expect(homeShortcuts([])).toEqual([
      { key: "me", primary: true },
      { key: "notifications", primary: false },
    ]);
    expect(canSearch([])).toBe(false);
  });

  test("teacher: register is the primary, search last", () => {
    const shortcuts = homeShortcuts(teacher);
    expect(shortcuts[0]).toEqual({ key: "register", primary: true });
    expect(shortcuts.map((s) => s.key)).toEqual([
      "register",
      "timetable",
      "results",
      "notifications",
      "search",
    ]);
  });

  test("accountant: invoices primary; branch-scoped finance is not sent to a refusing screen", () => {
    expect(homeShortcuts(accountant)[0]).toEqual({ key: "invoices", primary: true });
    const branchFinance = [branch("finance.view", ["b1"])];
    expect(homeShortcuts(branchFinance).map((s) => s.key)).not.toContain("invoices");
  });

  test("attendance viewer without record gets view, not the register", () => {
    expect(homeShortcuts([orgWide("attendance.view")])[0]).toEqual({
      key: "attendance",
      primary: true,
    });
  });

  test("every persona matrix has exactly one primary", () => {
    const matrices: PermRow[][] = [
      [],
      teacher,
      accountant,
      owner,
      MANAGEMENT_PERMISSIONS.map(orgWide),
      [orgWide("timetable.view")],
      [branch("finance.view", ["b1"])],
    ];
    for (const perms of matrices) {
      const shortcuts = homeShortcuts(perms);
      expect(shortcuts.length).toBeGreaterThan(0);
      expect(shortcuts.filter((s) => s.primary)).toHaveLength(1);
      expect(shortcuts[0]?.primary).toBe(true);
    }
  });
});

describe("meSections: honest availability, nothing invented", () => {
  test("family: only their own notifications open; the rest is honestly unavailable", () => {
    expect(meSections([])).toEqual([
      { key: "notifications", state: "open" },
      { key: "timetable", state: "unavailable" },
      { key: "attendance", state: "unavailable" },
      { key: "results", state: "unavailable" },
      { key: "fees", state: "unavailable" },
    ]);
  });

  test("a section opens only with the permission its screen requires", () => {
    const sections = meSections([orgWide("grades.view"), branch("finance.view", ["b1"])]);
    expect(sections.find((s) => s.key === "results")?.state).toBe("open");
    // Branch-scoped finance cannot open the org-wide invoices screen.
    expect(sections.find((s) => s.key === "fees")?.state).toBe("unavailable");
    expect(meSections(accountant).find((s) => s.key === "fees")?.state).toBe("open");
  });
});

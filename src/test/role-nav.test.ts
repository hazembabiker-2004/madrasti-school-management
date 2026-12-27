// Role-shaped navigation and daily shortcuts (UI/UX wave
// 2026-12-27): the organization index is filtered by the same
// permissions its routes require, grouped today/school/admin, and
// each role's daily work has exactly one primary action. Hiding is
// UX only; these tests pin the UX contract, RLS stays authority.
import { describe, expect, it } from "vitest";

import type { PermRow } from "@/lib/org";
import {
  classifyMemberRole,
  dailyShortcuts,
  ORG_NAV_ITEMS,
  primaryOrgNav,
  visibleOrgNav,
} from "@/lib/role-nav";

const rows = (...keys: string[]): PermRow[] =>
  keys.map((permission_key) => ({ permission_key, org_wide: true, branch_ids: [] }));

const ADMIN = rows(
  "organizations.view",
  "organizations.update",
  "organizations.manage",
  "branches.view",
  "departments.view",
  "users.view",
  "roles.view",
  "academics.view",
  "students.view",
  "staff.view",
  "enrollments.view",
  "attendance.view",
  "attendance.record",
  "grades.view",
  "grades.record",
  "timetable.view",
  "finance.view",
  "reports.view",
  "notifications.view",
  "registration.view",
  "subscriptions.view",
  "audit_logs.view",
);

// Teacher starter shape: daily teaching surfaces plus structure
// views, no governance, no finance, no subscription/audit/roles.
const TEACHER = rows(
  "organizations.view",
  "branches.view",
  "departments.view",
  "academics.view",
  "students.view",
  "staff.view",
  "enrollments.view",
  "attendance.view",
  "attendance.record",
  "grades.view",
  "grades.record",
  "timetable.view",
  "notifications.view",
);

const FINANCE = rows("finance.view", "finance.collect", "reports.view", "notifications.view");

describe("visibleOrgNav", () => {
  it("student/guardian shape sees no subscription, audit, roles or administration", () => {
    const visible = visibleOrgNav(rows(), true).map((i) => i.to);
    expect(visible).toEqual(["/org", "/org/family"]);
    for (const hidden of [
      "/org/subscription",
      "/org/audit",
      "/org/roles",
      "/org/users",
      "/org/profile",
      "/org/branding",
      "/org/registration",
      "/org/students",
      "/org/fees",
    ]) {
      expect(visible).not.toContain(hidden);
    }
  });

  it("family member with only notifications.view sees home, family and notifications", () => {
    expect(visibleOrgNav(rows("notifications.view"), true).map((i) => i.to)).toEqual([
      "/org",
      "/org/family",
      "/org/notifications",
    ]);
  });

  it("teacher sees daily teaching work, never governance or finance", () => {
    const visible = visibleOrgNav(TEACHER, true).map((i) => i.to);
    expect(visible).toContain("/org/attendance");
    expect(visible).toContain("/org/timetable");
    expect(visible).toContain("/org/grades");
    for (const hidden of [
      "/org/subscription",
      "/org/audit",
      "/org/roles",
      "/org/users",
      "/org/fees",
    ]) {
      expect(visible).not.toContain(hidden);
    }
  });

  it("admin sees every destination, grouped today then school then admin", () => {
    const visible = visibleOrgNav(ADMIN, true);
    expect(visible).toHaveLength(ORG_NAV_ITEMS.length);
    const groups = visible.map((i) => i.group);
    expect(groups.indexOf("school")).toBeGreaterThan(groups.lastIndexOf("today"));
    expect(groups.indexOf("admin")).toBeGreaterThan(groups.lastIndexOf("school"));
  });

  it("fails closed while permissions load or fail: home and family only, no admin flash", () => {
    expect(visibleOrgNav(ADMIN, false).map((i) => i.to)).toEqual(["/org", "/org/family"]);
    expect(visibleOrgNav(null, true).map((i) => i.to)).toEqual(["/org", "/org/family"]);
    expect(visibleOrgNav(undefined, false).map((i) => i.to)).toEqual(["/org", "/org/family"]);
  });

  it("every nav permission mirrors a real route gate shape (any-of, non-empty except home)", () => {
    for (const item of ORG_NAV_ITEMS) {
      if (item.to === "/org" || item.to === "/org/family") expect(item.perms).toEqual([]);
      else expect(item.perms.length).toBeGreaterThan(0);
    }
  });
});

describe("classifyMemberRole", () => {
  it("classifies admin, teacher, finance, staff and family from permissions", () => {
    expect(classifyMemberRole(ADMIN)).toBe("admin");
    expect(classifyMemberRole(TEACHER)).toBe("teacher");
    expect(classifyMemberRole(FINANCE)).toBe("finance");
    expect(classifyMemberRole(rows("students.view", "enrollments.view"))).toBe("staff");
    expect(classifyMemberRole(rows())).toBe("family");
    expect(classifyMemberRole(rows("notifications.view"))).toBe("family");
    expect(classifyMemberRole(null)).toBe("family");
  });
});

describe("dailyShortcuts", () => {
  it("teacher: attendance is the one primary, then timetable and grades", () => {
    const shortcuts = dailyShortcuts(TEACHER);
    expect(shortcuts.map((s) => s.key)).toEqual([
      "attendance",
      "timetable",
      "grades",
      "notifications",
    ]);
    expect(shortcuts.filter((s) => s.primary)).toHaveLength(1);
    expect(shortcuts[0]?.primary).toBe(true);
  });

  it("finance: fees primary; admin: attendance primary with students and fees", () => {
    expect(dailyShortcuts(FINANCE).map((s) => s.key)).toEqual(["fees", "reports", "notifications"]);
    const admin = dailyShortcuts(ADMIN);
    expect(admin[0]?.key).toBe("attendance");
    expect(admin.filter((s) => s.primary)).toHaveLength(1);
    expect(admin.map((s) => s.key)).toContain("students");
    expect(admin.map((s) => s.key)).toContain("fees");
  });

  it("family gets no staff shortcuts; missing permissions drop entries", () => {
    expect(dailyShortcuts(rows())).toEqual([]);
    expect(dailyShortcuts(rows("attendance.view", "attendance.record")).map((s) => s.key)).toEqual([
      "attendance",
    ]);
  });
});

describe("primaryOrgNav (phone thumb bar)", () => {
  it("is role-shaped, never a fixed admin trio", () => {
    expect(primaryOrgNav(TEACHER, true).map((i) => i.to)).toEqual([
      "/org/attendance",
      "/org/timetable",
      "/org/grades",
    ]);
    expect(primaryOrgNav(FINANCE, true).map((i) => i.to)).toEqual([
      "/org/fees",
      "/org/reports",
      "/org/notifications",
    ]);
    expect(primaryOrgNav(rows(), true).map((i) => i.to)).toEqual(["/org/family", "/org"]);
    expect(primaryOrgNav(rows("timetable.view", "grades.view"), true).map((i) => i.to)).toEqual([
      "/org/family",
      "/org",
    ]);
  });

  it("fails closed to home while permissions load", () => {
    expect(primaryOrgNav(ADMIN, false).map((i) => i.to)).toEqual(["/org"]);
  });
});

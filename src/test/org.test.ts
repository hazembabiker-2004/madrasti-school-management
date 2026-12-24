import { describe, expect, it } from "vitest";

import {
  canSaveBranch,
  filterBranches,
  filterDepartments,
  hasPerm,
  hasPermAll,
  hasPermAllWithoutDeny,
  hasPermIn,
  ORG_PERMS,
  pickCurrentOrg,
  unitStatusVariant,
  validateBranch,
  validateDepartment,
  validateOrgProfile,
  validateOrgSettings,
  type PermRow,
} from "@/lib/org";

const rows: PermRow[] = [
  { permission_key: "organizations.update", org_wide: true, branch_ids: ["b1", "b2"] },
  { permission_key: "branches.view", org_wide: false, branch_ids: ["b1"] },
  { permission_key: "branches.update", org_wide: false, branch_ids: ["b1"] },
  { permission_key: "branches.archive", org_wide: false, branch_ids: ["b2"] },
];

describe("organization permission guards", () => {
  it("distinguishes any-scope, org-wide and per-branch permissions", () => {
    expect(hasPerm(rows, ORG_PERMS.branchesView)).toBe(true);
    expect(hasPermAll(rows, ORG_PERMS.branchesView)).toBe(false);
    expect(hasPermAll(rows, ORG_PERMS.update)).toBe(true);
    expect(hasPermIn(rows, ORG_PERMS.branchesUpdate, "b1")).toBe(true);
    expect(hasPermIn(rows, ORG_PERMS.branchesUpdate, "b2")).toBe(false);
    expect(hasPermIn(rows, ORG_PERMS.update, "b2")).toBe(true);
    expect(hasPerm(rows, ORG_PERMS.departmentsManage)).toBe(false);
    expect(hasPerm(null, ORG_PERMS.view)).toBe(false);
  });

  it("org-wide grant with a branch deny hides only the denied branch (BE-G1-05)", () => {
    const denied: PermRow[] = [
      {
        permission_key: "branches.view",
        org_wide: true,
        branch_ids: ["b1"],
        denied_branch_ids: ["b2"],
      },
    ];
    expect(hasPermAll(denied, ORG_PERMS.branchesView)).toBe(true);
    expect(hasPermIn(denied, ORG_PERMS.branchesView, "b1")).toBe(true);
    expect(hasPermIn(denied, ORG_PERMS.branchesView, "b2")).toBe(false);
  });

  it("all-branches export scope fails closed on any branch deny (A-D2)", () => {
    const denied: PermRow[] = [
      {
        permission_key: "reports.export",
        org_wide: true,
        branch_ids: ["b1"],
        denied_branch_ids: ["b2"],
      },
    ];
    // Org-wide alone would offer the export the server refuses.
    expect(hasPermAll(denied, ORG_PERMS.reportsExport)).toBe(true);
    expect(hasPermAllWithoutDeny(denied, ORG_PERMS.reportsExport)).toBe(false);
    // Naming the allowed branch still exports; the denied one does not.
    expect(hasPermIn(denied, ORG_PERMS.reportsExport, "b1")).toBe(true);
    expect(hasPermIn(denied, ORG_PERMS.reportsExport, "b2")).toBe(false);
    const clean: PermRow[] = [
      { permission_key: "reports.export", org_wide: true, branch_ids: ["b1", "b2"] },
    ];
    expect(hasPermAllWithoutDeny(clean, ORG_PERMS.reportsExport)).toBe(true);
    const branchOnly: PermRow[] = [
      { permission_key: "reports.export", org_wide: false, branch_ids: ["b1"] },
    ];
    expect(hasPermAllWithoutDeny(branchOnly, ORG_PERMS.reportsExport)).toBe(false);
    expect(hasPermAllWithoutDeny(null, ORG_PERMS.reportsExport)).toBe(false);
  });

  it("mirrors branches_update: update cannot archive, archive can", () => {
    expect(canSaveBranch(rows, "b1", "active", "inactive")).toBe(true);
    expect(canSaveBranch(rows, "b1", "active", "archived")).toBe(false);
    expect(canSaveBranch(rows, "b2", "active", "archived")).toBe(true);
    expect(canSaveBranch(rows, "b2", "inactive", "active")).toBe(true);
    expect(canSaveBranch(rows, null, null, "active")).toBe(false);
    expect(
      canSaveBranch(
        [{ permission_key: "branches.create", org_wide: true, branch_ids: [] }],
        null,
        null,
        "active",
      ),
    ).toBe(true);
  });

  it("touching an archived branch always needs branches.archive", () => {
    // b1 is branches.update-only: neither editing an archived branch in
    // place nor bringing it back may be saved.
    expect(canSaveBranch(rows, "b1", "archived", "archived")).toBe(false);
    expect(canSaveBranch(rows, "b1", "archived", "active")).toBe(false);
    expect(canSaveBranch(rows, "b1", "archived", "inactive")).toBe(false);
    // b2 holds branches.archive: unarchiving is allowed.
    expect(canSaveBranch(rows, "b2", "archived", "active")).toBe(true);
    expect(canSaveBranch(rows, "b2", "archived", "archived")).toBe(true);
  });
});

describe("current organization selection", () => {
  const memberships = [
    { organization_id: "suspended-org", status: "suspended" },
    { organization_id: "active-org", status: "active" },
    { organization_id: "second-org", status: "active" },
  ];

  it("keeps the saved choice while it is still a membership", () => {
    expect(pickCurrentOrg(memberships, "second-org")?.organization_id).toBe("second-org");
    expect(pickCurrentOrg(memberships, "suspended-org")?.organization_id).toBe("suspended-org");
  });

  it("falls back to the first active organization, then to any membership", () => {
    expect(pickCurrentOrg(memberships, "gone")?.organization_id).toBe("active-org");
    expect(pickCurrentOrg(memberships, null)?.organization_id).toBe("active-org");
    expect(
      pickCurrentOrg([{ organization_id: "only", status: "suspended" }], null)?.organization_id,
    ).toBe("only");
    expect(pickCurrentOrg([], "x")).toBeNull();
  });
});

describe("organization form validation", () => {
  it("accepts a valid profile and rejects bad codes and email", () => {
    const valid = {
      name: "مدرسة النور",
      nameEn: "Al Noor School",
      country: "SD",
      currency: "SDG",
      locale: "ar",
      timezone: "Africa/Khartoum",
      contactEmail: "office@school.edu",
      contactPhone: "+249900000000",
      address: "الخرطوم",
    };
    expect(validateOrgProfile(valid)).toEqual({});
    const errors = validateOrgProfile({
      ...valid,
      name: "x",
      country: "SDN",
      currency: "SD",
      locale: "fr",
      contactEmail: "not-an-email",
    });
    expect(errors.name).toBe("name");
    expect(errors.country).toBe("country");
    expect(errors.currency).toBe("currency");
    expect(errors.locale).toBe("locale");
    expect(errors.contactEmail).toBe("email");
  });

  it("validates display settings against the database checks", () => {
    expect(
      validateOrgSettings({ dateFormat: "dd/MM/yyyy", numberFormat: "latn", weekStart: 6 }),
    ).toEqual({});
    const errors = validateOrgSettings({
      dateFormat: "dd-MM-yyyy",
      numberFormat: "roman",
      weekStart: 7,
    });
    expect(errors.dateFormat).toBe("dateFormat");
    expect(errors.numberFormat).toBe("numberFormat");
    expect(errors.weekStart).toBe("weekStart");
  });

  it("validates branch and department codes like the database", () => {
    expect(
      validateBranch({
        name: "الفرع الرئيسي",
        code: "MAIN1",
        address: "",
        phone: "",
        email: "",
        status: "active",
      }),
    ).toEqual({});
    expect(
      validateBranch({
        name: "x",
        code: "bad code!",
        address: "",
        phone: "",
        email: "nope",
        status: "gone",
      }),
    ).toMatchObject({ name: "name", code: "code", email: "email", status: "status" });
    expect(
      validateDepartment({
        name: "الشؤون الأكاديمية",
        code: "ACAD",
        branchId: "",
        status: "active",
      }),
    ).toEqual({});
    expect(
      validateDepartment({ name: "قسم", code: "TOOLONGCODE1", branchId: "b1", status: "active" })
        .code,
    ).toBe("code");
  });
});

describe("branch and department filtering", () => {
  const branches = [
    { id: "b1", name: "الرئيسي", code: "MAIN", status: "active", email: "a@x.edu", phone: null },
    { id: "b2", name: "أم درمان", code: "OMD", status: "archived", email: null, phone: "123" },
  ];
  const departments = [
    { id: "d1", name: "الأكاديمي", code: "ACAD", status: "active", branch_id: "b1" },
    { id: "d2", name: "المالية", code: "FIN", status: "inactive", branch_id: null },
    { id: "d3", name: "الأنشطة", code: "ACT", status: "active", branch_id: "b2" },
  ];

  it("filters branches by search and status", () => {
    expect(filterBranches(branches, "main", "all").map((b) => b.id)).toEqual(["b1"]);
    expect(filterBranches(branches, "", "archived").map((b) => b.id)).toEqual(["b2"]);
    expect(filterBranches(branches, "أم", "active")).toEqual([]);
  });

  it("filters departments by search, status and branch scope", () => {
    expect(filterDepartments(departments, "", "all", "org").map((d) => d.id)).toEqual(["d2"]);
    expect(filterDepartments(departments, "", "active", "b2").map((d) => d.id)).toEqual(["d3"]);
    expect(filterDepartments(departments, "fin", "all", "all").map((d) => d.id)).toEqual(["d2"]);
    expect(filterDepartments(departments, "", "all", "all")).toHaveLength(3);
  });

  it("maps unit statuses to badge variants", () => {
    expect(unitStatusVariant("active")).toBe("default");
    expect(unitStatusVariant("inactive")).toBe("outline");
    expect(unitStatusVariant("archived")).toBe("secondary");
  });
});

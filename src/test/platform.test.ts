import { describe, expect, it } from "vitest";

import {
  filterOrganizations,
  hasPlatformPerm,
  isPlatformUser,
  isUuid,
  MAX_OVERRIDE_LIMIT,
  orgStatusVariant,
  parseOrgSummary,
  parsePlatformStats,
  PLATFORM_PERMS,
  slugify,
  subscriptionStatusVariant,
  validateAssignSubscription,
  validateCreateOrg,
  type CreateOrgInput,
  type OrgListItem,
} from "@/lib/platform";

const validInput: CreateOrgInput = {
  name: "مدرسة النور",
  nameEn: "Al-Noor School",
  slug: "al-noor-school",
  country: "SD",
  currency: "SDG",
  locale: "ar",
  timezone: "Africa/Khartoum",
  ownerName: "حازم بابكر",
  ownerEmail: "owner@school.edu",
  planId: "00000000-0000-4000-8000-000000000001",
  periodMonths: 12,
};

describe("platform permission guards", () => {
  it("grants only the exact permission held", () => {
    const perms = [PLATFORM_PERMS.view];
    expect(hasPlatformPerm(perms, PLATFORM_PERMS.view)).toBe(true);
    expect(hasPlatformPerm(perms, PLATFORM_PERMS.manage)).toBe(false);
    expect(hasPlatformPerm(perms, PLATFORM_PERMS.subscriptions)).toBe(false);
    expect(isPlatformUser(perms)).toBe(true);
  });
  it("treats missing permissions as no access", () => {
    expect(hasPlatformPerm(undefined, PLATFORM_PERMS.view)).toBe(false);
    expect(hasPlatformPerm(null, PLATFORM_PERMS.manage)).toBe(false);
    expect(isPlatformUser([])).toBe(false);
    expect(isPlatformUser(undefined)).toBe(false);
  });
});

describe("validateCreateOrg", () => {
  it("accepts a complete valid organization", () => {
    expect(validateCreateOrg(validInput)).toEqual({});
  });
  it("mirrors the database slug check", () => {
    expect(validateCreateOrg({ ...validInput, slug: "ab" }).slug).toBe("slug");
    expect(validateCreateOrg({ ...validInput, slug: "-al-noor" }).slug).toBe("slug");
    expect(validateCreateOrg({ ...validInput, slug: "al_noor" }).slug).toBe("slug");
    expect(validateCreateOrg({ ...validInput, slug: "a".repeat(51) }).slug).toBe("slug");
    expect(validateCreateOrg({ ...validInput, slug: "abc" }).slug).toBeUndefined();
  });
  it("flags owner, plan, period and locale problems", () => {
    const errors = validateCreateOrg({
      ...validInput,
      ownerEmail: "not-an-email",
      planId: "",
      periodMonths: 61,
      locale: "fr",
      country: "SDN",
      currency: "SD",
    });
    expect(errors).toMatchObject({
      ownerEmail: "email",
      planId: "plan",
      periodMonths: "period",
      locale: "locale",
      country: "country",
      currency: "currency",
    });
  });
});

describe("slugify", () => {
  it("builds a database-safe slug from an English name", () => {
    expect(slugify("Al-Noor Primary School!")).toBe("al-noor-primary-school");
    expect(slugify("  École 2026  ")).toBe("ecole-2026");
    expect(slugify("مدرسة النور")).toBe("");
  });
});

describe("validateAssignSubscription", () => {
  const today = new Date(2026, 11, 23);
  it("accepts a future period with optional overrides", () => {
    expect(
      validateAssignSubscription(
        {
          planId: "p1",
          status: "trialing",
          periodEnd: "2027-12-23",
          maxBranches: "",
          maxUsers: "50",
        },
        today,
      ),
    ).toEqual({});
  });
  it("caps the end date at five years from today", () => {
    const base = { planId: "p1", status: "active", maxBranches: "", maxUsers: "" };
    expect(validateAssignSubscription({ ...base, periodEnd: "2031-12-23" }, today)).toEqual({});
    expect(validateAssignSubscription({ ...base, periodEnd: "2031-12-24" }, today).periodEnd).toBe(
      "periodEndTooFar",
    );
    expect(validateAssignSubscription({ ...base, periodEnd: "2099-01-01" }, today).periodEnd).toBe(
      "periodEndTooFar",
    );
  });
  it("caps branch and user overrides", () => {
    const base = { planId: "p1", status: "active", periodEnd: "2027-12-23" };
    expect(
      validateAssignSubscription(
        { ...base, maxBranches: String(MAX_OVERRIDE_LIMIT), maxUsers: String(MAX_OVERRIDE_LIMIT) },
        today,
      ),
    ).toEqual({});
    const errors = validateAssignSubscription(
      { ...base, maxBranches: String(MAX_OVERRIDE_LIMIT + 1), maxUsers: "999999999" },
      today,
    );
    expect(errors.maxBranches).toBe("overrideTooLarge");
    expect(errors.maxUsers).toBe("overrideTooLarge");
  });
  it("rejects past end dates, canceled status and bad overrides", () => {
    const errors = validateAssignSubscription(
      { planId: "", status: "canceled", periodEnd: "2026-12-22", maxBranches: "0", maxUsers: "-3" },
      today,
    );
    expect(errors).toMatchObject({
      planId: "plan",
      status: "status",
      periodEnd: "periodEnd",
      maxBranches: "positiveInt",
      maxUsers: "positiveInt",
    });
  });
});

const orgs: OrgListItem[] = [
  {
    id: "1",
    name: "مدرسة النور",
    name_en: "Al-Noor",
    slug: "al-noor",
    status: "active",
    contact_email: "info@noor.edu",
    created_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "2",
    name: "أكاديمية الأمل",
    name_en: "Hope Academy",
    slug: "hope",
    status: "suspended",
    contact_email: null,
    created_at: "2026-06-01T00:00:00Z",
  },
  {
    id: "3",
    name: "مدارس المستقبل",
    name_en: null,
    slug: "future",
    status: "active",
    contact_email: "hi@future.edu",
    created_at: "2026-03-01T00:00:00Z",
  },
];

describe("filterOrganizations", () => {
  it("searches name, slug and contact email", () => {
    expect(filterOrganizations(orgs, "hope", "all", "created_desc").map((o) => o.id)).toEqual([
      "2",
    ]);
    expect(filterOrganizations(orgs, "future.edu", "all", "created_desc").map((o) => o.id)).toEqual(
      ["3"],
    );
    expect(filterOrganizations(orgs, "النور", "all", "created_desc").map((o) => o.id)).toEqual([
      "1",
    ]);
  });
  it("filters by status and sorts by creation date", () => {
    expect(filterOrganizations(orgs, "", "active", "created_desc").map((o) => o.id)).toEqual([
      "3",
      "1",
    ]);
    expect(filterOrganizations(orgs, "", "all", "created_asc").map((o) => o.id)).toEqual([
      "1",
      "3",
      "2",
    ]);
  });
});

describe("status badges", () => {
  it("maps organization and subscription statuses to variants", () => {
    expect(orgStatusVariant("active")).toBe("default");
    expect(orgStatusVariant("suspended")).toBe("destructive");
    expect(orgStatusVariant("archived")).toBe("secondary");
    expect(subscriptionStatusVariant("past_due")).toBe("destructive");
    expect(subscriptionStatusVariant("trialing")).toBe("outline");
    expect(subscriptionStatusVariant("expired")).toBe("secondary");
  });
});

describe("jsonb parsers", () => {
  it("parses platform stats defensively", () => {
    const stats = parsePlatformStats({
      total_organizations: 4,
      active_organizations: 3,
      growth: [{ month: "2026-12", count: 2 }, { nope: true }],
    });
    expect(stats.total_organizations).toBe(4);
    expect(stats.suspended_organizations).toBe(0);
    expect(stats.growth).toEqual([{ month: "2026-12", count: 2 }]);
    expect(parsePlatformStats(null).total_users).toBe(0);
  });
  it("parses organization summary owners", () => {
    const summary = parseOrgSummary({
      members_active: 5,
      owners: [{ name: "حازم", email: "h@x.edu", status: "invited" }, { email: "no-name" }],
    });
    expect(summary.members_active).toBe(5);
    expect(summary.branches_total).toBe(0);
    expect(summary.owners).toEqual([{ name: "حازم", email: "h@x.edu", status: "invited" }]);
  });
});

describe("isUuid", () => {
  it("accepts canonical UUIDs and rejects route junk", () => {
    expect(isUuid("00000000-0000-4000-8000-000000000001")).toBe(true);
    expect(isUuid("AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE")).toBe(true);
    expect(isUuid("new")).toBe(false);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("")).toBe(false);
  });
});

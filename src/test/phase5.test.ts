import { describe, expect, it } from "vitest";

import {
  daysUntil,
  effectiveLimit,
  filterSchemes,
  latestUsage,
  limitState,
  isLogoPath,
  logoPath,
  logoSignatureMatches,
  selectOrphanLogoPaths,
  parseScopeKey,
  previewIdentifier,
  readBranding,
  registrationCodeStatus,
  shortId,
  splitAuditAction,
  validateBranding,
  validateLogoFile,
  validateManualIdentifier,
  validateScheme,
  type SchemeInput,
} from "@/lib/phase5";

const validScheme: SchemeInput = {
  name: "أرقام الطلاب",
  entityType: "student",
  prefix: "STD",
  suffix: "",
  separator: "-",
  includeYear: true,
  academicYear: "",
  includeBranchCode: false,
  includeDepartmentCode: false,
  sequenceLength: 5,
  startNumber: 1,
  resetPolicy: "yearly",
  allowManual: true,
  isActive: true,
};

describe("identifier schemes", () => {
  it("accepts a scheme that satisfies the SQL checks", () => {
    expect(validateScheme(validScheme)).toEqual({});
  });

  it("rejects values the database checks would refuse", () => {
    const errors = validateScheme({
      ...validScheme,
      name: "x",
      entityType: "Student!",
      prefix: "TOO-LONG-PREFIX",
      separator: ":",
      academicYear: "20261",
      sequenceLength: 13,
      startNumber: -1,
      resetPolicy: "monthly",
    });
    expect(Object.keys(errors).sort()).toEqual([
      "academicYear",
      "entityType",
      "name",
      "prefix",
      "resetPolicy",
      "separator",
      "sequenceLength",
      "startNumber",
    ]);
  });

  it("previews identifiers in the same part order as generate_identifier", () => {
    const scheme = {
      prefix: "STD",
      suffix: "A",
      separator: "-",
      include_year: true,
      academic_year: "2026",
      include_branch_code: true,
      include_department_code: true,
      sequence_length: 5,
      start_number: 1,
    };
    expect(previewIdentifier(scheme, 42, { branchCode: "KH", departmentCode: "SCI" })).toBe(
      "STD-2026-KH-SCI-00042-A",
    );
    expect(previewIdentifier({ ...scheme, separator: "", include_year: false }, 123456)).toBe(
      "STDBRDEP123456A",
    );
  });

  it("validates manual identifiers with the RPC pattern", () => {
    expect(validateManualIdentifier(" STD/2026-001 ")).toBe(true);
    expect(validateManualIdentifier("رقم عربي")).toBe(false);
    expect(validateManualIdentifier("")).toBe(false);
    expect(validateManualIdentifier("a".repeat(61))).toBe(false);
  });

  it("filters schemes by search, entity and state", () => {
    const schemes = [
      { name: "طلاب", entity_type: "student", prefix: "STD", is_active: true },
      { name: "موظفون", entity_type: "employee", prefix: "EMP", is_active: false },
    ];
    expect(filterSchemes(schemes, "std", "all", "all")).toHaveLength(1);
    expect(filterSchemes(schemes, "", "employee", "inactive")).toHaveLength(1);
    expect(filterSchemes(schemes, "", "all", "active")).toHaveLength(1);
  });

  it("parses sequence scope keys", () => {
    expect(parseScopeKey("")).toEqual({ year: null, branchId: null });
    expect(parseScopeKey("y:2026")).toEqual({ year: "2026", branchId: null });
    expect(parseScopeKey("y:2026|b:abc")).toEqual({ year: "2026", branchId: "abc" });
    expect(parseScopeKey("|b:abc")).toEqual({ year: null, branchId: "abc" });
  });

  it("derives registration code status", () => {
    const now = new Date("2026-12-23T00:00:00Z");
    expect(registrationCodeStatus({ expires_at: "2026-12-30T00:00:00Z", used_at: null }, now)).toBe(
      "open",
    );
    expect(registrationCodeStatus({ expires_at: "2026-12-01T00:00:00Z", used_at: null }, now)).toBe(
      "expired",
    );
    expect(
      registrationCodeStatus(
        { expires_at: "2026-12-01T00:00:00Z", used_at: "2026-11-01T00:00:00Z" },
        now,
      ),
    ).toBe("used");
  });
});

describe("audit helpers", () => {
  it("splits audit actions into entity and operation", () => {
    expect(splitAuditAction("branches.insert")).toEqual({ entity: "branches", op: "insert" });
    expect(splitAuditAction("user_permission_overrides.delete")).toEqual({
      entity: "user_permission_overrides",
      op: "delete",
    });
    expect(splitAuditAction("plain")).toEqual({ entity: "plain", op: "" });
  });

  it("shortens uuids for display", () => {
    expect(shortId("12345678-1234-1234-1234-123456789abc")).toBe("12345678…9abc");
    expect(shortId(null)).toBe("—");
  });
});

describe("subscription limits", () => {
  it("prefers the subscription override over the plan value", () => {
    expect(effectiveLimit(3, 5)).toBe(3);
    expect(effectiveLimit(null, 5)).toBe(5);
    expect(effectiveLimit(null, null)).toBeNull();
  });

  it("reports reached and near states", () => {
    expect(limitState(5, 5)).toMatchObject({ percent: 100, reached: true, near: false });
    expect(limitState(4, 5)).toMatchObject({ percent: 80, reached: false, near: true });
    expect(limitState(1, 5)).toMatchObject({ percent: 20, reached: false, near: false });
    expect(limitState(999, null)).toMatchObject({ percent: null, reached: false });
  });

  it("counts whole days until period end", () => {
    const today = new Date("2026-12-23T15:00:00Z");
    expect(daysUntil("2026-12-23", today)).toBe(0);
    expect(daysUntil("2026-12-30", today)).toBe(7);
    expect(daysUntil("2026-12-20", today)).toBe(-3);
  });

  it("keeps only the latest usage measurement per metric", () => {
    const rows = [
      { metric: "students", value: 10, measured_on: "2026-12-01" },
      { metric: "students", value: 12, measured_on: "2026-12-20" },
      { metric: "storage_mb", value: 50, measured_on: "2026-12-10" },
    ];
    expect(latestUsage(rows).map((r) => [r.metric, r.value])).toEqual([
      ["storage_mb", 50],
      ["students", 12],
    ]);
  });
});

describe("branding", () => {
  it("validates logo type and size", () => {
    expect(validateLogoFile({ type: "image/png", size: 1024 })).toBeNull();
    expect(validateLogoFile({ type: "image/svg+xml", size: 1024 })).toBe("logoType");
    expect(validateLogoFile({ type: "image/png", size: 3 * 1024 * 1024 })).toBe("logoSize");
  });

  it("builds the storage path the org-assets policies expect", () => {
    const org = "123e4567-e89b-42d3-a456-426614174000";
    expect(logoPath(org, "image/jpeg", 123)).toBe(`${org}/logo-123.jpg`);
    expect(logoPath(org, "image/webp", 123)).toBe(`${org}/logo-123.webp`);
    expect(logoPath(org, "image/png", 123)).toBe(`${org}/logo-123.png`);
  });

  it("refuses logo paths outside the pinned shape instead of falling back", () => {
    const org = "123e4567-e89b-42d3-a456-426614174000";
    expect(() => logoPath(org, "image/svg+xml", 123)).toThrow("LOGO_PATH_INVALID");
    expect(() => logoPath("org-1", "image/png", 123)).toThrow("LOGO_PATH_INVALID");
    expect(() => logoPath(org, "image/png", 0)).toThrow("LOGO_PATH_INVALID");
    expect(isLogoPath(org, `${org}/logo-123.png`)).toBe(true);
    expect(isLogoPath(org, `${org}/logo-123.svg`)).toBe(false);
    expect(isLogoPath(org, `${org}/nested/logo-123.png`)).toBe(false);
    expect(isLogoPath(org, `123e4567-e89b-42d3-a456-426614174001/logo-123.png`)).toBe(false);
    expect(isLogoPath(org, "https://example.invalid/logo.png")).toBe(false);
    expect(isLogoPath(org, null)).toBe(false);
  });

  it("selects only old, unreferenced, own-organization logo orphans", () => {
    const org = "123e4567-e89b-42d3-a456-426614174000";
    const now = Date.parse("2026-12-24T12:00:00Z");
    const entries = [
      { name: "logo-1.png", created_at: "2026-12-24T08:00:00Z" },
      { name: "logo-2.png", created_at: "2026-12-24T08:00:00Z" },
      { name: "logo-3.png", created_at: "2026-12-24T11:30:00Z" },
      { name: "logo-4.svg", created_at: "2026-12-24T08:00:00Z" },
      { name: "nested/logo-5.png", created_at: "2026-12-24T08:00:00Z" },
      { name: "logo-6.png", created_at: null },
    ];
    expect(selectOrphanLogoPaths(org, entries, `${org}/logo-2.png`, now)).toEqual([
      `${org}/logo-1.png`,
    ]);
  });

  it("matches logo bytes to the declared raster type", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const html = new TextEncoder().encode("<svg onload=alert(1)>");
    expect(logoSignatureMatches("image/png", png)).toBe(true);
    expect(logoSignatureMatches("image/jpeg", jpg)).toBe(true);
    expect(logoSignatureMatches("image/webp", webp)).toBe(true);
    expect(logoSignatureMatches("image/png", html)).toBe(false);
    expect(logoSignatureMatches("image/png", jpg)).toBe(false);
    expect(logoSignatureMatches("image/svg+xml", html)).toBe(false);
    expect(logoSignatureMatches("image/webp", webp.slice(0, 8))).toBe(false);
  });

  it("reads only valid branding colors from free-form jsonb", () => {
    expect(readBranding({ primaryColor: "#AABBCC", accentColor: "red", extra: 1 })).toEqual({
      primaryColor: "#aabbcc",
      accentColor: "#7c3aed",
    });
    expect(readBranding(null)).toEqual({ primaryColor: "#1d4ed8", accentColor: "#7c3aed" });
    expect(validateBranding({ primaryColor: "#123456", accentColor: "blue" })).toEqual({
      accentColor: "color",
    });
  });
});

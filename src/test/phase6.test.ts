import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import {
  MAX_SUBSCRIPTION_OVERRIDE,
  RESERVED_SLUGS,
  validateAssignSubscription,
  validateCreateOrg,
  type CreateOrgInput,
} from "@/lib/platform";

const migration = readFileSync(
  "supabase/migrations/20261223233800_phase06_db_security.sql",
  "utf8",
);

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

describe("phase 06 database security closure", () => {
  it("locks the platform-admin bootstrap behind an allowlisted confirmed email", () => {
    expect(migration).toContain("bootstrap_admin_email");
    expect(migration).toContain("SETUP_NOT_CONFIGURED");
    expect(migration).toContain("SETUP_EMAIL_MISMATCH");
    expect(migration).toContain("setup_completed_at = now()");
    expect(migration).toContain("revoke select on public.platform_settings from authenticated");
  });

  it("checks confirmed email inside accept_invitations, not the JWT alone", () => {
    expect(migration).toContain("caller_email_confirmed");
    expect(migration).toContain("u.email_confirmed_at is not null");
    expect(migration).toContain("EMAIL_NOT_CONFIRMED");
  });

  it("makes partial platform grants compose safely in every platform RPC", () => {
    expect(migration).toContain("platform.subscriptions.manage");
    expect(migration).toContain("platform.organizations.view");
    expect(migration).toContain("RESERVED_SLUG");
    expect(migration).toContain("INVALID_LIMIT");
  });

  it("creates the private org-assets bucket with UI-matching limits", () => {
    expect(migration).toContain("insert into storage.buckets");
    expect(migration).toContain("'org-assets', 'org-assets', false, 2097152");
    expect(migration).toContain("array['image/png','image/jpeg','image/webp']");
  });

  it("maps the new backend codes to localized messages", () => {
    for (const code of [
      "SETUP_NOT_CONFIGURED",
      "SETUP_EMAIL_MISMATCH",
      "EMAIL_NOT_CONFIRMED",
      "RESERVED_SLUG",
      "INVALID_EMAIL",
      "INVALID_LIMIT",
    ]) {
      expect(errorKey({ message: code })).toBe(`errors.${code}`);
    }
  });

  it("rejects reserved slugs in the create-organization form", () => {
    for (const slug of RESERVED_SLUGS) {
      expect(validateCreateOrg({ ...validInput, slug }).slug).toBe("slug");
    }
    expect(validateCreateOrg(validInput)).toEqual({});
  });

  it("mirrors the SQL subscription caps in the assign form", () => {
    const today = new Date(2026, 11, 23);
    const base = { planId: "p1", status: "active", maxBranches: "", maxUsers: "" };
    expect(validateAssignSubscription({ ...base, periodEnd: "2031-12-23" }, today)).toEqual({});
    expect(validateAssignSubscription({ ...base, periodEnd: "2031-12-24" }, today).periodEnd).toBe(
      "periodEnd",
    );
    expect(
      validateAssignSubscription(
        { ...base, periodEnd: "2027-12-23", maxUsers: String(MAX_SUBSCRIPTION_OVERRIDE) },
        today,
      ),
    ).toEqual({});
    expect(
      validateAssignSubscription(
        { ...base, periodEnd: "2027-12-23", maxUsers: String(MAX_SUBSCRIPTION_OVERRIDE + 1) },
        today,
      ).maxUsers,
    ).toBe("positiveInt");
  });
});

describe("org-assets storage hardening migration", () => {
  const hardening = readFileSync(
    "supabase/migrations/20261224043100_org_assets_storage_hardening.sql",
    "utf8",
  );

  it("keeps the bucket private, 2 MiB, raster-only, and repairs its name", () => {
    expect(hardening).toContain("'org-assets', 'org-assets', false, 2097152");
    expect(hardening).toContain("array['image/png','image/jpeg','image/webp']");
    expect(hardening).not.toContain("image/svg");
    expect(hardening).toContain("name = excluded.name");
  });

  it("pins object names and writes to organizations.update, never anon", () => {
    expect(hardening).toContain("/logo-[0-9]{1,20}");
    expect(hardening).toContain("'organizations.update'");
    expect(hardening).not.toMatch(/for (select|insert|update|delete) to (anon|public)/);
    expect(hardening).toContain(
      "revoke execute on function public.org_assets_object_count(uuid) from public, anon",
    );
  });

  it("caps objects per organization and fails closed on stray policies", () => {
    expect(hardening).toContain("org_assets_object_count");
    expect(hardening).toContain(") < 10");
    expect(hardening).toContain("ORG_ASSETS_STRAY_POLICY");
    expect(hardening).toContain("organizations_logo_path_own_object");
    expect(hardening).toContain("platform_settings_logo_path_unset");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import {
  MAX_OVERRIDE_LIMIT,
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
      "FEATURE_NOT_IN_PLAN",
      "FEATURE_UNAVAILABLE",
      "ROLE_IN_USE",
      "REGISTRATION_CODE_USED",
      "REGISTRATION_CODE_EXPIRED",
      "REGISTRATION_CODE_INVALID",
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

  it("enforces the interface rules in RLS policies, grants and triggers", () => {
    // archived branches need branches.archive in the policy itself
    expect(migration).toContain("status = 'archived'");
    expect(migration).toContain("branches.archive");
    // deny overrides and access grants never target owners or oneself
    expect(migration).toContain("membership_is_owner");
    expect(migration).toContain("membership_id <> public.current_membership(organization_id)");
    // assigned roles cannot be deleted by any writer
    expect(migration).toContain("ROLE_IN_USE");
    // PII: scoped rows and least-privilege columns
    expect(migration).toContain("membership_in_caller_scope");
    expect(migration).toContain("revoke select on public.persons from authenticated");
    expect(migration).toContain(
      "revoke select on public.organization_memberships from authenticated",
    );
    // features stay inside the current plan
    expect(migration).toContain("FEATURE_NOT_IN_PLAN");
    expect(migration).toContain("organization_features_guard");
    // registration codes: expiry window and single use
    expect(migration).toContain("REGISTRATION_CODE_USED");
    expect(migration).toContain("registration_codes_guard");
    // manual identifiers respect scheme state
    expect(migration).toContain("assign_manual_identifier");
    expect(migration).toContain("SCHEME_INACTIVE");
    // audit scope, metadata hygiene, storage path shape
    expect(migration).toContain("sanitize_metadata");
    expect(migration).toContain("organizations_logo_path_scope");
    expect(migration).toContain("array_length(storage.foldername(name), 1) = 1");
  });

  it("mirrors the SQL subscription caps in the assign form", () => {
    const today = new Date(2026, 11, 23);
    const base = { planId: "p1", status: "active", maxBranches: "", maxUsers: "" };
    expect(validateAssignSubscription({ ...base, periodEnd: "2031-12-23" }, today)).toEqual({});
    expect(validateAssignSubscription({ ...base, periodEnd: "2031-12-24" }, today).periodEnd).toBe(
      "periodEndTooFar",
    );
    expect(
      validateAssignSubscription(
        { ...base, periodEnd: "2027-12-23", maxUsers: String(MAX_OVERRIDE_LIMIT) },
        today,
      ),
    ).toEqual({});
    expect(
      validateAssignSubscription(
        { ...base, periodEnd: "2027-12-23", maxUsers: String(MAX_OVERRIDE_LIMIT + 1) },
        today,
      ).maxUsers,
    ).toBe("overrideTooLarge");
  });
});

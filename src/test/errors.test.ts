import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

// Codes raised by the 070000 corrective migration (33), the remaining
// chain migrations (3), and the logo write boundary (3). Every code the
// app can receive must map to
// a translated message in both locales, never to the generic fallback.
const CHAIN_CODES = [
  "ACADEMIC_TERM_CLOSED",
  "ACCOUNT_SUSPENDED",
  "BRANCH_HAS_ENROLLMENTS",
  "BRANCH_INACTIVE",
  "DEPARTMENT_HAS_STAFF",
  "FEATURE_CORE",
  "FEATURE_NOT_FOUND",
  "HOMEROOM_BRANCH_MISMATCH",
  "INVALID_ACTIVITY",
  "ACTIVITY_RATE_LIMITED",
  "DEVICE_LIMIT_REACHED",
  "INVALID_DEVICE",
  "INVALID_CONTACT",
  "INVALID_COUNTRY",
  "INVALID_CURRENCY",
  "INVALID_HIRE_DATE",
  "INVALID_TIMEZONE",
  "INVALID_VALUE",
  "LIMIT_APPLICANTS_REACHED",
  "NATIONAL_ID_TAKEN",
  "POSITION_HAS_STAFF",
  "POSITION_NOT_FOUND",
  "ROLE_SCOPE_MISMATCH",
  "ROLE_TENANT_MISMATCH",
  "SCHEME_TYPE_MISMATCH",
  "SECTION_HAS_ENROLLMENTS",
  "STAFF_DEPARTMENT_BRANCH_MISMATCH",
  "STAFF_INACTIVE",
  "STAFF_IS_HOMEROOM",
  "STAFF_NOT_FOUND",
  "STAFF_POSITION_DEPARTMENT_MISMATCH",
  "STUDENT_HAS_ENROLLMENTS",
  "STUDENT_NOT_ENROLLABLE",
  "STUDENT_STATUS_VIA_ENROLLMENT",
  "SUPPORT_ACCESS_ALREADY_REVOKED",
  "SUPPORT_ACCESS_GRANTEE_NOT_PLATFORM",
  "SUPPORT_ACCESS_IMMUTABLE",
  "SUPPORT_ACCESS_SELF_GRANT",
  "TIMETABLE_INVARIANT",
  // Logo write-boundary codes raised by the app itself (phase5/phase5-api).
  "LOGO_TYPE_INVALID",
  "LOGO_SIZE_INVALID",
  "LOGO_PATH_INVALID",
] as const;

describe("chain error codes", () => {
  it("maps every code to its own translation key", () => {
    for (const code of CHAIN_CODES) {
      expect(errorKey({ message: code })).toBe(`errors.${code}`);
    }
  });

  it("has Arabic and English messages for every code", () => {
    for (const code of CHAIN_CODES) {
      expect(ar.errors[code]).toBeTruthy();
      expect(en.errors[code]).toBeTruthy();
    }
  });
});

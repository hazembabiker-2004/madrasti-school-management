/**
 * Official exception list for direct table writes (SUPA-G2-10).
 *
 * The default contract is RPC-only writes: RBAC, platform, attendance,
 * grades, timetable, finance and notifications all write through
 * security-definer RPCs, and several tables (organization_features
 * since 070000, roles/user_roles/overrides/access, activity_logs)
 * have direct insert/update revoked outright.
 *
 * The sites below are the ONLY approved direct `.insert()` / `.update()`
 * table writes in the web app (Expo has none). Each one is constrained
 * by all three database layers, which is why it may stay direct:
 *   1. a column-level grant naming exactly the writable columns,
 *   2. an RLS insert/update policy requiring the manage permission in
 *      the caller's organization/branch scope,
 *   3. guard triggers / check constraints for cross-row invariants
 *      (plan limits, enrollment transitions, capacity, term dates).
 *
 * `src/test/architecture.test.ts` scans the source and fails if a
 * direct write appears that is not listed here, or if a listed site
 * disappears (the list must not go stale). Adding a site requires a
 * Tech Lead decision recorded here with its grant/policy/guard basis;
 * prefer an RPC for anything touching money, permissions, plan
 * entitlements or cross-branch scope.
 */

export interface DirectWriteException {
  /** Source file, repo-relative. */
  file: string;
  /** Table written, or "*" for the typed generic school writer. */
  table: string;
  operation: "insert" | "update" | "delete";
  /** Exported API function performing the write. */
  via: string;
  /** Exact number of call sites this entry approves. */
  sites: number;
  /** Grant + RLS policy + guard basis for staying direct. */
  basis: string;
}

export const DIRECT_WRITE_EXCEPTIONS: readonly DirectWriteException[] = [
  // --- org-api: organization profile and structure ---------------------
  {
    file: "src/lib/org-api.ts",
    table: "organizations",
    operation: "update",
    via: "updateOrganization",
    sites: 1,
    basis:
      "Column grant (profile columns only, no status/plan) + organizations_update RLS (organizations.update); locale/timezone guards in 070000.",
  },
  {
    file: "src/lib/org-api.ts",
    table: "organization_settings",
    operation: "update",
    via: "updateOrganizationSettings",
    sites: 1,
    basis:
      "Column grant (date_format, number_format, week_start, branding) + organization_settings_update RLS.",
  },
  {
    file: "src/lib/org-api.ts",
    table: "branches",
    operation: "insert",
    via: "createBranch",
    sites: 1,
    basis:
      "Column grant + branches_insert RLS (branches.create) + enforce_plan_limits trigger (branch cap).",
  },
  {
    file: "src/lib/org-api.ts",
    table: "branches",
    operation: "update",
    via: "updateBranch",
    sites: 1,
    basis:
      "Column grant (no organization_id) + branches_update RLS (branch scope) + guard_branch trigger.",
  },
  {
    file: "src/lib/org-api.ts",
    table: "departments",
    operation: "insert",
    via: "createDepartment",
    sites: 1,
    basis: "Column grant + departments_insert RLS + cross-tenant branch FK.",
  },
  {
    file: "src/lib/org-api.ts",
    table: "departments",
    operation: "update",
    via: "updateDepartment",
    sites: 1,
    basis: "Column grant + departments_update RLS + guard_department trigger.",
  },
  // --- phase5-api: identifiers, registration codes, branding ----------
  {
    file: "src/lib/phase5-api.ts",
    table: "identifier_schemes",
    operation: "insert",
    via: "createScheme",
    sites: 1,
    basis:
      "Column grant + schemes_insert RLS (registration.manage); sequence issuance itself is the generate_identifier RPC.",
  },
  {
    file: "src/lib/phase5-api.ts",
    table: "identifier_schemes",
    operation: "update",
    via: "updateScheme",
    sites: 1,
    basis: "Column grant (entity_type excluded, immutable after creation) + schemes_update RLS.",
  },
  {
    file: "src/lib/phase5-api.ts",
    table: "registration_codes",
    operation: "insert",
    via: "createRegistrationCode",
    sites: 1,
    basis:
      "Insert-only column grant (no update/delete grant) + registration_codes_insert RLS + registration_code_guard trigger; redemption is the redeem_registration_code RPC (no client calls it yet; since 20261226190000 an invalid code returns an empty set instead of raising REGISTRATION_CODE_INVALID, so the attempt counter commits — any future caller must treat empty as invalid).",
  },
  {
    file: "src/lib/phase5-api.ts",
    table: "organizations",
    operation: "update",
    via: "uploadLogo/removeLogo (logo_path only)",
    sites: 2,
    basis:
      "logo_path is in the organizations column grant + organizations_update RLS + logo_path own-folder check constraint; object writes go through the Storage API under org-assets policies.",
  },
  {
    file: "src/lib/phase5-api.ts",
    table: "organization_settings",
    operation: "update",
    via: "updateBranding (branding only)",
    sites: 1,
    basis: "branding is in the organization_settings column grant + update RLS.",
  },
  // --- school-api: typed generic writer --------------------------------
  // insertRow/updateRow accept only the DirectInsertTable /
  // DirectUpdateTable unions declared in school-api.ts, so the table
  // set below is enforced by the typechecker as well as this list.
  {
    file: "src/lib/school-api.ts",
    table: "*",
    operation: "insert",
    via: "insertRow (academic_years, academic_terms, education_stages, grade_levels, subjects, class_sections, enrollments, student_guardians)",
    sites: 1,
    basis:
      "Per-table column grants + academics/enrollments manage RLS policies + guard triggers (term dates, section capacity, enrollment transitions, plan student limit). Guardian links (FE-G3-08): student_guardians insert/update/delete grants + policies requiring students.manage on the student branch, an active guardian in the same organization and can_manage_guardian scope (110000, BE-G2-05), plus the one-primary unique index; creating a guardian person stays RPC-less and therefore impossible from the client. Students/staff/persons are created only via create_student/create_staff_member RPCs. Known residual: enrollments insert has no RPC yet (SUPA-G2-10 follow-up candidate).",
  },
  {
    file: "src/lib/school-api.ts",
    table: "student_guardians",
    operation: "delete",
    via: "unlinkGuardian",
    sites: 1,
    basis:
      "Delete grant + student_guardians_delete RLS (students.manage on the student branch); unlinking removes only the link row, never the guardian or student person.",
  },
  {
    file: "src/lib/school-api.ts",
    table: "*",
    operation: "update",
    via: "updateRow (DirectInsertTable set plus students, persons, staff_members)",
    sites: 1,
    basis:
      "Per-table column grants (persons limited to full_name/full_name_en/phone since phase 06; students/staff to operational columns) + manage RLS policies + guard triggers (student/staff/enrollment/section).",
  },
];

/**
 * Tables the generic school writer may insert/update. Mirrors the
 * DirectInsertTable / DirectUpdateTable unions in school-api.ts; the
 * architecture guard parses both and fails on any mismatch.
 */
export const DIRECT_INSERT_TABLES = [
  "academic_years",
  "academic_terms",
  "education_stages",
  "grade_levels",
  "subjects",
  "class_sections",
  "enrollments",
  "student_guardians",
] as const;

export const DIRECT_UPDATE_TABLES = [
  ...DIRECT_INSERT_TABLES,
  "students",
  "persons",
  "staff_members",
] as const;

import { stripBidiControls } from "@/lib/notifications";
import { searchArabic } from "@/lib/ux/arabic-search";
import {
  type AcademicYear,
  type ClassSection,
  type Guardian,
  type StudentGuardian,
  type Enrollment,
  YEAR_STATUSES,
  STRUCTURE_STATUSES,
  STAFF_TYPES,
  RELATIONSHIPS,
} from "@/lib/school-types";

export * from "@/lib/school-types";

// Form validation and list helpers for the school core; entity types,
// status constants and lifecycle transitions live in school-types.ts and
// are re-exported above so existing "@/lib/school" imports keep working.

// Mirrors the school code checks: ^[A-Za-z0-9_-]{1,20}$
export const SCHOOL_CODE_RE = /^[A-Za-z0-9_-]{1,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SchoolErrors = Partial<Record<string, string>>;

function nameField(errors: SchoolErrors, key: string, value: string, min = 2, max = 80) {
  // Length is judged on the bidi-stripped name that will be stored
  // (pentest5): controls alone are not a name.
  const v = stripBidiControls(value).trim();
  if (v.length < min || v.length > max) errors[key] = "name";
}

function codeField(errors: SchoolErrors, value: string) {
  if (!SCHOOL_CODE_RE.test(value.trim())) errors["code"] = "code";
}

function optionalEmail(errors: SchoolErrors, key: string, value: string) {
  const v = value.trim();
  if (v && !EMAIL_RE.test(v)) errors[key] = "email";
}

// Mirrors valid_contact() in the corrective migration.
const PHONE_RE = /^\+?[0-9][0-9 ()-]{5,19}$/;
function optionalPhone(errors: SchoolErrors, key: string, value: string) {
  const v = value.trim();
  if (v && !PHONE_RE.test(v)) errors[key] = "phone";
}
function optionalGender(errors: SchoolErrors, value: string) {
  if (value && value !== "male" && value !== "female") errors["gender"] = "status";
}

export type YearInput = {
  name: string;
  code: string;
  startsOn: string;
  endsOn: string;
  status: string;
  isCurrent: boolean;
};

export function validateYear(input: YearInput): SchoolErrors {
  const errors: SchoolErrors = {};
  nameField(errors, "name", input.name);
  codeField(errors, input.code);
  if (!input.startsOn) errors["startsOn"] = "required";
  if (!input.endsOn) errors["endsOn"] = "required";
  if (input.startsOn && input.endsOn && input.endsOn <= input.startsOn)
    errors["endsOn"] = "dateOrder";
  if (!(YEAR_STATUSES as readonly string[]).includes(input.status)) errors["status"] = "status";
  if (input.isCurrent && input.status !== "active") errors["isCurrent"] = "currentNeedsActive";
  return errors;
}

export type TermInput = {
  academicYearId: string;
  name: string;
  code: string;
  startsOn: string;
  endsOn: string;
  status: string;
  sortOrder: string;
};

export function validateTerm(input: TermInput, years: readonly AcademicYear[]): SchoolErrors {
  const errors: SchoolErrors = {};
  nameField(errors, "name", input.name);
  codeField(errors, input.code);
  if (!input.academicYearId) errors["academicYearId"] = "required";
  if (!input.startsOn) errors["startsOn"] = "required";
  if (!input.endsOn) errors["endsOn"] = "required";
  if (input.startsOn && input.endsOn && input.endsOn <= input.startsOn)
    errors["endsOn"] = "dateOrder";
  const year = years.find((y) => y.id === input.academicYearId);
  if (year && input.startsOn && input.endsOn && !errors["endsOn"]) {
    if (input.startsOn < year.starts_on || input.endsOn > year.ends_on)
      errors["startsOn"] = "termOutsideYear";
  }
  if (!(YEAR_STATUSES as readonly string[]).includes(input.status)) errors["status"] = "status";
  // Mirrors the academic_terms sort_order check (integer 0-100); an empty
  // field saves as 0, exactly like saveTerm.
  const sort = Number(input.sortOrder.trim() || "0");
  if (!Number.isInteger(sort) || sort < 0 || sort > 100) errors["sortOrder"] = "sortOrder";
  return errors;
}

export type StructureInput = {
  name: string;
  nameEn: string;
  code: string;
  sortOrder: string;
  status: string;
  stageId: string;
  gradeLevelId: string;
  weeklyPeriods: string;
};

export function validateStructure(input: StructureInput): SchoolErrors {
  const errors: SchoolErrors = {};
  nameField(errors, "name", input.name);
  codeField(errors, input.code);
  if (!(STRUCTURE_STATUSES as readonly string[]).includes(input.status))
    errors["status"] = "status";
  const sort = Number(input.sortOrder || "0");
  if (!Number.isInteger(sort) || sort < 0 || sort > 100) errors["sortOrder"] = "sortOrder";
  if (input.weeklyPeriods.trim()) {
    const periods = Number(input.weeklyPeriods);
    if (!Number.isInteger(periods) || periods < 1 || periods > 40)
      errors["weeklyPeriods"] = "weeklyPeriods";
  }
  return errors;
}

export type SectionInput = {
  branchId: string;
  gradeLevelId: string;
  academicYearId: string;
  homeroomStaffId: string;
  name: string;
  code: string;
  capacity: string;
  status: string;
};

export function validateSection(input: SectionInput): SchoolErrors {
  const errors: SchoolErrors = {};
  nameField(errors, "name", input.name, 1);
  codeField(errors, input.code);
  if (!input.branchId) errors["branchId"] = "required";
  if (!input.gradeLevelId) errors["gradeLevelId"] = "required";
  if (!input.academicYearId) errors["academicYearId"] = "required";
  const capacity = Number(input.capacity);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500)
    errors["capacity"] = "capacity";
  if (!(STRUCTURE_STATUSES as readonly string[]).includes(input.status))
    errors["status"] = "status";
  return errors;
}

export type StudentInput = {
  fullName: string;
  fullNameEn: string;
  branchId: string;
  gender: string;
  dateOfBirth: string;
  nationalId: string;
  phone: string;
  previousSchool: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  relationship: string;
  schemeId: string;
};

export function validateStudent(input: StudentInput, today: string): SchoolErrors {
  const errors: SchoolErrors = {};
  nameField(errors, "fullName", input.fullName, 2, 160);
  if (stripBidiControls(input.fullNameEn).trim().length > 160) errors["fullNameEn"] = "name";
  if (!input.branchId) errors["branchId"] = "required";
  optionalGender(errors, input.gender);
  // Mirrors create_student: birth date within the last 100 years.
  const earliest = `${Number(today.slice(0, 4)) - 100}${today.slice(4)}`;
  if (input.dateOfBirth && (input.dateOfBirth > today || input.dateOfBirth < earliest))
    errors["dateOfBirth"] = "birthDate";
  optionalPhone(errors, "phone", input.phone);
  if (input.nationalId.trim().length > 32) errors["nationalId"] = "tooLong";
  if (input.previousSchool.trim().length > 160) errors["previousSchool"] = "tooLong";
  optionalEmail(errors, "guardianEmail", input.guardianEmail);
  optionalPhone(errors, "guardianPhone", input.guardianPhone);
  if (
    stripBidiControls(input.guardianName).trim() &&
    stripBidiControls(input.guardianName).trim().length < 2
  )
    errors["guardianName"] = "name";
  // Guardian contact without a guardian name is silently dropped by
  // create_student (the guardian row is only created for a name), so
  // refuse it here instead of losing the phone/email without a word.
  if (
    !stripBidiControls(input.guardianName).trim() &&
    (input.guardianPhone.trim() || input.guardianEmail.trim())
  )
    errors["guardianName"] = "guardianNameRequired";
  if (!(RELATIONSHIPS as readonly string[]).includes(input.relationship))
    errors["relationship"] = "status";
  return errors;
}

export type StaffInput = {
  fullName: string;
  fullNameEn: string;
  branchId: string;
  departmentId: string;
  staffType: string;
  gender: string;
  phone: string;
  email: string;
  hireDate: string;
  qualification: string;
  specialization: string;
  schemeId: string;
};

export function validateStaff(
  input: StaffInput,
  today: string = new Date().toISOString().slice(0, 10),
): SchoolErrors {
  const errors: SchoolErrors = {};
  nameField(errors, "fullName", input.fullName, 2, 160);
  if (stripBidiControls(input.fullNameEn).trim().length > 160) errors["fullNameEn"] = "name";
  optionalEmail(errors, "email", input.email);
  optionalPhone(errors, "phone", input.phone);
  optionalGender(errors, input.gender);
  if (!(STAFF_TYPES as readonly string[]).includes(input.staffType)) errors["staffType"] = "status";
  // Mirrors create_staff_member: hire date at most 30 days ahead and
  // within the last 60 years.
  if (input.hireDate) {
    const latest = new Date(`${today}T00:00:00Z`);
    latest.setUTCDate(latest.getUTCDate() + 30);
    const earliest = `${Number(today.slice(0, 4)) - 60}${today.slice(4)}`;
    if (input.hireDate > latest.toISOString().slice(0, 10) || input.hireDate < earliest)
      errors["hireDate"] = "hireDate";
  }
  if (input.qualification.trim().length > 160) errors["qualification"] = "tooLong";
  if (input.specialization.trim().length > 160) errors["specialization"] = "tooLong";
  return errors;
}

export type EnrollmentInput = {
  studentId: string;
  academicYearId: string;
  academicTermId: string;
  classSectionId: string;
  status: string;
  notes: string;
};

export function validateEnrollment(
  input: EnrollmentInput,
  sections: readonly ClassSection[],
): SchoolErrors {
  const errors: SchoolErrors = {};
  if (!input.studentId) errors["studentId"] = "required";
  if (!input.academicYearId) errors["academicYearId"] = "required";
  if (!["applied", "accepted", "waitlisted"].includes(input.status)) errors["status"] = "status";
  const section = sections.find((s) => s.id === input.classSectionId);
  if (input.classSectionId && section && section.academic_year_id !== input.academicYearId)
    errors["classSectionId"] = "sectionMismatch";
  return errors;
}

export type GuardianLinkInput = {
  guardianId: string;
  relationship: string;
  isPrimary: boolean;
  canPickup: boolean;
  livesWith: boolean;
};

export function validateGuardianLink(input: GuardianLinkInput): SchoolErrors {
  const errors: SchoolErrors = {};
  if (!input.guardianId) errors["guardianId"] = "required";
  if (!(RELATIONSHIPS as readonly string[]).includes(input.relationship))
    errors["relationship"] = "status";
  return errors;
}

/** Active guardians not already linked to this student (link-existing picker). */
export function guardianLinkCandidates(
  guardians: readonly Guardian[],
  links: readonly StudentGuardian[],
  studentId: string,
): Guardian[] {
  const linked = new Set(links.filter((l) => l.student_id === studentId).map((l) => l.guardian_id));
  return guardians.filter((g) => g.status === "active" && !linked.has(g.id));
}

/**
 * Primary links that must be cleared before another link becomes primary:
 * student_guardians_one_primary_idx allows one primary per student, so the
 * interface clears the old primary first instead of failing on the index.
 */
export function primaryLinksToClear(
  links: readonly StudentGuardian[],
  studentId: string,
  exceptLinkId: string | null,
): StudentGuardian[] {
  return links.filter((l) => l.student_id === studentId && l.is_primary && l.id !== exceptLinkId);
}

/**
 * Why an enrollment may not move to enrolled with the chosen section, as a
 * school.validation key, or null when it may. A student is never enrolled
 * without a section: the section must exist, be active, belong to the
 * enrollment's year and branch, and still have a free seat (mirrors
 * guard_enrollment's section checks).
 */
export function enrolledSectionError(
  enrollment: Pick<Enrollment, "academic_year_id" | "branch_id" | "class_section_id">,
  chosenSectionId: string,
  sections: readonly ClassSection[],
  enrollments: readonly Enrollment[],
): string | null {
  const sectionId = chosenSectionId || enrollment.class_section_id || "";
  if (!sectionId) return "sectionRequired";
  const section = sections.find((s) => s.id === sectionId);
  if (!section) return "sectionRequired";
  if (section.academic_year_id !== enrollment.academic_year_id) return "sectionMismatch";
  if (section.branch_id !== enrollment.branch_id) return "sectionBranchMismatch";
  if (section.status !== "active") return "sectionInactive";
  if (sectionSeats(section, enrollments) <= 0) return "sectionFull";
  return null;
}

/** Sections the enrolled-transition picker may offer for this enrollment. */
export function enrolledSectionOptions(
  enrollment: Pick<Enrollment, "academic_year_id" | "branch_id">,
  sections: readonly ClassSection[],
  enrollments: readonly Enrollment[],
): ClassSection[] {
  return sections.filter(
    (s) =>
      s.status === "active" &&
      s.academic_year_id === enrollment.academic_year_id &&
      s.branch_id === enrollment.branch_id &&
      sectionSeats(s, enrollments) > 0,
  );
}

/**
 * Forgiving Arabic search across the given text fields plus
 * status/branch filters (UX wave): «احمد» finds «أحمد» and «فاطمه»
 * finds «فاطمة», ranked so the tightest name match comes first. An
 * empty query keeps the original order.
 */
export function filterRows<T extends { status: string }>(
  rows: readonly T[],
  query: string,
  status: string,
  texts: (row: T) => (string | null | undefined)[],
  branchId?: (row: T) => string | null | undefined,
  branch = "all",
): T[] {
  const filtered = rows.filter((row) => {
    if (status !== "all" && row.status !== status) return false;
    if (branch !== "all" && branchId && branchId(row) !== branch) return false;
    return true;
  });
  return searchArabic(filtered, query, texts, { emptyQuery: "all" }).map((result) => result.item);
}

export function paginate<T>(rows: readonly T[], page: number, pageSize: number) {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pages);
  return { pages, safePage, pageRows: rows.slice((safePage - 1) * pageSize, safePage * pageSize) };
}

/** Sections that still have a free seat, for the enrollment form. */
export function sectionSeats(section: ClassSection, enrollments: readonly Enrollment[]): number {
  const taken = enrollments.filter(
    (e) => e.class_section_id === section.id && e.status === "enrolled",
  ).length;
  return Math.max(0, section.capacity - taken);
}

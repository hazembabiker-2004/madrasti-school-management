// Pure school-core logic (phase 07). Permission keys, column grants, RLS
// policies and lifecycle rules come from the phase-07 migration; the
// database stays the authority and these helpers only decide what the
// interface shows and validate forms before they reach it.

export const SCHOOL_PERMS = {
  academicsView: "academics.view",
  academicsManage: "academics.manage",
  studentsView: "students.view",
  studentsManage: "students.manage",
  staffView: "staff.view",
  staffManage: "staff.manage",
  enrollmentsView: "enrollments.view",
  enrollmentsManage: "enrollments.manage",
} as const;

export type AcademicYear = {
  id: string;
  organization_id: string;
  name: string;
  code: string;
  starts_on: string;
  ends_on: string;
  status: string;
  is_current: boolean;
  created_at: string;
};

export type AcademicTerm = {
  id: string;
  organization_id: string;
  academic_year_id: string;
  name: string;
  code: string;
  starts_on: string;
  ends_on: string;
  status: string;
  sort_order: number;
  created_at: string;
};

export type EducationStage = {
  id: string;
  organization_id: string;
  name: string;
  name_en: string | null;
  code: string;
  sort_order: number;
  status: string;
  created_at: string;
};

export type GradeLevel = {
  id: string;
  organization_id: string;
  stage_id: string | null;
  name: string;
  name_en: string | null;
  code: string;
  sort_order: number;
  status: string;
  created_at: string;
};

export type Subject = {
  id: string;
  organization_id: string;
  stage_id: string | null;
  grade_level_id: string | null;
  name: string;
  name_en: string | null;
  code: string;
  weekly_periods: number | null;
  status: string;
  created_at: string;
};

export type ClassSection = {
  id: string;
  organization_id: string;
  branch_id: string;
  grade_level_id: string;
  academic_year_id: string;
  homeroom_staff_id: string | null;
  name: string;
  code: string;
  capacity: number;
  status: string;
  created_at: string;
};

export type SchoolPerson = {
  id: string;
  organization_id: string;
  full_name: string;
  full_name_en: string | null;
  // PII columns (email, gender, date_of_birth, national_id) are not
  // readable through the API (phase-06 column grants); they are only
  // written at creation time through the trusted RPCs.
  phone: string | null;
  status: string;
};

export type Student = {
  id: string;
  organization_id: string;
  person_id: string;
  branch_id: string;
  status: string;
  admission_date: string | null;
  previous_school: string | null;
  notes: string | null;
  created_at: string;
};

export type Guardian = {
  id: string;
  organization_id: string;
  person_id: string;
  occupation: string | null;
  address: string | null;
  status: string;
};

export type StudentGuardian = {
  id: string;
  organization_id: string;
  student_id: string;
  guardian_id: string;
  relationship: string;
  is_primary: boolean;
  can_pickup: boolean;
  lives_with: boolean;
};

export type StaffMember = {
  id: string;
  organization_id: string;
  person_id: string;
  branch_id: string | null;
  department_id: string | null;
  position_id: string | null;
  staff_type: string;
  status: string;
  hire_date: string | null;
  qualification: string | null;
  specialization: string | null;
  created_at: string;
};

export type Enrollment = {
  id: string;
  organization_id: string;
  student_id: string;
  academic_year_id: string;
  academic_term_id: string | null;
  class_section_id: string | null;
  branch_id: string;
  status: string;
  applied_at: string;
  decided_at: string | null;
  enrolled_at: string | null;
  notes: string | null;
  created_at: string;
};

export const YEAR_STATUSES = ["planned", "active", "closed", "archived"] as const;
export const STRUCTURE_STATUSES = ["active", "inactive", "archived"] as const;
export const STUDENT_STATUSES = [
  "applicant",
  "enrolled",
  "suspended",
  "graduated",
  "withdrawn",
  "archived",
] as const;
export const STAFF_STATUSES = ["active", "on_leave", "suspended", "archived"] as const;
export const STAFF_TYPES = ["teacher", "employee", "administrator", "other"] as const;
export const ENROLLMENT_STATUSES = [
  "applied",
  "accepted",
  "enrolled",
  "waitlisted",
  "rejected",
  "withdrawn",
  "completed",
] as const;
export const RELATIONSHIPS = [
  "father",
  "mother",
  "brother",
  "sister",
  "grandfather",
  "grandmother",
  "uncle",
  "aunt",
  "other",
] as const;

/** Mirrors guard_enrollment() in the phase-07 migration. */
export const ENROLLMENT_TRANSITIONS: Record<string, readonly string[]> = {
  applied: ["accepted", "waitlisted", "rejected", "withdrawn"],
  waitlisted: ["accepted", "rejected", "withdrawn"],
  accepted: ["enrolled", "waitlisted", "rejected", "withdrawn"],
  enrolled: ["withdrawn", "completed"],
  rejected: [],
  withdrawn: [],
  completed: [],
};

export function enrollmentTransitions(status: string): readonly string[] {
  return ENROLLMENT_TRANSITIONS[status] ?? [];
}

type BadgeVariant = "default" | "secondary" | "destructive" | "outline";

export function schoolStatusVariant(status: string): BadgeVariant {
  if (["active", "enrolled", "accepted"].includes(status)) return "default";
  if (["rejected", "suspended"].includes(status)) return "destructive";
  if (["planned", "applied", "waitlisted", "applicant", "on_leave", "inactive"].includes(status))
    return "outline";
  return "secondary";
}

import { queryOptions } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";
import type {
  AcademicTerm,
  AcademicYear,
  ClassSection,
  EducationStage,
  Enrollment,
  EnrollmentInput,
  GradeLevel,
  Guardian,
  SchoolPerson,
  SectionInput,
  StaffInput,
  StaffMember,
  StructureInput,
  Student,
  StudentGuardian,
  StudentInput,
  Subject,
  TermInput,
  YearInput,
} from "@/lib/school";
import { unwrap } from "@/lib/session";

// The generated Database type predates the phase-07 tables; row shapes are
// declared in lib/school.ts and the database (RLS + grants) stays authority.
const db = supabase as unknown as SupabaseClient;

function expectRow<T>(rows: T[] | null): T {
  if (!rows || rows.length === 0) throw new Error("FORBIDDEN");
  return rows[0] as T;
}

async function list<T>(table: string, orgId: string, order = "created_at"): Promise<T[]> {
  return unwrap(
    await db.from(table).select("*").eq("organization_id", orgId).order(order, { ascending: true }),
  ) as T[];
}

function schoolOptions<T>(orgId: string, key: string, table: string, order?: string) {
  return queryOptions({
    queryKey: ["org", orgId, "school", key],
    queryFn: () => list<T>(table, orgId, order),
    staleTime: 30_000,
  });
}

export const yearsOptions = (orgId: string) =>
  schoolOptions<AcademicYear>(orgId, "years", "academic_years", "starts_on");
export const termsOptions = (orgId: string) =>
  schoolOptions<AcademicTerm>(orgId, "terms", "academic_terms", "sort_order");
export const stagesOptions = (orgId: string) =>
  schoolOptions<EducationStage>(orgId, "stages", "education_stages", "sort_order");
export const gradesOptions = (orgId: string) =>
  schoolOptions<GradeLevel>(orgId, "grades", "grade_levels", "sort_order");
export const subjectsOptions = (orgId: string) =>
  schoolOptions<Subject>(orgId, "subjects", "subjects", "name");
export const sectionsOptions = (orgId: string) =>
  schoolOptions<ClassSection>(orgId, "sections", "class_sections", "code");
export const studentsOptions = (orgId: string) =>
  schoolOptions<Student>(orgId, "students", "students");
export const guardiansOptions = (orgId: string) =>
  schoolOptions<Guardian>(orgId, "guardians", "guardians");
export const studentGuardiansOptions = (orgId: string) =>
  schoolOptions<StudentGuardian>(orgId, "studentGuardians", "student_guardians");
export const staffOptions = (orgId: string) =>
  schoolOptions<StaffMember>(orgId, "staff", "staff_members");
export const enrollmentsOptions = (orgId: string) =>
  schoolOptions<Enrollment>(orgId, "enrollments", "enrollments");

export function schoolPersonsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "school", "persons"],
    queryFn: async () =>
      unwrap(
        await db
          .from("persons")
          .select(
            "id,organization_id,full_name,full_name_en,email,phone,gender,date_of_birth,national_id,status",
          )
          .eq("organization_id", orgId),
      ) as SchoolPerson[],
    staleTime: 30_000,
  });
}

/** Latest issued registration number per person, for list display. */
export function personIdentifiersOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "school", "identifiers"],
    queryFn: async () => {
      const rows = unwrap(
        await db
          .from("issued_identifiers")
          .select("person_id,identifier,issued_at")
          .eq("organization_id", orgId)
          .not("person_id", "is", null)
          .order("issued_at", { ascending: false }),
      ) as { person_id: string; identifier: string }[];
      const byPerson = new Map<string, string>();
      for (const row of rows)
        if (!byPerson.has(row.person_id)) byPerson.set(row.person_id, row.identifier);
      return byPerson;
    },
    staleTime: 30_000,
  });
}

const orNull = (value: string) => value.trim() || null;

async function insertRow<T>(table: string, values: Record<string, unknown>): Promise<T> {
  return unwrap(await db.from(table).insert(values).select("*").single()) as T;
}

async function updateRow<T>(
  table: string,
  id: string,
  values: Record<string, unknown>,
): Promise<T> {
  const rows = unwrap(await db.from(table).update(values).eq("id", id).select("*")) as T[];
  return expectRow(rows);
}

export function saveYear(orgId: string, userId: string, id: string | null, input: YearInput) {
  const values = {
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    starts_on: input.startsOn,
    ends_on: input.endsOn,
    status: input.status,
    is_current: input.isCurrent,
  };
  return id
    ? updateRow<AcademicYear>("academic_years", id, values)
    : insertRow<AcademicYear>("academic_years", {
        organization_id: orgId,
        created_by: userId,
        ...values,
      });
}

export function saveTerm(orgId: string, userId: string, id: string | null, input: TermInput) {
  const values = {
    academic_year_id: input.academicYearId,
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    starts_on: input.startsOn,
    ends_on: input.endsOn,
    status: input.status,
    sort_order: Number(input.sortOrder || "0"),
  };
  return id
    ? updateRow<AcademicTerm>("academic_terms", id, values)
    : insertRow<AcademicTerm>("academic_terms", {
        organization_id: orgId,
        created_by: userId,
        ...values,
      });
}

export type StructureTable = "education_stages" | "grade_levels" | "subjects";

export function saveStructure(
  table: StructureTable,
  orgId: string,
  userId: string,
  id: string | null,
  input: StructureInput,
) {
  const values: Record<string, unknown> = {
    name: input.name.trim(),
    name_en: orNull(input.nameEn),
    code: input.code.trim().toUpperCase(),
    status: input.status,
  };
  if (table !== "subjects") values["sort_order"] = Number(input.sortOrder || "0");
  if (table !== "education_stages") values["stage_id"] = input.stageId || null;
  if (table === "subjects") {
    values["grade_level_id"] = input.gradeLevelId || null;
    values["weekly_periods"] = input.weeklyPeriods.trim() ? Number(input.weeklyPeriods) : null;
  }
  return id
    ? updateRow(table, id, values)
    : insertRow(table, { organization_id: orgId, created_by: userId, ...values });
}

export function saveSection(orgId: string, userId: string, id: string | null, input: SectionInput) {
  const values = {
    branch_id: input.branchId,
    grade_level_id: input.gradeLevelId,
    academic_year_id: input.academicYearId,
    homeroom_staff_id: input.homeroomStaffId || null,
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    capacity: Number(input.capacity),
    status: input.status,
  };
  return id
    ? updateRow<ClassSection>("class_sections", id, values)
    : insertRow<ClassSection>("class_sections", {
        organization_id: orgId,
        created_by: userId,
        ...values,
      });
}

export async function setStructureStatus(table: string, id: string, status: string) {
  return updateRow(table, id, { status });
}

export async function createStudent(orgId: string, input: StudentInput): Promise<string> {
  return unwrap(
    await db.rpc("create_student", {
      _org: orgId,
      _branch: input.branchId,
      _full_name: input.fullName.trim(),
      _full_name_en: orNull(input.fullNameEn),
      _gender: input.gender || null,
      _date_of_birth: input.dateOfBirth || null,
      _national_id: orNull(input.nationalId),
      _phone: orNull(input.phone),
      _previous_school: orNull(input.previousSchool),
      _guardian_name: orNull(input.guardianName),
      _guardian_phone: orNull(input.guardianPhone),
      _guardian_email: orNull(input.guardianEmail)?.toLowerCase() ?? null,
      _relationship: input.relationship,
      _scheme: input.schemeId || null,
    }),
  ) as string;
}

export async function updateStudentRecord(
  student: Student,
  values: { branchId: string; status: string; previousSchool: string; notes: string },
) {
  return updateRow<Student>("students", student.id, {
    branch_id: values.branchId,
    status: values.status,
    previous_school: orNull(values.previousSchool),
    notes: orNull(values.notes),
  });
}

export async function updatePerson(
  personId: string,
  values: {
    fullName: string;
    fullNameEn: string;
    phone: string;
    gender: string;
    dateOfBirth?: string;
    nationalId?: string;
  },
) {
  const row: Record<string, unknown> = {
    full_name: values.fullName.trim(),
    full_name_en: orNull(values.fullNameEn),
    phone: orNull(values.phone),
    gender: values.gender || null,
  };
  if (values.dateOfBirth !== undefined) row["date_of_birth"] = values.dateOfBirth || null;
  if (values.nationalId !== undefined) row["national_id"] = orNull(values.nationalId);
  return updateRow<SchoolPerson>("persons", personId, row);
}

export async function createStaff(orgId: string, input: StaffInput): Promise<string> {
  return unwrap(
    await db.rpc("create_staff_member", {
      _org: orgId,
      _branch: input.branchId || null,
      _full_name: input.fullName.trim(),
      _full_name_en: orNull(input.fullNameEn),
      _staff_type: input.staffType,
      _department: input.departmentId || null,
      _position: null,
      _phone: orNull(input.phone),
      _email: orNull(input.email)?.toLowerCase() ?? null,
      _gender: input.gender || null,
      _hire_date: input.hireDate || null,
      _qualification: orNull(input.qualification),
      _specialization: orNull(input.specialization),
      _scheme: input.schemeId || null,
    }),
  ) as string;
}

export async function updateStaffRecord(
  staff: StaffMember,
  values: {
    branchId: string;
    departmentId: string;
    staffType: string;
    status: string;
    hireDate: string;
    qualification: string;
    specialization: string;
  },
) {
  return updateRow<StaffMember>("staff_members", staff.id, {
    branch_id: values.branchId || null,
    department_id: values.departmentId || null,
    staff_type: values.staffType,
    status: values.status,
    hire_date: values.hireDate || null,
    qualification: orNull(values.qualification),
    specialization: orNull(values.specialization),
  });
}

/** Issue a registration number for an existing student/staff person. */
export async function issueIdentifier(schemeId: string, branchId: string | null, personId: string) {
  return unwrap(
    await db.rpc("generate_identifier", {
      _scheme: schemeId,
      _branch: branchId,
      _department: null,
      _person: personId,
    }),
  ) as string;
}

export function createEnrollment(
  orgId: string,
  userId: string,
  branchId: string,
  input: EnrollmentInput,
) {
  return insertRow<Enrollment>("enrollments", {
    organization_id: orgId,
    created_by: userId,
    student_id: input.studentId,
    academic_year_id: input.academicYearId,
    academic_term_id: input.academicTermId || null,
    class_section_id: input.classSectionId || null,
    branch_id: branchId,
    status: input.status,
    notes: orNull(input.notes),
  });
}

export function setEnrollmentStatus(id: string, status: string, classSectionId?: string) {
  const values: Record<string, unknown> = { status };
  if (classSectionId !== undefined) values["class_section_id"] = classSectionId || null;
  return updateRow<Enrollment>("enrollments", id, values);
}

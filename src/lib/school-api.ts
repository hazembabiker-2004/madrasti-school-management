import { queryOptions } from "@tanstack/react-query";

import { db, type PhaseTable } from "@/lib/phase-db";
import type {
  AcademicTerm,
  AcademicYear,
  ClassSection,
  EducationStage,
  Enrollment,
  EnrollmentInput,
  GradeLevel,
  Guardian,
  GuardianLinkInput,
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
import { stripBidiControls } from "@/lib/notifications";
import { offlineRead, READ_TTL_MS } from "@/lib/offline";
import { fetchAllRows } from "@/lib/pagination";
import { primaryLinksToClear } from "@/lib/school";
import { unwrap } from "@/lib/session";

export * from "@/lib/school-persons-api";

// Explicit column lists instead of a star select, so a sensitive column
// added to a school table later (or an actor id the interface never
// shows) is never shipped to the browser by default. Each list is
// exactly the row shape declared in lib/school.ts.
const SCHOOL_COLUMNS: Partial<Record<PhaseTable, string>> = {
  academic_years: "id,organization_id,name,code,starts_on,ends_on,status,is_current,created_at",
  academic_terms:
    "id,organization_id,academic_year_id,name,code,starts_on,ends_on,status,sort_order,created_at",
  education_stages: "id,organization_id,name,name_en,code,sort_order,status,created_at",
  grade_levels: "id,organization_id,stage_id,name,name_en,code,sort_order,status,created_at",
  subjects:
    "id,organization_id,stage_id,grade_level_id,name,name_en,code,weekly_periods,status,created_at",
  class_sections:
    "id,organization_id,branch_id,grade_level_id,academic_year_id,homeroom_staff_id,name,code,capacity,status,created_at",
  students:
    "id,organization_id,person_id,branch_id,status,admission_date,previous_school,notes,created_at",
  guardians: "id,organization_id,person_id,occupation,address,status",
  student_guardians:
    "id,organization_id,student_id,guardian_id,relationship,is_primary,can_pickup,lives_with",
  staff_members:
    "id,organization_id,person_id,branch_id,department_id,position_id,staff_type,status,hire_date,qualification,specialization,created_at",
  enrollments:
    "id,organization_id,student_id,academic_year_id,academic_term_id,class_section_id,branch_id,status,applied_at,decided_at,enrolled_at,notes,created_at",
  persons: "id,organization_id,full_name,full_name_en,phone,status",
};

function columnsFor(table: PhaseTable): string {
  const columns = SCHOOL_COLUMNS[table];
  if (!columns) throw new Error(`No explicit column list for ${table}`);
  return columns;
}

function expectRow<T>(rows: T[] | null): T {
  if (!rows || rows.length === 0) throw new Error("FORBIDDEN");
  return rows[0] as T;
}

async function list<T>(table: PhaseTable, orgId: string, order = "created_at"): Promise<T[]> {
  // The column list is chosen per table at runtime, so the builder
  // cannot infer T; SCHOOL_COLUMNS above is the contract that the
  // selected columns are exactly T's shape.
  return fetchAllRows<T>(async (from, to) => {
    const result = await db
      .from(table)
      .select(columnsFor(table))
      .eq("organization_id", orgId)
      .order(order, { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    return { data: result.data as T[] | null, error: result.error };
  });
}

/**
 * Lists cached on-device for offline field work (attendance roster,
 * timetable, grades): structure and roster rows the signed-in person
 * already sees. Guardian contact rows are deliberately excluded —
 * addresses/phones do not rest on the device. Free-text notes on
 * student/enrollment rows are stripped from the cached copy only.
 */
const OFFLINE_SCHOOL_KEYS = new Set([
  "years",
  "terms",
  "stages",
  "grades",
  "subjects",
  "sections",
  "students",
  "staff",
  "enrollments",
]);

function stripNotes<T>(rows: T[]): T[] {
  return rows.map((row) => {
    if (!row || typeof row !== "object") return row;
    // Free-text notes and previous-school history do not rest here.
    let next = row;
    if ("notes" in next) next = { ...next, notes: null };
    if ("previous_school" in next) next = { ...next, previous_school: null };
    return next;
  });
}

function schoolOptions<T>(orgId: string, key: string, table: PhaseTable, order?: string) {
  return queryOptions({
    queryKey: ["org", orgId, "school", key],
    queryFn: () =>
      OFFLINE_SCHOOL_KEYS.has(key)
        ? offlineRead(
            orgId,
            `school:${key}`,
            READ_TTL_MS.attendance,
            () => list<T>(table, orgId, order),
            stripNotes,
          )
        : list<T>(table, orgId, order),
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

const orNull = (value: string) => value.trim() || null;
// Person names never carry bidi controls into storage (pentest5):
// a stored override/isolate would visually reorder the name in
// every list, report and printed sheet that renders it.
const cleanPersonName = (value: string) => stripBidiControls(value).trim();
const orNullPersonName = (value: string) => cleanPersonName(value) || null;

/**
 * Direct-write exception tables (see direct-write-exceptions.ts,
 * SUPA-G2-10): the generic writer accepts only these unions, never an
 * arbitrary PhaseTable, so a new direct-write table is a type error
 * until the exception list and its grant/policy/guard basis are updated.
 */
export type DirectInsertTable =
  | "academic_years"
  | "academic_terms"
  | "education_stages"
  | "grade_levels"
  | "subjects"
  | "class_sections"
  | "enrollments"
  | "student_guardians";
export type DirectUpdateTable = DirectInsertTable | "students" | "persons" | "staff_members";

async function insertRow<T>(table: DirectInsertTable, values: Record<string, unknown>): Promise<T> {
  return unwrap(await db.from(table).insert(values).select(columnsFor(table)).single()) as T;
}

async function updateRow<T>(
  table: DirectUpdateTable,
  id: string,
  values: Record<string, unknown>,
): Promise<T> {
  const rows = unwrap(
    await db.from(table).update(values).eq("id", id).select(columnsFor(table)),
  ) as T[];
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

export async function setStructureStatus(table: DirectInsertTable, id: string, status: string) {
  return updateRow(table, id, { status });
}

export async function createStudent(orgId: string, input: StudentInput): Promise<string> {
  return unwrap(
    await db.rpc("create_student", {
      _org: orgId,
      _branch: input.branchId,
      _full_name: cleanPersonName(input.fullName),
      _full_name_en: orNullPersonName(input.fullNameEn),
      _gender: input.gender || null,
      _date_of_birth: input.dateOfBirth || null,
      _national_id: orNull(input.nationalId),
      _phone: orNull(input.phone),
      _previous_school: orNull(input.previousSchool),
      _guardian_name: orNullPersonName(input.guardianName),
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
  values: { fullName: string; fullNameEn: string; phone: string },
) {
  // Only the phase-06 granted columns are updatable through the API.
  return updateRow<SchoolPerson>("persons", personId, {
    full_name: cleanPersonName(values.fullName),
    full_name_en: orNullPersonName(values.fullNameEn),
    phone: orNull(values.phone),
  });
}

export async function createStaff(orgId: string, input: StaffInput): Promise<string> {
  return unwrap(
    await db.rpc("create_staff_member", {
      _org: orgId,
      _branch: input.branchId || null,
      _full_name: cleanPersonName(input.fullName),
      _full_name_en: orNullPersonName(input.fullNameEn),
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

// Guardian links after creation, within the current grants/RLS only:
// student_guardians insert/update/delete are granted to authenticated and
// policied by students.manage on the student's branch. Creating a brand-new
// guardian person has no grant and no RPC, so only existing guardians link.
async function clearOtherPrimaries(
  links: readonly StudentGuardian[],
  studentId: string,
  exceptLinkId: string | null,
) {
  for (const link of primaryLinksToClear(links, studentId, exceptLinkId))
    await updateRow<StudentGuardian>("student_guardians", link.id, { is_primary: false });
}

export async function linkGuardian(
  orgId: string,
  userId: string,
  studentId: string,
  input: GuardianLinkInput,
  links: readonly StudentGuardian[],
) {
  if (input.isPrimary) await clearOtherPrimaries(links, studentId, null);
  return insertRow<StudentGuardian>("student_guardians", {
    organization_id: orgId,
    created_by: userId,
    student_id: studentId,
    guardian_id: input.guardianId,
    relationship: input.relationship,
    is_primary: input.isPrimary,
    can_pickup: input.canPickup,
    lives_with: input.livesWith,
  });
}

export async function updateGuardianLink(
  link: StudentGuardian,
  input: GuardianLinkInput,
  links: readonly StudentGuardian[],
) {
  if (input.isPrimary) await clearOtherPrimaries(links, link.student_id, link.id);
  return updateRow<StudentGuardian>("student_guardians", link.id, {
    relationship: input.relationship,
    is_primary: input.isPrimary,
    can_pickup: input.canPickup,
    lives_with: input.livesWith,
  });
}

export async function unlinkGuardian(linkId: string) {
  const rows = unwrap(
    await db
      .from("student_guardians")
      .delete()
      .eq("id", linkId)
      .select(columnsFor("student_guardians")),
  ) as StudentGuardian[];
  return expectRow(rows);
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

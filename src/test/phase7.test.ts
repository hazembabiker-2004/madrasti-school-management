import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import {
  enrollmentTransitions,
  filterRows,
  paginate,
  sectionSeats,
  validateEnrollment,
  validateSection,
  validateStudent,
  validateTerm,
  validateYear,
  type AcademicYear,
  type ClassSection,
  type Enrollment,
} from "@/lib/school";

const year: AcademicYear = {
  id: "y1",
  organization_id: "o1",
  name: "2026-2027",
  code: "2026-2027",
  starts_on: "2026-09-01",
  ends_on: "2027-06-30",
  status: "active",
  is_current: true,
  created_at: "",
};

const section: ClassSection = {
  id: "s1",
  organization_id: "o1",
  branch_id: "b1",
  grade_level_id: "g1",
  academic_year_id: "y1",
  homeroom_staff_id: null,
  name: "أ",
  code: "A",
  capacity: 2,
  status: "active",
  created_at: "",
};

describe("school core validation", () => {
  it("rejects inverted year dates and a non-active current year", () => {
    const errors = validateYear({
      name: "عام",
      code: "2026",
      startsOn: "2027-01-01",
      endsOn: "2026-01-01",
      status: "planned",
      isCurrent: true,
    });
    expect(errors["endsOn"]).toBe("dateOrder");
    expect(errors["isCurrent"]).toBe("currentNeedsActive");
  });

  it("rejects a term outside its academic year", () => {
    const errors = validateTerm(
      {
        academicYearId: "y1",
        name: "فصل",
        code: "T1",
        startsOn: "2027-07-01",
        endsOn: "2027-08-01",
        status: "planned",
        sortOrder: "1",
      },
      [year],
    );
    expect(errors["startsOn"]).toBe("termOutsideYear");
  });

  it("validates section capacity bounds", () => {
    const base = {
      branchId: "b1",
      gradeLevelId: "g1",
      academicYearId: "y1",
      homeroomStaffId: "",
      name: "أ",
      code: "A",
      status: "active",
    };
    expect(validateSection({ ...base, capacity: "0" })["capacity"]).toBe("capacity");
    expect(validateSection({ ...base, capacity: "40" })).toEqual({});
  });

  it("rejects a future birth date and a bad guardian email", () => {
    const errors = validateStudent(
      {
        fullName: "طالب",
        fullNameEn: "",
        branchId: "b1",
        gender: "",
        dateOfBirth: "2999-01-01",
        nationalId: "",
        phone: "",
        previousSchool: "",
        guardianName: "ولي",
        guardianPhone: "",
        guardianEmail: "not-an-email",
        relationship: "father",
        schemeId: "",
      },
      "2026-12-24",
    );
    expect(errors["dateOfBirth"]).toBe("birthDate");
    expect(errors["guardianEmail"]).toBe("email");
  });

  it("rejects a section from another academic year", () => {
    const errors = validateEnrollment(
      {
        studentId: "st1",
        academicYearId: "y2",
        academicTermId: "",
        classSectionId: "s1",
        status: "applied",
        notes: "",
      },
      [section],
    );
    expect(errors["classSectionId"]).toBe("sectionMismatch");
  });
});

describe("enrollment lifecycle", () => {
  it("mirrors the database transition map", () => {
    expect(enrollmentTransitions("applied")).toContain("accepted");
    expect(enrollmentTransitions("applied")).not.toContain("enrolled");
    expect(enrollmentTransitions("accepted")).toContain("enrolled");
    expect(enrollmentTransitions("enrolled")).toEqual(["withdrawn", "completed"]);
    expect(enrollmentTransitions("rejected")).toEqual([]);
  });

  it("counts free seats from enrolled rows only", () => {
    const rows = [
      { class_section_id: "s1", status: "enrolled" },
      { class_section_id: "s1", status: "accepted" },
      { class_section_id: "s2", status: "enrolled" },
    ] as Enrollment[];
    expect(sectionSeats(section, rows)).toBe(1);
  });
});

describe("list helpers", () => {
  it("filters by search, status and branch", () => {
    const rows = [
      { id: "1", status: "enrolled", branch_id: "b1", name: "أحمد" },
      { id: "2", status: "applicant", branch_id: "b1", name: "أحمد الثاني" },
      { id: "3", status: "enrolled", branch_id: "b2", name: "سارة" },
    ];
    const out = filterRows(
      rows,
      "أحمد",
      "enrolled",
      (r) => [r.name],
      (r) => r.branch_id,
      "b1",
    );
    expect(out.map((r) => r.id)).toEqual(["1"]);
  });

  it("clamps pagination to the last page", () => {
    const { pages, safePage, pageRows } = paginate([1, 2, 3], 9, 2);
    expect(pages).toBe(2);
    expect(safePage).toBe(2);
    expect(pageRows).toEqual([3]);
  });
});

describe("school error keys", () => {
  it("maps phase-07 database errors", () => {
    expect(errorKey({ message: "LIMIT_STUDENTS_REACHED" })).toBe("errors.LIMIT_STUDENTS_REACHED");
    expect(errorKey({ message: "SECTION_FULL" })).toBe("errors.SECTION_FULL");
    expect(errorKey({ message: "INVALID_ENROLLMENT_TRANSITION" })).toBe(
      "errors.INVALID_ENROLLMENT_TRANSITION",
    );
  });
});

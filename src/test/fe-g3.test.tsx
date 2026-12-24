import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SelectField, TextField } from "@/components/school/shared";
import {
  enrolledSectionError,
  enrolledSectionOptions,
  guardianLinkCandidates,
  primaryLinksToClear,
  validateGuardianLink,
  validateTerm,
  type AcademicYear,
  type ClassSection,
  type Enrollment,
  type Guardian,
  type StudentGuardian,
} from "@/lib/school";

const year: AcademicYear = {
  id: "y1",
  organization_id: "o1",
  name: "عام",
  code: "Y1",
  starts_on: "2026-09-01",
  ends_on: "2027-06-30",
  status: "active",
  is_current: true,
  created_at: "",
};

const term = {
  academicYearId: "y1",
  name: "فصل",
  code: "T1",
  startsOn: "2026-09-01",
  endsOn: "2026-12-31",
  status: "active",
  sortOrder: "1",
};

describe("FE-G3-02 validateTerm sortOrder", () => {
  it.each(["-1", "101", "1.5", "abc"])("rejects sortOrder %s", (sortOrder) => {
    expect(validateTerm({ ...term, sortOrder }, [year])["sortOrder"]).toBe("sortOrder");
  });

  it.each(["0", "100", ""])("accepts sortOrder %s", (sortOrder) => {
    expect(validateTerm({ ...term, sortOrder }, [year])).toEqual({});
  });
});

describe("FE-G3-07/09 field error wiring", () => {
  it("links TextField error and hint through aria-describedby and honours autoComplete", () => {
    render(
      <TextField
        id="student-national"
        label="الرقم الوطني"
        value="x"
        dir="ltr"
        autoComplete="off"
        hint="بيانات حساسة"
        error="النص طويل جداً."
        onChange={() => undefined}
      />,
    );
    const input = screen.getByLabelText("الرقم الوطني");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(
      "student-national-hint student-national-error",
    );
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(document.getElementById("student-national-error")?.textContent).toContain(
      "النص طويل جداً.",
    );
    expect(document.getElementById("student-national-hint")?.textContent).toContain("بيانات حساسة");
  });

  it("links SelectField error through aria-describedby", () => {
    render(
      <SelectField
        id="guardian-relationship"
        label="صلة القرابة"
        value="father"
        error="اختر حالة صالحة."
        options={[{ value: "father", label: "أب" }]}
        onChange={() => undefined}
      />,
    );
    const trigger = screen.getByLabelText("صلة القرابة");
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.getAttribute("aria-describedby")).toBe("guardian-relationship-error");
    expect(document.getElementById("guardian-relationship-error")?.textContent).toContain(
      "اختر حالة صالحة.",
    );
  });
});

const guardian = (id: string, status = "active"): Guardian => ({
  id,
  organization_id: "o1",
  person_id: `p-${id}`,
  occupation: null,
  address: null,
  status,
});

const link = (id: string, guardianId: string, isPrimary = false): StudentGuardian => ({
  id,
  organization_id: "o1",
  student_id: "s1",
  guardian_id: guardianId,
  relationship: "father",
  is_primary: isPrimary,
  can_pickup: true,
  lives_with: false,
});

describe("FE-G3-08 guardian link management helpers", () => {
  it("offers only active guardians not already linked to the student", () => {
    const candidates = guardianLinkCandidates(
      [guardian("g1"), guardian("g2"), guardian("g3", "archived")],
      [link("l1", "g1", true)],
      "s1",
    );
    expect(candidates.map((g) => g.id)).toEqual(["g2"]);
  });

  it("clears the previous primary before another link becomes primary", () => {
    const links = [link("l1", "g1", true), link("l2", "g2")];
    expect(primaryLinksToClear(links, "s1", "l2").map((l) => l.id)).toEqual(["l1"]);
    expect(primaryLinksToClear(links, "s1", "l1")).toEqual([]);
    expect(primaryLinksToClear(links, "s1", null).map((l) => l.id)).toEqual(["l1"]);
  });

  it("validates the link form instead of failing silently", () => {
    expect(
      validateGuardianLink({
        guardianId: "",
        relationship: "cousin",
        isPrimary: false,
        canPickup: true,
        livesWith: false,
      }),
    ).toEqual({ guardianId: "required", relationship: "status" });
    expect(
      validateGuardianLink({
        guardianId: "g2",
        relationship: "mother",
        isPrimary: true,
        canPickup: false,
        livesWith: true,
      }),
    ).toEqual({});
  });
});

const section = (overrides: Partial<ClassSection> = {}): ClassSection => ({
  id: "sec1",
  organization_id: "o1",
  branch_id: "b1",
  grade_level_id: "gr1",
  academic_year_id: "y1",
  homeroom_staff_id: null,
  name: "أ",
  code: "A",
  capacity: 1,
  status: "active",
  created_at: "",
  ...overrides,
});

const enrollment = (overrides: Partial<Enrollment> = {}): Enrollment => ({
  id: "e1",
  organization_id: "o1",
  student_id: "s1",
  academic_year_id: "y1",
  academic_term_id: null,
  class_section_id: null,
  branch_id: "b1",
  status: "accepted",
  applied_at: "",
  decided_at: null,
  enrolled_at: null,
  notes: null,
  created_at: "",
  ...overrides,
});

describe("FE-G3-10 enrolled requires a section", () => {
  it("refuses enrolled without any section", () => {
    expect(enrolledSectionError(enrollment(), "", [section()], [])).toBe("sectionRequired");
  });

  it("accepts an active same-year same-branch section with a free seat", () => {
    expect(enrolledSectionError(enrollment(), "sec1", [section()], [])).toBeNull();
    expect(
      enrolledSectionError(enrollment({ class_section_id: "sec1" }), "", [section()], []),
    ).toBeNull();
  });

  it("refuses wrong-year, wrong-branch, inactive and full sections with a reason", () => {
    expect(
      enrolledSectionError(enrollment(), "sec1", [section({ academic_year_id: "y2" })], []),
    ).toBe("sectionMismatch");
    expect(enrolledSectionError(enrollment(), "sec1", [section({ branch_id: "b2" })], [])).toBe(
      "sectionBranchMismatch",
    );
    expect(enrolledSectionError(enrollment(), "sec1", [section({ status: "inactive" })], [])).toBe(
      "sectionInactive",
    );
    const full = enrollment({ id: "e2", status: "enrolled", class_section_id: "sec1" });
    expect(enrolledSectionError(enrollment(), "sec1", [section()], [full])).toBe("sectionFull");
  });

  it("picker offers only eligible sections", () => {
    const sections = [
      section(),
      section({ id: "sec2", branch_id: "b2" }),
      section({ id: "sec3", status: "archived" }),
      section({ id: "sec4", academic_year_id: "y2" }),
    ];
    expect(enrolledSectionOptions(enrollment(), sections, []).map((s) => s.id)).toEqual(["sec1"]);
  });
});

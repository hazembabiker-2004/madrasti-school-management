import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { branchesOptions } from "@/lib/org-api";
import {
  gradesOptions,
  personIdentifiersOptions,
  schoolPersonsOptions,
  sectionsOptions,
  staffOptions,
  studentsOptions,
  subjectsOptions,
  termsOptions,
} from "@/lib/school-api";

export const todayIso = () => new Date().toISOString().slice(0, 10);

export function useSchoolNames(orgId: string) {
  const persons = useQuery(schoolPersonsOptions(orgId));
  const students = useQuery(studentsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const gradeLevels = useQuery(gradesOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const terms = useQuery(termsOptions(orgId));
  const identifiers = useQuery(personIdentifiersOptions(orgId));
  const personById = useMemo(
    () => new Map((persons.data ?? []).map((p) => [p.id, p])),
    [persons.data],
  );
  const studentById = useMemo(
    () => new Map((students.data ?? []).map((s) => [s.id, s])),
    [students.data],
  );
  const sectionById = useMemo(
    () => new Map((sections.data ?? []).map((s) => [s.id, s])),
    [sections.data],
  );
  const gradeById = useMemo(
    () => new Map((gradeLevels.data ?? []).map((g) => [g.id, g])),
    [gradeLevels.data],
  );
  const subjectById = useMemo(
    () => new Map((subjects.data ?? []).map((s) => [s.id, s])),
    [subjects.data],
  );
  const studentName = useCallback(
    (studentId: string) => {
      const student = studentById.get(studentId);
      return student ? (personById.get(student.person_id)?.full_name ?? "—") : "—";
    },
    [studentById, personById],
  );
  const studentNumber = useCallback(
    (studentId: string) => {
      const student = studentById.get(studentId);
      return student ? (identifiers.data?.get(student.person_id) ?? "—") : "—";
    },
    [studentById, identifiers.data],
  );
  const sectionLabel = (sectionId: string) => {
    const section = sectionById.get(sectionId);
    if (!section) return "—";
    const grade = gradeById.get(section.grade_level_id)?.name;
    return grade ? `${grade} · ${section.name}` : section.name;
  };
  const staffName = (staffId: string) => {
    const member = (staff.data ?? []).find((s) => s.id === staffId);
    return member ? (personById.get(member.person_id)?.full_name ?? "—") : "—";
  };
  const loading = persons.isLoading || students.isLoading || sections.isLoading || terms.isLoading;
  const error = persons.isError || students.isError || sections.isError || terms.isError;
  return {
    staff,
    sections,
    subjects,
    terms,
    branches,
    studentName,
    studentNumber,
    sectionLabel,
    staffName,
    subjectById,
    loading,
    error,
  };
}

export type PickerProps = {
  orgId: string;
  sectionId: string;
  setSectionId: (value: string) => void;
  termId: string;
  setTermId: (value: string) => void;
};

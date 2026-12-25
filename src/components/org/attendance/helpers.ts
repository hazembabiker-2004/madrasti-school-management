import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { localTodayIso } from "@/lib/attendance";
import { branchesOptions } from "@/lib/org-api";
import {
  gradesOptions,
  personIdentifiersOptions,
  schoolPersonsOptions,
  sectionsOptions,
  staffOptions,
  studentsOptions,
} from "@/lib/school-api";

export const todayIso = () => localTodayIso();

export function useSchoolNames(orgId: string) {
  const persons = useQuery(schoolPersonsOptions(orgId));
  const students = useQuery(studentsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const grades = useQuery(gradesOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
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
    () => new Map((grades.data ?? []).map((g) => [g.id, g])),
    [grades.data],
  );
  const branchById = useMemo(
    () => new Map((branches.data ?? []).map((b) => [b.id, b])),
    [branches.data],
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
  const loading =
    persons.isLoading || students.isLoading || sections.isLoading || branches.isLoading;
  const error = persons.isError || students.isError || sections.isError || branches.isError;
  return {
    persons,
    students,
    staff,
    sections,
    grades,
    branches,
    studentName,
    studentNumber,
    sectionLabel,
    staffName,
    branchById,
    loading,
    error,
  };
}

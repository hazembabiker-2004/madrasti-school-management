export type TabKey = "years" | "terms" | "stages" | "grades" | "subjects" | "sections";

// One row of whichever structure table the tab shows: the common columns
// plus every tab-specific column as optional. Each typed list
// (AcademicYear, AcademicTerm, ...) is assignable to this shape, so no
// cast is needed to put them in one table.
export type Row = {
  id: string;
  name: string;
  code: string;
  status: string;
  name_en?: string | null;
  starts_on?: string;
  ends_on?: string;
  is_current?: boolean;
  sort_order?: number;
  academic_year_id?: string;
  stage_id?: string | null;
  grade_level_id?: string | null;
  weekly_periods?: number | null;
  branch_id?: string;
  homeroom_staff_id?: string | null;
  capacity?: number;
};

export type Lookups = {
  years: { id: string; name: string; starts_on: string; ends_on: string }[];
  stages: { id: string; name: string }[];
  grades: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  staff: { id: string; name: string }[];
};

export const EMPTY_FORM: Record<string, string> = {
  name: "",
  nameEn: "",
  code: "",
  status: "active",
  startsOn: "",
  endsOn: "",
  sortOrder: "0",
  academicYearId: "",
  stageId: "",
  gradeLevelId: "",
  weeklyPeriods: "",
  branchId: "",
  homeroomStaffId: "",
  capacity: "40",
};

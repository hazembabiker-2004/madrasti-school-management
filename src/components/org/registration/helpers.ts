import { type SchemeInput } from "@/lib/phase5";
import { type IdentifierScheme } from "@/lib/phase5-api";

export const EMPTY: SchemeInput = {
  name: "",
  entityType: "student",
  prefix: "",
  suffix: "",
  separator: "-",
  includeYear: true,
  academicYear: "",
  includeBranchCode: false,
  includeDepartmentCode: false,
  sequenceLength: 5,
  startNumber: 1,
  resetPolicy: "never",
  allowManual: true,
  isActive: true,
};

export const NONE = "__none__";

export function schemeToInput(scheme: IdentifierScheme): SchemeInput {
  return {
    name: scheme.name,
    entityType: scheme.entity_type,
    prefix: scheme.prefix,
    suffix: scheme.suffix,
    separator: scheme.separator,
    includeYear: scheme.include_year,
    academicYear: scheme.academic_year ?? "",
    includeBranchCode: scheme.include_branch_code,
    includeDepartmentCode: scheme.include_department_code,
    sequenceLength: scheme.sequence_length,
    startNumber: scheme.start_number,
    resetPolicy: scheme.reset_policy,
    allowManual: scheme.allow_manual,
    isActive: scheme.is_active,
  };
}

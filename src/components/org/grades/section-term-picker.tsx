import { useTranslation } from "react-i18next";
import { SelectField } from "@/components/school/shared";
import { useSchoolNames, type PickerProps } from "@/components/org/grades/helpers";

export function SectionTermPicker({
  names,
  sectionId,
  setSectionId,
  termId,
  setTermId,
  idPrefix,
}: PickerProps & { names: ReturnType<typeof useSchoolNames>; idPrefix: string }) {
  const { t } = useTranslation();
  const section = (names.sections.data ?? []).find((s) => s.id === sectionId);
  const activeSections = (names.sections.data ?? []).filter((s) => s.status === "active");
  const terms = (names.terms.data ?? []).filter(
    (term) => !section || term.academic_year_id === section.academic_year_id,
  );
  return (
    <>
      <SelectField
        id={`${idPrefix}-section`}
        label={t("grades.section")}
        value={sectionId}
        onChange={(value) => {
          setSectionId(value);
          setTermId("");
        }}
        options={[
          { value: "", label: t("grades.pickSection") },
          ...activeSections.map((s) => ({ value: s.id, label: names.sectionLabel(s.id) })),
        ]}
      />
      <SelectField
        id={`${idPrefix}-term`}
        label={t("grades.term")}
        value={termId}
        onChange={setTermId}
        options={[
          { value: "", label: t("grades.pickTerm") },
          ...terms.map((term) => ({ value: term.id, label: term.name })),
        ]}
      />
    </>
  );
}

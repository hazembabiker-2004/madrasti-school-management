import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { SelectField, TextField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { errorKey } from "@/lib/errors";
import {
  STRUCTURE_STATUSES,
  validateSection,
  validateStructure,
  validateTerm,
  validateYear,
  YEAR_STATUSES,
  type SchoolErrors,
} from "@/lib/school";
import {
  saveSection,
  saveStructure,
  saveTerm,
  saveYear,
  type StructureTable,
} from "@/lib/school-api";
import {
  type TabKey,
  type Row,
  type Lookups,
  EMPTY_FORM,
} from "@/components/org/academics/helpers";

export function StructureDialog({
  open,
  tab,
  row,
  orgId,
  userId,
  lookups,
  onClose,
  onSaved,
}: {
  open: boolean;
  tab: TabKey;
  row: Row | null;
  orgId: string;
  userId: string;
  lookups: Lookups;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState<Record<string, string>>(EMPTY_FORM);
  const [isCurrent, setIsCurrent] = useState(false);
  const [errors, setErrors] = useState<SchoolErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? `${tab}:${row?.id ?? "new"}` : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      const str = (key: keyof Row) => (row?.[key] == null ? "" : String(row[key]));
      setForm({
        ...EMPTY_FORM,
        name: str("name"),
        nameEn: str("name_en"),
        code: str("code"),
        status: str("status") || (tab === "years" || tab === "terms" ? "planned" : "active"),
        startsOn: str("starts_on"),
        endsOn: str("ends_on"),
        sortOrder: str("sort_order") || "0",
        academicYearId: str("academic_year_id"),
        stageId: str("stage_id"),
        gradeLevelId: str("grade_level_id"),
        weeklyPeriods: str("weekly_periods"),
        branchId: str("branch_id"),
        homeroomStaffId: str("homeroom_staff_id"),
        capacity: str("capacity") || "40",
      });
      setIsCurrent(Boolean(row?.is_current));
      setErrors({});
      setFormError(null);
    }
  }

  const set = (key: string, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const err = (key: string) => (errors[key] ? t(`school.validation.${errors[key]}`) : undefined);
  const statuses = tab === "years" || tab === "terms" ? YEAR_STATUSES : STRUCTURE_STATUSES;
  const statusGroup = tab === "years" || tab === "terms" ? "yearStatus" : "structureStatus";
  const titleKey = `school.${row ? "edit" : "new"}${tab === "years" ? "Year" : tab === "terms" ? "Term" : tab === "stages" ? "Stage" : tab === "grades" ? "Grade" : tab === "subjects" ? "Subject" : "Section"}`;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    let fieldErrors: SchoolErrors;
    if (tab === "years") {
      fieldErrors = validateYear({
        name: form["name"] ?? "",
        code: form["code"] ?? "",
        startsOn: form["startsOn"] ?? "",
        endsOn: form["endsOn"] ?? "",
        status: form["status"] ?? "",
        isCurrent,
      });
    } else if (tab === "terms") {
      fieldErrors = validateTerm(
        {
          academicYearId: form["academicYearId"] ?? "",
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          startsOn: form["startsOn"] ?? "",
          endsOn: form["endsOn"] ?? "",
          status: form["status"] ?? "",
          sortOrder: form["sortOrder"] ?? "0",
        },
        lookups.years as never,
      );
    } else if (tab === "sections") {
      fieldErrors = validateSection({
        branchId: form["branchId"] ?? "",
        gradeLevelId: form["gradeLevelId"] ?? "",
        academicYearId: form["academicYearId"] ?? "",
        homeroomStaffId: form["homeroomStaffId"] ?? "",
        name: form["name"] ?? "",
        code: form["code"] ?? "",
        capacity: form["capacity"] ?? "",
        status: form["status"] ?? "",
      });
    } else {
      fieldErrors = validateStructure({
        name: form["name"] ?? "",
        nameEn: form["nameEn"] ?? "",
        code: form["code"] ?? "",
        sortOrder: form["sortOrder"] ?? "0",
        status: form["status"] ?? "",
        stageId: form["stageId"] ?? "",
        gradeLevelId: form["gradeLevelId"] ?? "",
        weeklyPeriods: form["weeklyPeriods"] ?? "",
      });
    }
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      if (tab === "years") {
        await saveYear(orgId, userId, row?.id ?? null, {
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          startsOn: form["startsOn"] ?? "",
          endsOn: form["endsOn"] ?? "",
          status: form["status"] ?? "planned",
          isCurrent,
        });
      } else if (tab === "terms") {
        await saveTerm(orgId, userId, row?.id ?? null, {
          academicYearId: form["academicYearId"] ?? "",
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          startsOn: form["startsOn"] ?? "",
          endsOn: form["endsOn"] ?? "",
          status: form["status"] ?? "planned",
          sortOrder: form["sortOrder"] ?? "0",
        });
      } else if (tab === "sections") {
        await saveSection(orgId, userId, row?.id ?? null, {
          branchId: form["branchId"] ?? "",
          gradeLevelId: form["gradeLevelId"] ?? "",
          academicYearId: form["academicYearId"] ?? "",
          homeroomStaffId: form["homeroomStaffId"] ?? "",
          name: form["name"] ?? "",
          code: form["code"] ?? "",
          capacity: form["capacity"] ?? "40",
          status: form["status"] ?? "active",
        });
      } else {
        const table: StructureTable =
          tab === "stages" ? "education_stages" : tab === "grades" ? "grade_levels" : "subjects";
        await saveStructure(table, orgId, userId, row?.id ?? null, {
          name: form["name"] ?? "",
          nameEn: form["nameEn"] ?? "",
          code: form["code"] ?? "",
          sortOrder: form["sortOrder"] ?? "0",
          status: form["status"] ?? "active",
          stageId: form["stageId"] ?? "",
          gradeLevelId: form["gradeLevelId"] ?? "",
          weeklyPeriods: form["weeklyPeriods"] ?? "",
        });
      }
      await onSaved();
      onClose();
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  const noneOption = { value: "", label: t("school.none") };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(titleKey)}</DialogTitle>
          <DialogDescription>{t("school.academicsSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <TextField
            id="structure-name"
            label={t("school.name")}
            value={form["name"] ?? ""}
            error={err("name")}
            onChange={(v) => set("name", v)}
          />
          {tab === "stages" || tab === "grades" || tab === "subjects" ? (
            <TextField
              id="structure-name-en"
              label={t("school.nameEn")}
              value={form["nameEn"] ?? ""}
              onChange={(v) => set("nameEn", v)}
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="structure-code"
              label={t("school.code")}
              value={form["code"] ?? ""}
              dir="ltr"
              hint={t("school.codeHint")}
              error={err("code")}
              onChange={(v) => set("code", v.toUpperCase())}
            />
            <SelectField
              id="structure-status"
              label={t("school.statusField")}
              value={form["status"] ?? ""}
              error={err("status")}
              options={statuses.map((s) => ({ value: s, label: t(`school.${statusGroup}.${s}`) }))}
              onChange={(v) => set("status", v)}
            />
          </div>

          {tab === "years" || tab === "terms" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="structure-starts"
                type="date"
                label={t("school.startsOn")}
                value={form["startsOn"] ?? ""}
                error={err("startsOn")}
                onChange={(v) => set("startsOn", v)}
              />
              <TextField
                id="structure-ends"
                type="date"
                label={t("school.endsOn")}
                value={form["endsOn"] ?? ""}
                error={err("endsOn")}
                onChange={(v) => set("endsOn", v)}
              />
            </div>
          ) : null}
          {tab === "years" ? (
            <div className="flex items-start gap-3">
              <Checkbox
                id="year-current"
                checked={isCurrent}
                onCheckedChange={(v) => setIsCurrent(v === true)}
              />
              <div>
                <Label htmlFor="year-current">{t("school.isCurrent")}</Label>
                <p className="text-xs text-muted-foreground">{t("school.isCurrentHint")}</p>
                {errors["isCurrent"] ? (
                  <p role="alert" className="text-sm text-destructive">
                    {err("isCurrent")}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
          {tab === "terms" || tab === "sections" ? (
            <SelectField
              id="structure-year"
              label={t("school.yearField")}
              value={form["academicYearId"] ?? ""}
              error={err("academicYearId")}
              options={lookups.years.map((y) => ({ value: y.id, label: y.name }))}
              onChange={(v) => set("academicYearId", v)}
            />
          ) : null}
          {tab === "grades" || tab === "subjects" ? (
            <SelectField
              id="structure-stage"
              label={t("school.stageField")}
              value={form["stageId"] ?? ""}
              options={[noneOption, ...lookups.stages.map((s) => ({ value: s.id, label: s.name }))]}
              onChange={(v) => set("stageId", v)}
            />
          ) : null}
          {tab === "subjects" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                id="structure-grade"
                label={t("school.gradeField")}
                value={form["gradeLevelId"] ?? ""}
                options={[
                  noneOption,
                  ...lookups.grades.map((g) => ({ value: g.id, label: g.name })),
                ]}
                onChange={(v) => set("gradeLevelId", v)}
              />
              <TextField
                id="structure-periods"
                type="number"
                label={t("school.weeklyPeriods")}
                value={form["weeklyPeriods"] ?? ""}
                error={err("weeklyPeriods")}
                onChange={(v) => set("weeklyPeriods", v)}
              />
            </div>
          ) : null}
          {tab === "sections" ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  id="section-branch"
                  label={t("school.branchField")}
                  value={form["branchId"] ?? ""}
                  error={err("branchId")}
                  options={lookups.branches.map((b) => ({ value: b.id, label: b.name }))}
                  onChange={(v) => set("branchId", v)}
                />
                <SelectField
                  id="section-grade"
                  label={t("school.gradeField")}
                  value={form["gradeLevelId"] ?? ""}
                  error={err("gradeLevelId")}
                  options={lookups.grades.map((g) => ({ value: g.id, label: g.name }))}
                  onChange={(v) => set("gradeLevelId", v)}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  id="section-capacity"
                  type="number"
                  label={t("school.capacity")}
                  value={form["capacity"] ?? ""}
                  error={err("capacity")}
                  onChange={(v) => set("capacity", v)}
                />
                <SelectField
                  id="section-homeroom"
                  label={t("school.homeroomField")}
                  value={form["homeroomStaffId"] ?? ""}
                  options={[
                    noneOption,
                    ...lookups.staff.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                  onChange={(v) => set("homeroomStaffId", v)}
                />
              </div>
            </>
          ) : null}
          {tab === "terms" || tab === "stages" || tab === "grades" ? (
            <TextField
              id="structure-sort"
              type="number"
              label={t("school.sortOrder")}
              value={form["sortOrder"] ?? "0"}
              error={err("sortOrder")}
              onChange={(v) => set("sortOrder", v)}
            />
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("school.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("school.saving") : row ? t("school.save") : t("school.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

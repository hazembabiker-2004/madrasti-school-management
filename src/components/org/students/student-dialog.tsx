import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { SelectField, TextField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorKey } from "@/lib/errors";
import {
  RELATIONSHIPS,
  validateStudent,
  type SchoolErrors,
  type Student,
  type StudentInput,
} from "@/lib/school";
import { EMPTY } from "@/components/org/students/helpers";

export function StudentDialog({
  open,
  student,
  person,
  branches,
  schemes,
  onClose,
  onCreate,
  onUpdate,
}: {
  open: boolean;
  student: Student | null;
  person: {
    full_name: string;
    full_name_en: string | null;
    phone: string | null;
  } | null;
  branches: { id: string; name: string }[];
  schemes: { id: string; name: string }[];
  onClose: () => void;
  onCreate: (input: StudentInput) => Promise<void>;
  onUpdate: (input: StudentInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<StudentInput>(EMPTY);
  const [errors, setErrors] = useState<SchoolErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (student?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(
        student
          ? {
              ...EMPTY,
              fullName: person?.full_name ?? "",
              fullNameEn: person?.full_name_en ?? "",
              branchId: student.branch_id,
              phone: person?.phone ?? "",
              previousSchool: student.previous_school ?? "",
            }
          : { ...EMPTY, branchId: branches[0]?.id ?? "", schemeId: schemes[0]?.id ?? "" },
      );
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof StudentInput>(key: K, value: StudentInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const err = (key: string) => (errors[key] ? t(`school.validation.${errors[key]}`) : undefined);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateStudent(input, new Date().toISOString().slice(0, 10));
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      if (student) await onUpdate(input);
      else await onCreate(input);
      onClose();
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{student ? t("school.editStudent") : t("school.newStudent")}</DialogTitle>
          <DialogDescription>{t("school.studentsSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          {branches.length === 0 ? (
            <Alert variant="destructive">
              <AlertDescription>{t("school.needBranchFirst")}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="student-name"
              label={t("school.fullName")}
              value={input.fullName}
              error={err("fullName")}
              onChange={(v) => set("fullName", v)}
            />
            <TextField
              id="student-name-en"
              label={t("school.nameEn")}
              value={input.fullNameEn}
              error={err("fullNameEn")}
              onChange={(v) => set("fullNameEn", v)}
            />
            <SelectField
              id="student-branch"
              label={t("school.branchField")}
              value={input.branchId}
              error={err("branchId")}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
              onChange={(v) => set("branchId", v)}
            />
            {!student ? (
              <>
                <SelectField
                  id="student-gender"
                  label={t("school.genderField")}
                  value={input.gender}
                  error={err("gender")}
                  options={[
                    { value: "", label: t("school.none") },
                    { value: "male", label: t("school.gender.male") },
                    { value: "female", label: t("school.gender.female") },
                  ]}
                  onChange={(v) => set("gender", v)}
                />
                <TextField
                  id="student-dob"
                  type="date"
                  label={t("school.dateOfBirth")}
                  value={input.dateOfBirth}
                  autoComplete="off"
                  error={err("dateOfBirth")}
                  onChange={(v) => set("dateOfBirth", v)}
                />
                <TextField
                  id="student-national"
                  label={t("school.nationalId")}
                  value={input.nationalId}
                  dir="ltr"
                  autoComplete="off"
                  hint={t("school.privacyHint")}
                  error={err("nationalId")}
                  onChange={(v) => set("nationalId", v)}
                />
              </>
            ) : null}
            <TextField
              id="student-phone"
              label={t("school.phone")}
              value={input.phone}
              dir="ltr"
              autoComplete="off"
              error={err("phone")}
              onChange={(v) => set("phone", v)}
            />
            <TextField
              id="student-previous"
              label={t("school.previousSchool")}
              value={input.previousSchool}
              error={err("previousSchool")}
              onChange={(v) => set("previousSchool", v)}
            />
          </div>

          {!student ? (
            <>
              <p className="pt-2 text-sm font-semibold">{t("school.guardianSection")}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  id="guardian-name"
                  label={t("school.guardianName")}
                  value={input.guardianName}
                  error={err("guardianName")}
                  onChange={(v) => set("guardianName", v)}
                />
                <SelectField
                  id="guardian-relationship"
                  label={t("school.relationshipField")}
                  value={input.relationship}
                  error={err("relationship")}
                  options={RELATIONSHIPS.map((r) => ({
                    value: r,
                    label: t(`school.relationship.${r}`),
                  }))}
                  onChange={(v) => set("relationship", v)}
                />
                <TextField
                  id="guardian-phone"
                  label={t("school.guardianPhone")}
                  value={input.guardianPhone}
                  dir="ltr"
                  autoComplete="off"
                  error={err("guardianPhone")}
                  onChange={(v) => set("guardianPhone", v)}
                />
                <TextField
                  id="guardian-email"
                  type="email"
                  label={t("school.guardianEmail")}
                  value={input.guardianEmail}
                  dir="ltr"
                  autoComplete="off"
                  error={err("guardianEmail")}
                  onChange={(v) => set("guardianEmail", v)}
                />
              </div>
              {schemes.length > 0 ? (
                <SelectField
                  id="student-scheme"
                  label={t("school.schemeField")}
                  value={input.schemeId}
                  hint={t("school.schemeHint")}
                  options={[
                    { value: "", label: t("school.noScheme") },
                    ...schemes.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                  onChange={(v) => set("schemeId", v)}
                />
              ) : null}
            </>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("school.cancel")}
            </Button>
            <Button type="submit" disabled={pending || branches.length === 0}>
              {pending ? t("school.saving") : student ? t("school.save") : t("school.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { FieldError } from "@/components/platform/shared";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { errorKey } from "@/lib/errors";
import {
  ENTITY_TYPES,
  previewIdentifier,
  RESET_POLICIES,
  SEPARATORS,
  validateScheme,
  type SchemeErrors,
  type SchemeInput,
} from "@/lib/phase5";
import { type IdentifierScheme } from "@/lib/phase5-api";
import { EMPTY, NONE, schemeToInput } from "@/components/org/registration/helpers";

export function SchemeDialog({
  open,
  scheme,
  onClose,
  onSave,
}: {
  open: boolean;
  scheme: IdentifierScheme | null;
  onClose: () => void;
  onSave: (input: SchemeInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<SchemeInput>(EMPTY);
  const [errors, setErrors] = useState<SchemeErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (scheme?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(scheme ? schemeToInput(scheme) : EMPTY);
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof SchemeInput>(key: K, value: SchemeInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const fieldError = (key: keyof SchemeInput) =>
    errors[key] ? t(`registration.validation.${errors[key]}`) : undefined;
  const preview = previewIdentifier(
    {
      prefix: input.prefix.trim().toUpperCase(),
      suffix: input.suffix.trim().toUpperCase(),
      separator: input.separator,
      include_year: input.includeYear,
      academic_year: input.academicYear.trim() || null,
      include_branch_code: input.includeBranchCode,
      include_department_code: input.includeDepartmentCode,
      sequence_length: Math.min(12, Math.max(1, input.sequenceLength || 1)),
      start_number: input.startNumber || 0,
    },
    input.startNumber || 0,
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateScheme(input);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      await onSave(input);
      onClose();
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  const toggle = (
    key: "includeYear" | "includeBranchCode" | "includeDepartmentCode" | "allowManual" | "isActive",
    label: string,
  ) => (
    <div className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2">
      <Label htmlFor={`scheme-${key}`}>{label}</Label>
      <Switch
        id={`scheme-${key}`}
        checked={input[key]}
        onCheckedChange={(checked) => set(key, checked)}
      />
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {scheme ? t("registration.editScheme") : t("registration.newScheme")}
          </DialogTitle>
          <DialogDescription>{t("registration.subtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="scheme-name">{t("registration.name")}</Label>
              <Input
                id="scheme-name"
                value={input.name}
                onChange={(e) => set("name", e.target.value)}
                aria-invalid={Boolean(errors.name)}
              />
              <FieldError message={fieldError("name")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-entity">{t("registration.entityField")}</Label>
              <Select
                value={input.entityType}
                onValueChange={(v) => set("entityType", v)}
                disabled={scheme !== null}
              >
                <SelectTrigger id="scheme-entity" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ENTITY_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`registration.entityType.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {scheme ? (
                <p className="text-xs text-muted-foreground">{t("registration.entityLocked")}</p>
              ) : null}
              <FieldError message={fieldError("entityType")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-prefix">{t("registration.prefix")}</Label>
              <Input
                id="scheme-prefix"
                value={input.prefix}
                dir="ltr"
                maxLength={10}
                onChange={(e) => set("prefix", e.target.value.toUpperCase())}
                aria-invalid={Boolean(errors.prefix)}
              />
              <p className="text-xs text-muted-foreground">{t("registration.affixHint")}</p>
              <FieldError message={fieldError("prefix")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-suffix">{t("registration.suffix")}</Label>
              <Input
                id="scheme-suffix"
                value={input.suffix}
                dir="ltr"
                maxLength={10}
                onChange={(e) => set("suffix", e.target.value.toUpperCase())}
                aria-invalid={Boolean(errors.suffix)}
              />
              <FieldError message={fieldError("suffix")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-separator">{t("registration.separator")}</Label>
              <Select
                value={input.separator === "" ? NONE : input.separator}
                onValueChange={(v) => set("separator", v === NONE ? "" : v)}
              >
                <SelectTrigger id="scheme-separator" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SEPARATORS.map((sep) => (
                    <SelectItem key={sep || NONE} value={sep === "" ? NONE : sep}>
                      {sep === "" ? t("registration.separatorNone") : sep}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={fieldError("separator")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-reset">{t("registration.resetPolicy")}</Label>
              <Select value={input.resetPolicy} onValueChange={(v) => set("resetPolicy", v)}>
                <SelectTrigger id="scheme-reset" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RESET_POLICIES.map((policy) => (
                    <SelectItem key={policy} value={policy}>
                      {t(`registration.reset.${policy}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={fieldError("resetPolicy")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-length">{t("registration.sequenceLength")}</Label>
              <Input
                id="scheme-length"
                type="number"
                dir="ltr"
                min={1}
                max={12}
                value={input.sequenceLength}
                onChange={(e) => set("sequenceLength", Number(e.target.value))}
                aria-invalid={Boolean(errors.sequenceLength)}
              />
              <FieldError message={fieldError("sequenceLength")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scheme-start">{t("registration.startNumber")}</Label>
              <Input
                id="scheme-start"
                type="number"
                dir="ltr"
                min={0}
                value={input.startNumber}
                onChange={(e) => set("startNumber", Number(e.target.value))}
                aria-invalid={Boolean(errors.startNumber)}
              />
              <FieldError message={fieldError("startNumber")} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="scheme-year">{t("registration.academicYear")}</Label>
              <Input
                id="scheme-year"
                value={input.academicYear}
                dir="ltr"
                maxLength={4}
                inputMode="numeric"
                onChange={(e) => set("academicYear", e.target.value.replace(/[^0-9]/g, ""))}
                aria-invalid={Boolean(errors.academicYear)}
              />
              <p className="text-xs text-muted-foreground">{t("registration.academicYearHint")}</p>
              <FieldError message={fieldError("academicYear")} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {toggle("includeYear", t("registration.includeYear"))}
            {toggle("includeBranchCode", t("registration.includeBranchCode"))}
            {toggle("includeDepartmentCode", t("registration.includeDepartmentCode"))}
            {toggle("allowManual", t("registration.allowManual"))}
            {toggle("isActive", t("registration.isActive"))}
          </div>
          <div className="rounded-xl border bg-muted/40 px-4 py-3">
            <p className="text-xs font-semibold text-muted-foreground">
              {t("registration.preview")}
            </p>
            <p dir="ltr" className="mt-1 text-start font-mono text-lg font-bold">
              {preview}
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("registration.previewHint")}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("registration.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending
                ? t("registration.saving")
                : scheme
                  ? t("registration.save")
                  : t("registration.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

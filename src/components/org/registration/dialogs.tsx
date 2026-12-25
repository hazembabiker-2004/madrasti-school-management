import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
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
import { errorKey } from "@/lib/errors";
import { type Branch, type Department } from "@/lib/org-api";
import { validateManualIdentifier } from "@/lib/phase5";
import {
  assignManualIdentifier,
  generateIdentifier,
  type IdentifierScheme,
} from "@/lib/phase5-api";
import { NONE } from "@/components/org/registration/helpers";
import { PersonSelect } from "@/components/org/registration/person-select";

export function GenerateDialog({
  scheme,
  branches,
  departments,
  persons,
  onClose,
  onDone,
}: {
  scheme: IdentifierScheme | null;
  branches: Branch[];
  departments: Department[];
  persons: { id: string; full_name: string }[];
  onClose: () => void;
  onDone: (identifier: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [personId, setPersonId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = scheme?.id ?? null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (scheme) {
      setBranchId("");
      setDepartmentId("");
      setPersonId("");
      setFormError(null);
    }
  }

  const branchRequired = Boolean(
    scheme &&
    (scheme.include_branch_code ||
      scheme.reset_policy === "per_branch" ||
      scheme.reset_policy === "yearly_per_branch"),
  );
  const departmentRequired = Boolean(scheme?.include_department_code);
  const activeBranches = branches.filter((b) => b.status === "active");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!scheme) return;
    if (branchRequired && !branchId) {
      setFormError(t("registration.branchRequired"));
      return;
    }
    if (departmentRequired && !departmentId) {
      setFormError(t("registration.departmentRequired"));
      return;
    }
    setPending(true);
    setFormError(null);
    try {
      const identifier = await generateIdentifier({
        schemeId: scheme.id,
        ...(branchId ? { branchId } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(personId ? { personId } : {}),
      });
      await onDone(identifier);
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={scheme !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("registration.generateTitle", { name: scheme?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("registration.generateHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="generate-branch">{t("registration.branch")}</Label>
            <Select
              value={branchId || NONE}
              onValueChange={(v) => setBranchId(v === NONE ? "" : v)}
            >
              <SelectTrigger id="generate-branch" className="w-full">
                <SelectValue placeholder={t("registration.chooseBranch")} />
              </SelectTrigger>
              <SelectContent>
                {!branchRequired ? (
                  <SelectItem value={NONE}>{t("registration.noBranch")}</SelectItem>
                ) : null}
                {activeBranches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} · {b.code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="generate-department">{t("registration.department")}</Label>
            <Select
              value={departmentId || NONE}
              onValueChange={(v) => setDepartmentId(v === NONE ? "" : v)}
            >
              <SelectTrigger id="generate-department" className="w-full">
                <SelectValue placeholder={t("registration.chooseDepartment")} />
              </SelectTrigger>
              <SelectContent>
                {!departmentRequired ? (
                  <SelectItem value={NONE}>{t("registration.noDepartment")}</SelectItem>
                ) : null}
                {departments
                  .filter((d) => d.status !== "archived")
                  .map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name} · {d.code}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <PersonSelect persons={persons} value={personId} onChange={setPersonId} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("registration.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("registration.issuing") : t("registration.issue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ManualDialog({
  scheme,
  branches,
  persons,
  onClose,
  onDone,
}: {
  scheme: IdentifierScheme | null;
  branches: Branch[];
  persons: { id: string; full_name: string }[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [branchId, setBranchId] = useState("");
  const [personId, setPersonId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = scheme?.id ?? null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (scheme) {
      setValue("");
      setBranchId("");
      setPersonId("");
      setFormError(null);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!scheme) return;
    if (!validateManualIdentifier(value)) {
      setFormError(t("registration.manualInvalid"));
      return;
    }
    setPending(true);
    setFormError(null);
    try {
      await assignManualIdentifier({
        schemeId: scheme.id,
        identifier: value,
        ...(branchId ? { branchId } : {}),
        ...(personId ? { personId } : {}),
      });
      await onDone();
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={scheme !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("registration.manualTitle", { name: scheme?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("registration.manualHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="manual-value">{t("registration.manualValue")}</Label>
            <Input
              id="manual-value"
              value={value}
              dir="ltr"
              maxLength={60}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="manual-branch">{t("registration.branch")}</Label>
            <Select
              value={branchId || NONE}
              onValueChange={(v) => setBranchId(v === NONE ? "" : v)}
            >
              <SelectTrigger id="manual-branch" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("registration.noBranch")}</SelectItem>
                {branches
                  .filter((b) => b.status !== "archived")
                  .map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name} · {b.code}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <PersonSelect persons={persons} value={personId} onChange={setPersonId} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("registration.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("registration.issuing") : t("registration.manual")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

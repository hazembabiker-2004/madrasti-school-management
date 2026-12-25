import { Pencil } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingState } from "@/components/app/states";
import { SelectField } from "@/components/school/shared";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { errorKey } from "@/lib/errors";
import { focusFirstError } from "@/lib/form-focus";
import {
  guardianLinkCandidates,
  RELATIONSHIPS,
  validateGuardianLink,
  type Guardian,
  type GuardianLinkInput,
  type SchoolErrors,
  type SchoolPerson,
  type Student,
  type StudentGuardian,
} from "@/lib/school";
import { EMPTY_LINK } from "@/components/org/students/helpers";

export function LinkFlags({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: GuardianLinkInput;
  onChange: (value: GuardianLinkInput) => void;
}) {
  const { t } = useTranslation();
  const flags = [
    { key: "isPrimary", label: t("school.guardianPrimary") },
    { key: "canPickup", label: t("school.guardianCanPickup") },
    { key: "livesWith", label: t("school.guardianLivesWith") },
  ] as const;
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2">
      {flags.map((flag) => (
        <div key={flag.key} className="flex items-center gap-2">
          <Checkbox
            id={`${idPrefix}-${flag.key}`}
            checked={value[flag.key]}
            onCheckedChange={(v) => onChange({ ...value, [flag.key]: v === true })}
          />
          <Label htmlFor={`${idPrefix}-${flag.key}`}>{flag.label}</Label>
        </div>
      ))}
    </div>
  );
}

export function GuardianLinksDialog({
  student,
  studentName,
  guardians,
  links,
  personById,
  canManage,
  loading,
  error,
  onRetry,
  onClose,
  onLink,
  onUpdate,
  onUnlink,
}: {
  student: Student | null;
  studentName: string;
  guardians: Guardian[];
  links: StudentGuardian[];
  personById: Map<string, SchoolPerson>;
  canManage: boolean;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onClose: () => void;
  onLink: (input: GuardianLinkInput) => Promise<void>;
  onUpdate: (link: StudentGuardian, input: GuardianLinkInput) => Promise<void>;
  onUnlink: (link: StudentGuardian) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [linkInput, setLinkInput] = useState<GuardianLinkInput>(EMPTY_LINK);
  const [linkErrors, setLinkErrors] = useState<SchoolErrors>({});
  const [editing, setEditing] = useState<StudentGuardian | null>(null);
  const [editInput, setEditInput] = useState<GuardianLinkInput>(EMPTY_LINK);
  const [editErrors, setEditErrors] = useState<SchoolErrors>({});
  const [confirmUnlink, setConfirmUnlink] = useState<StudentGuardian | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = student?.id ?? null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    setLinkInput(EMPTY_LINK);
    setLinkErrors({});
    setEditing(null);
    setEditErrors({});
    setConfirmUnlink(null);
    setFormError(null);
  }

  const guardianById = useMemo(() => new Map(guardians.map((g) => [g.id, g])), [guardians]);
  const guardianName = (guardianId: string) => {
    const guardian = guardianById.get(guardianId);
    return guardian
      ? (personById.get(guardian.person_id)?.full_name ?? t("school.none"))
      : t("school.none");
  };
  const guardianPhone = (guardianId: string) => {
    const guardian = guardianById.get(guardianId);
    return guardian ? (personById.get(guardian.person_id)?.phone ?? null) : null;
  };
  const studentLinks = student ? links.filter((l) => l.student_id === student.id) : [];
  const candidates = student ? guardianLinkCandidates(guardians, links, student.id) : [];
  const err = (errors: SchoolErrors, key: string) =>
    errors[key] ? t(`school.validation.${errors[key]}`) : undefined;

  async function run(action: () => Promise<void>, after: () => void) {
    setPending(true);
    setFormError(null);
    try {
      await action();
      after();
    } catch (e) {
      setFormError(t(errorKey(e)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={student !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("school.guardianLinksTitle", { name: studentName })}</DialogTitle>
          <DialogDescription>{t("school.guardianLinksSubtitle")}</DialogDescription>
        </DialogHeader>
        {formError ? (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}
        {loading ? (
          <LoadingState />
        ) : error ? (
          <ErrorState title={t("school.listError")} onRetry={onRetry} />
        ) : (
          <div className="space-y-5">
            {studentLinks.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("school.guardianLinksEmpty")}</p>
            ) : (
              <ul className="space-y-3">
                {studentLinks.map((link) => (
                  <li key={link.id} className="notebook-surface space-y-2 p-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-semibold">{guardianName(link.guardian_id)}</span>
                      <span className="text-sm text-muted-foreground">
                        {t(`school.relationship.${link.relationship}`)}
                      </span>
                      {guardianPhone(link.guardian_id) ? (
                        <span dir="ltr" className="text-sm text-muted-foreground">
                          {guardianPhone(link.guardian_id)}
                        </span>
                      ) : null}
                      {link.is_primary ? (
                        <span className="text-sm font-medium">{t("school.guardianPrimary")}</span>
                      ) : null}
                      {link.can_pickup ? (
                        <span className="text-sm text-muted-foreground">
                          {t("school.guardianCanPickup")}
                        </span>
                      ) : null}
                      {link.lives_with ? (
                        <span className="text-sm text-muted-foreground">
                          {t("school.guardianLivesWith")}
                        </span>
                      ) : null}
                    </div>
                    {canManage ? (
                      <div className="flex flex-wrap gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => {
                            setEditing(link);
                            setEditInput({
                              guardianId: link.guardian_id,
                              relationship: link.relationship,
                              isPrimary: link.is_primary,
                              canPickup: link.can_pickup,
                              livesWith: link.lives_with,
                            });
                            setEditErrors({});
                            setConfirmUnlink(null);
                          }}
                        >
                          <Pencil className="size-4" aria-hidden />
                          {t("school.edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => {
                            setConfirmUnlink(link);
                            setEditing(null);
                          }}
                        >
                          {t("school.guardianUnlink")}
                        </Button>
                      </div>
                    ) : null}
                    {canManage && editing?.id === link.id ? (
                      <form
                        className="space-y-3"
                        noValidate
                        onSubmit={(event) => {
                          event.preventDefault();
                          const fieldErrors = validateGuardianLink(editInput);
                          setEditErrors(fieldErrors);
                          if (Object.keys(fieldErrors).length > 0) {
                            focusFirstError(fieldErrors, {
                              relationship: `guardian-edit-relationship-${link.id}`,
                            });
                            return;
                          }
                          void run(
                            () => onUpdate(link, editInput),
                            () => setEditing(null),
                          );
                        }}
                      >
                        <SelectField
                          id={`guardian-edit-relationship-${link.id}`}
                          label={t("school.relationshipField")}
                          value={editInput.relationship}
                          error={err(editErrors, "relationship")}
                          options={RELATIONSHIPS.map((r) => ({
                            value: r,
                            label: t(`school.relationship.${r}`),
                          }))}
                          onChange={(v) => setEditInput({ ...editInput, relationship: v })}
                        />
                        <LinkFlags
                          idPrefix={`guardian-edit-${link.id}`}
                          value={editInput}
                          onChange={setEditInput}
                        />
                        <div className="flex gap-2">
                          <Button type="submit" size="sm" disabled={pending}>
                            {pending ? t("school.saving") : t("school.save")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={pending}
                            onClick={() => setEditing(null)}
                          >
                            {t("school.cancel")}
                          </Button>
                        </div>
                      </form>
                    ) : null}
                    {canManage && confirmUnlink?.id === link.id ? (
                      <div className="space-y-2">
                        <p className="text-sm font-semibold">
                          {t("school.guardianUnlinkTitle", {
                            name: guardianName(link.guardian_id),
                          })}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {t("school.guardianUnlinkBody")}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={pending}
                            onClick={() =>
                              void run(
                                () => onUnlink(link),
                                () => setConfirmUnlink(null),
                              )
                            }
                          >
                            {pending ? t("school.saving") : t("school.guardianUnlink")}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pending}
                            onClick={() => setConfirmUnlink(null)}
                          >
                            {t("school.cancel")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            {canManage ? (
              <form
                className="space-y-3"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  const fieldErrors = validateGuardianLink(linkInput);
                  setLinkErrors(fieldErrors);
                  if (Object.keys(fieldErrors).length > 0) {
                    focusFirstError(fieldErrors, {
                      guardianId: "guardian-link-guardian",
                      relationship: "guardian-link-relationship",
                    });
                    return;
                  }
                  void run(
                    () => onLink(linkInput),
                    () => setLinkInput(EMPTY_LINK),
                  );
                }}
              >
                <p className="text-sm font-semibold">{t("school.guardianLinkExisting")}</p>
                <p className="text-sm text-muted-foreground">
                  {t("school.guardianLinkExistingHint")}
                </p>
                {candidates.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("school.guardianNoCandidates")}
                  </p>
                ) : (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <SelectField
                        id="guardian-link-guardian"
                        label={t("school.guardianField")}
                        value={linkInput.guardianId}
                        error={err(linkErrors, "guardianId")}
                        options={candidates.map((g) => ({
                          value: g.id,
                          // Same-name guardians are told apart by phone,
                          // then occupation, then a short id tail.
                          label: [
                            guardianName(g.id),
                            guardianPhone(g.id) ?? g.occupation ?? g.id.slice(0, 8),
                          ].join(" · "),
                        }))}
                        onChange={(v) => setLinkInput({ ...linkInput, guardianId: v })}
                      />
                      <SelectField
                        id="guardian-link-relationship"
                        label={t("school.relationshipField")}
                        value={linkInput.relationship}
                        error={err(linkErrors, "relationship")}
                        options={RELATIONSHIPS.map((r) => ({
                          value: r,
                          label: t(`school.relationship.${r}`),
                        }))}
                        onChange={(v) => setLinkInput({ ...linkInput, relationship: v })}
                      />
                    </div>
                    <LinkFlags idPrefix="guardian-link" value={linkInput} onChange={setLinkInput} />
                    <Button type="submit" disabled={pending}>
                      {pending ? t("school.saving") : t("school.guardianLink")}
                    </Button>
                  </>
                )}
              </form>
            ) : null}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t("school.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

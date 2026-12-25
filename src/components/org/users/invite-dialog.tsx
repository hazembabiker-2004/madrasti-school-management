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
import { errorKey } from "@/lib/errors";
import { inviteSubmitMode, type ExistingInvite } from "@/lib/invitations";
import {
  canAssignRole,
  validateInvite,
  type InviteErrors,
  type InviteInput,
  type RoleScope,
} from "@/lib/users";
import { type Role } from "@/lib/users-api";
import { EMPTY_INVITE } from "@/components/org/users/helpers";

export function InviteDialog({
  open,
  roles,
  rolePermissions,
  branches,
  permRows,
  roleName,
  existingInviteFor,
  onClose,
  onInvite,
}: {
  open: boolean;
  roles: Role[];
  rolePermissions: ReadonlyMap<string, string[] | undefined>;
  branches: { id: string; name: string; status: string }[];
  permRows: Parameters<typeof canAssignRole>[0];
  roleName: (role: Role) => string;
  /** What already exists for an e-mail, so expired/blocked states are explicit. */
  existingInviteFor: (email: string) => ExistingInvite | null;
  onClose: () => void;
  onInvite: (input: InviteInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<InviteInput>(EMPTY_INVITE);
  const [errors, setErrors] = useState<InviteErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seeded, setSeeded] = useState(false);
  if (open && !seeded) {
    setSeeded(true);
    setInput(EMPTY_INVITE);
    setErrors({});
    setFormError(null);
  }
  if (!open && seeded) setSeeded(false);

  const set = <K extends keyof InviteInput>(key: K, value: InviteInput[K]) => {
    setInput((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };
  const fieldError = (key: keyof InviteInput) =>
    errors[key] ? t(`users.validation.${errors[key]}`) : undefined;
  const existing = existingInviteFor(input.email);
  const submitMode = inviteSubmitMode(existing);
  const roleAllowed =
    !input.roleId ||
    canAssignRole(
      permRows,
      rolePermissions.get(input.roleId),
      input.scopeType as RoleScope,
      input.branchId || null,
    );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateInvite(input);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    if (!roleAllowed) {
      setFormError(t("users.roleExceeds"));
      return;
    }
    if (submitMode === "blocked") return;
    setPending(true);
    try {
      await onInvite(input);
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("users.inviteTitle")}</DialogTitle>
          <DialogDescription>{t("users.inviteHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="invite-name">{t("users.fullName")}</Label>
            <Input
              id="invite-name"
              value={input.fullName}
              onChange={(e) => set("fullName", e.target.value)}
              aria-invalid={Boolean(errors.fullName)}
              aria-describedby={errors.fullName ? "invite-name-error" : undefined}
            />
            <FieldError id="invite-name-error" message={fieldError("fullName")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-email">{t("users.email")}</Label>
            <Input
              id="invite-email"
              type="email"
              dir="ltr"
              value={input.email}
              onChange={(e) => set("email", e.target.value)}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "invite-email-error" : undefined}
            />
            <FieldError id="invite-email-error" message={fieldError("email")} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="invite-role">{t("users.role")}</Label>
              <Select
                value={input.roleId || "none"}
                onValueChange={(v) => set("roleId", v === "none" ? "" : v)}
              >
                <SelectTrigger id="invite-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("users.noRole")}</SelectItem>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {roleName(role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-scope">{t("users.scope")}</Label>
              <Select
                value={input.scopeType}
                onValueChange={(v) => {
                  setInput((prev) => ({
                    ...prev,
                    scopeType: v,
                    branchId: v === "branch" ? prev.branchId : "",
                  }));
                  setErrors((prev) => {
                    const next = { ...prev };
                    delete next.scopeType;
                    delete next.branchId;
                    return next;
                  });
                }}
              >
                <SelectTrigger
                  id="invite-scope"
                  className="w-full"
                  aria-invalid={Boolean(errors.scopeType)}
                  aria-describedby={errors.scopeType ? "invite-scope-error" : undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="organization">{t("users.scopeOrganization")}</SelectItem>
                  <SelectItem value="branch">{t("users.scopeBranch")}</SelectItem>
                </SelectContent>
              </Select>
              <FieldError id="invite-scope-error" message={fieldError("scopeType")} />
            </div>
          </div>
          {input.scopeType === "branch" ? (
            <div className="space-y-2">
              <Label htmlFor="invite-branch">{t("users.branch")}</Label>
              <Select value={input.branchId} onValueChange={(v) => set("branchId", v)}>
                <SelectTrigger
                  id="invite-branch"
                  className="w-full"
                  aria-invalid={Boolean(errors.branchId)}
                  aria-describedby={errors.branchId ? "invite-branch-error" : undefined}
                >
                  <SelectValue placeholder={t("users.chooseBranch")} />
                </SelectTrigger>
                <SelectContent>
                  {branches
                    .filter((b) => b.status === "active")
                    .map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <FieldError id="invite-branch-error" message={fieldError("branchId")} />
            </div>
          ) : null}
          {input.roleId && !roleAllowed ? (
            <Alert variant="destructive">
              <AlertDescription>{t("users.roleExceeds")}</AlertDescription>
            </Alert>
          ) : null}
          {existing && existing.kind !== "archived_without_account" ? (
            <Alert variant={submitMode === "reissue" ? "default" : "destructive"}>
              <AlertDescription>
                {t(
                  existing.kind === "already_member"
                    ? "users.existingAlreadyMember"
                    : existing.kind === "invited_valid"
                      ? "users.existingInvitedValid"
                      : existing.kind === "invited_expired"
                        ? "users.existingInvitedExpired"
                        : "users.existingArchivedWithAccount",
                )}
              </AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("users.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !roleAllowed || submitMode === "blocked"}>
              {pending
                ? t("users.creating")
                : submitMode === "reissue"
                  ? t("users.reissueCreate")
                  : t("users.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

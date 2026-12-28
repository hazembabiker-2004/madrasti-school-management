import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { InviteShareButtons } from "@/components/app/InviteShareButtons";
import { EmptyState, ErrorState } from "@/components/app/states";
import { SelectField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  buildInviteUrl,
  formatInviteCode,
  type CreatedFamilyInvite,
  type FamilyAdminRow,
} from "@/lib/family";
import {
  createFamilyInvite,
  familyAdminLinksOptions,
  isFamilyUnavailable,
  revokeFamilyInvite,
  setFamilyLinkStatus,
} from "@/lib/family-api";
import { encodeQrMatrix, qrSvgPath } from "@/lib/family-qr";
import { stripBidiControls } from "@/lib/notifications";
import { fmtDate, usePrefs } from "@/lib/prefs";
import type { Guardian, SchoolPerson, Student } from "@/lib/school-types";

type ConfirmAction =
  | { kind: "revoke"; row: FamilyAdminRow }
  | { kind: "suspend"; row: FamilyAdminRow }
  | { kind: "unlink"; row: FamilyAdminRow };

const STATE_LABEL: Record<FamilyAdminRow["state"], string> = {
  pending: "family.adminStatePending",
  expired: "family.adminStateExpired",
  revoked: "family.adminStateRevoked",
  active: "family.adminStateActive",
  suspended: "family.adminStateSuspended",
  link_revoked: "family.adminStateLinkRevoked",
};

/**
 * School-side family invitations: create a guardian/student invite
 * (16-hex code + unified /invitations link + printable QR, shown
 * once), stop a pending invite, suspend or reactivate a claimed
 * link, and unlink for good (revoked is terminal) -- each
 * destructive step confirmed in plain words first. One target
 * only, exactly as create_portal_link_invitation requires: a
 * student record or a guardian record. The server is the
 * authority (durable students.manage plus durable view authority
 * over the exposed modules, there too); until the migration is
 * applied live this section says so honestly and creates nothing.
 */
export function FamilyAdmin({
  orgId,
  students,
  guardians,
  personById,
}: {
  orgId: string;
  students: readonly Student[];
  guardians: readonly Guardian[];
  personById: Map<string, SchoolPerson>;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const queryClient = useQueryClient();
  const links = useQuery(familyAdminLinksOptions(orgId));
  const [kind, setKind] = useState<"guardian" | "student">("guardian");
  const [studentId, setStudentId] = useState("");
  const [guardianId, setGuardianId] = useState("");
  const [expiresDays, setExpiresDays] = useState("14");
  const [created, setCreated] = useState<CreatedFamilyInvite | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const nameOf = (personId: string) => stripBidiControls(personById.get(personId)?.full_name ?? "");
  const studentOptions = useMemo(
    () =>
      students
        .filter(
          (s) =>
            s.status === "enrolled" ||
            s.status === "applicant" ||
            s.status === "suspended" ||
            s.status === "graduated",
        )
        .map((s) => ({ value: s.id, label: nameOf(s.person_id) || s.id.slice(0, 8) })),
    // nameOf reads personById; recompute when either input changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [students, personById],
  );
  const guardianOptions = useMemo(
    () =>
      guardians
        .filter((g) => g.status === "active")
        .map((g) => ({ value: g.id, label: nameOf(g.person_id) || g.id.slice(0, 8) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [guardians, personById],
  );

  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: ["org", orgId, "family", "admin-links"] });
  const fail = (error: unknown) =>
    setNotice(t(isFamilyUnavailable(error) ? "family.adminUnavailable" : "family.adminError"));

  const create = useMutation({
    mutationFn: () =>
      createFamilyInvite({
        orgId,
        kind,
        studentId: kind === "student" ? studentId : null,
        guardianId: kind === "guardian" ? guardianId : null,
        // Server bound: 1 hour to 30 days.
        expiresHours: Math.min(30, Math.max(1, Number.parseInt(expiresDays, 10) || 14)) * 24,
      }),
    onSuccess: (invite) => {
      setNotice(null);
      setCreated(invite);
      setCopied(null);
      invalidate();
    },
    onError: fail,
  });

  const act = useMutation({
    mutationFn: async (action: ConfirmAction | { kind: "reactivate"; row: FamilyAdminRow }) => {
      if (action.kind === "revoke") await revokeFamilyInvite(action.row.id);
      else if (action.kind === "suspend") await setFamilyLinkStatus(action.row.id, "suspended");
      else if (action.kind === "reactivate") await setFamilyLinkStatus(action.row.id, "active");
      else await setFamilyLinkStatus(action.row.id, "revoked");
    },
    onSuccess: () => {
      setNotice(null);
      setConfirm(null);
      invalidate();
    },
    onError: fail,
  });

  const inviteUrl =
    created && typeof window !== "undefined"
      ? buildInviteUrl(window.location.origin, created.code)
      : null;
  const qr = inviteUrl ? encodeQrMatrix(inviteUrl) : null;
  // Sharing is the admin's own act (their WhatsApp / their mailbox);
  // the one-time code travels only inside the message they review
  // and send themselves -- never to a server, a log, or storage.
  const shareMessage =
    created && inviteUrl
      ? t("family.adminShareMessage", {
          link: inviteUrl,
          code: formatInviteCode(created.code),
          date: fmtDate(created.expiresAt, lang),
        })
      : null;

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
    } catch {
      setCopied(null);
    }
  }

  const targetChosen = kind === "student" ? Boolean(studentId) : Boolean(guardianId);
  function onCreate(event: FormEvent) {
    event.preventDefault();
    if (!targetChosen || create.isPending) return;
    create.mutate();
  }

  const unavailable = links.isError && isFamilyUnavailable(links.error);

  return (
    <section
      className="notebook-surface ledger-margin space-y-5 p-6"
      aria-label={t("family.adminTitle")}
    >
      <div>
        <h2 className="text-lg font-bold leading-7">{t("family.adminTitle")}</h2>
        <p className="mt-1 leading-7 text-muted-foreground">{t("family.adminHint")}</p>
      </div>

      {notice ? (
        <Alert variant="destructive">
          <AlertDescription className="leading-7">{notice}</AlertDescription>
        </Alert>
      ) : null}
      {unavailable ? (
        <Alert>
          <AlertDescription className="leading-7">{t("family.adminUnavailable")}</AlertDescription>
        </Alert>
      ) : null}

      <form onSubmit={onCreate} noValidate className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField
          id="family-admin-kind"
          label={t("family.adminKind")}
          value={kind}
          options={[
            { value: "guardian", label: t("family.adminKindGuardian") },
            { value: "student", label: t("family.adminKindStudent") },
          ]}
          onChange={(v) => setKind(v === "student" ? "student" : "guardian")}
        />
        {kind === "student" ? (
          <SelectField
            id="family-admin-student"
            label={t("family.adminStudent")}
            value={studentId}
            options={studentOptions}
            onChange={setStudentId}
          />
        ) : null}
        {kind === "guardian" ? (
          <SelectField
            id="family-admin-guardian"
            label={t("family.adminGuardian")}
            value={guardianId}
            options={guardianOptions}
            onChange={setGuardianId}
          />
        ) : null}
        <div className="grid gap-1.5">
          <Label htmlFor="family-admin-expiry">{t("family.adminExpiry")}</Label>
          <Input
            id="family-admin-expiry"
            type="number"
            min={1}
            max={30}
            inputMode="numeric"
            dir="ltr"
            value={expiresDays}
            onChange={(e) => setExpiresDays(e.target.value)}
          />
        </div>
        <div className="flex items-end">
          <Button
            type="submit"
            disabled={!targetChosen || create.isPending}
            className="min-h-12 w-full"
          >
            {create.isPending ? t("family.adminCreating") : t("family.adminCreate")}
          </Button>
        </div>
      </form>

      {created ? (
        <div className="rounded-lg border bg-background p-5">
          <h3 className="font-bold leading-7">{t("family.adminCreatedTitle")}</h3>
          <p className="mt-1 leading-7 text-muted-foreground">{t("family.adminCreatedHint")}</p>
          <div className="mt-4 flex flex-wrap items-start gap-6">
            {qr ? (
              <svg
                viewBox={qrSvgPath(qr).viewBox}
                className="size-44 shrink-0 bg-white p-1"
                role="img"
                aria-label={t("family.adminQrAlt")}
              >
                <path d={qrSvgPath(qr).path} fill="#000" />
              </svg>
            ) : (
              <p className="max-w-44 leading-7 text-muted-foreground">
                {t("family.adminQrUnavailable")}
              </p>
            )}
            <div className="min-w-0 space-y-3">
              <div>
                <p className="text-sm font-bold text-muted-foreground">
                  {t("family.adminCodeLabel")}
                </p>
                <p className="text-3xl font-bold tracking-widest" dir="ltr">
                  {formatInviteCode(created.code)}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-1 min-h-11"
                  onClick={() => void copy(formatInviteCode(created.code), "code")}
                >
                  {copied === "code" ? t("family.adminCopied") : t("family.adminCopy")}
                </Button>
              </div>
              {inviteUrl ? (
                <div>
                  <p className="text-sm font-bold text-muted-foreground">
                    {t("family.adminLinkLabel")}
                  </p>
                  <p className="break-all leading-7" dir="ltr">
                    {inviteUrl}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-12"
                      onClick={() => void copy(inviteUrl, "link")}
                    >
                      {copied === "link" ? t("family.adminCopied") : t("family.adminCopy")}
                    </Button>
                    {shareMessage ? (
                      <InviteShareButtons
                        message={shareMessage}
                        emailSubject={t("family.adminShareSubject")}
                        whatsappLabel={t("family.adminShareWhatsApp")}
                        emailLabel={t("family.adminShareEmail")}
                        whatsappAriaLabel={t("family.adminShareWhatsAppAria")}
                        emailAriaLabel={t("family.adminShareEmailAria")}
                      />
                    ) : null}
                  </div>
                  {shareMessage ? (
                    <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                      {t("family.adminShareHint")}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <p className="leading-7 text-muted-foreground">
                {t("family.adminExpiresAt", { date: fmtDate(created.expiresAt, lang) })}
              </p>
            </div>
          </div>
        </div>
      ) : null}

      <div>
        <h3 className="font-bold leading-7">{t("family.adminListTitle")}</h3>
        {links.isLoading ? (
          <p role="status" className="mt-2 leading-7 text-muted-foreground">
            {t("common.loading")}
          </p>
        ) : links.isError && !unavailable ? (
          <ErrorState title={t("family.adminError")} onRetry={() => void links.refetch()} />
        ) : (links.data ?? []).length === 0 ? (
          <EmptyState title={t("family.adminListEmpty")} />
        ) : (
          <ul className="mt-3 divide-y">
            {(links.data ?? []).map((row) => (
              <li key={`${row.rowKind}-${row.id}`} className="space-y-2 py-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-bold leading-7">
                    {stripBidiControls(
                      lang === "en" && row.targetNameEn ? row.targetNameEn : row.targetName,
                    )}
                  </span>
                  <span className="leading-7 text-muted-foreground">
                    {t(
                      row.kind === "guardian"
                        ? "family.adminKindGuardian"
                        : "family.adminKindStudent",
                    )}
                    {row.accountEmail ? (
                      <>
                        {" · "}
                        <span dir="ltr">{row.accountEmail}</span>
                      </>
                    ) : null}
                  </span>
                  <span className="stamp-outline px-2 py-0.5 text-sm font-semibold">
                    {t(STATE_LABEL[row.state])}
                  </span>
                  {row.expiresAt && row.state === "pending" ? (
                    <span className="text-sm leading-6 text-muted-foreground">
                      {t("family.adminExpiresAt", { date: fmtDate(row.expiresAt, lang) })}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {row.state === "pending" ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={act.isPending}
                      onClick={() => setConfirm({ kind: "revoke", row })}
                    >
                      {t("family.adminRevoke")}
                    </Button>
                  ) : null}
                  {row.state === "active" ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11"
                        disabled={act.isPending}
                        onClick={() => setConfirm({ kind: "suspend", row })}
                      >
                        {t("family.adminSuspend")}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        className="min-h-11"
                        disabled={act.isPending}
                        onClick={() => setConfirm({ kind: "unlink", row })}
                      >
                        {t("family.adminUnlink")}
                      </Button>
                    </>
                  ) : null}
                  {row.state === "suspended" ? (
                    <>
                      <Button
                        type="button"
                        className="min-h-11"
                        disabled={act.isPending}
                        onClick={() => act.mutate({ kind: "reactivate", row })}
                      >
                        {t("family.adminReactivate")}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        className="min-h-11"
                        disabled={act.isPending}
                        onClick={() => setConfirm({ kind: "unlink", row })}
                      >
                        {t("family.adminUnlink")}
                      </Button>
                    </>
                  ) : null}
                </div>
                {confirm && confirm.row.id === row.id && confirm.row.rowKind === row.rowKind ? (
                  <div
                    className="rounded-lg border p-4"
                    role="alertdialog"
                    aria-label={t("family.adminTitle")}
                  >
                    <p className="leading-7">
                      {t(
                        confirm.kind === "unlink"
                          ? "family.adminConfirmUnlink"
                          : confirm.kind === "suspend"
                            ? "family.adminConfirmSuspend"
                            : "family.adminConfirmRevoke",
                        { name: stripBidiControls(row.targetName) },
                      )}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="destructive"
                        className="min-h-11"
                        disabled={act.isPending}
                        onClick={() => act.mutate(confirm)}
                      >
                        {t("family.adminConfirm")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11"
                        disabled={act.isPending}
                        onClick={() => setConfirm(null)}
                      >
                        {t("family.adminCancel")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

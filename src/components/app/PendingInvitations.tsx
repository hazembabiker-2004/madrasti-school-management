import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MailQuestion } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { errorKey } from "@/lib/errors";
import { canRespondToInvitation, type PendingInvitation } from "@/lib/invitations";
import {
  InvitationConsentUnavailableError,
  pendingInvitationsOptions,
  respondToInvitation,
} from "@/lib/invitations-api";
import { usePrefs } from "@/lib/prefs";

/**
 * Pending organization invitations, decided one by one (wave324 vuln 7).
 * Shown on the dashboard so a restored session surfaces the choice too
 * (vuln 8) — but nothing here joins automatically: each organization
 * needs its own explicit accept or reject, and expired/blocked
 * invitations explain themselves instead of vanishing silently.
 */
export function PendingInvitations() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const queryClient = useQueryClient();
  const invitations = useQuery(pendingInvitationsOptions);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const respond = useMutation({
    mutationFn: ({ invitation, accept }: { invitation: PendingInvitation; accept: boolean }) =>
      respondToInvitation(invitation.membershipId, accept),
    onMutate: ({ invitation }) => {
      setBusyId(invitation.membershipId);
      setNotice(null);
      setActionError(null);
    },
    onSuccess: async (status, { invitation }) => {
      const name =
        lang === "en" && invitation.organizationNameEn
          ? invitation.organizationNameEn
          : invitation.organizationName;
      setNotice(
        status === "active"
          ? t("invitations.accepted", { name })
          : t("invitations.rejected", { name }),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["my-invitations"] }),
        queryClient.invalidateQueries({ queryKey: ["ctx"] }),
      ]);
    },
    onError: (error) => {
      setActionError(
        error instanceof InvitationConsentUnavailableError
          ? t("invitations.unavailable")
          : t(errorKey(error)),
      );
    },
    onSettled: () => setBusyId(null),
  });

  if (invitations.isLoading) return null;

  if (invitations.isError) {
    // Fail closed and honest: until the consent RPCs are deployed the
    // invitee is told acceptance is not enabled yet — never auto-joined
    // through the old bulk claim as a fallback.
    const unavailable = invitations.error instanceof InvitationConsentUnavailableError;
    return (
      <section aria-label={t("invitations.title")} className="notebook-surface p-6">
        <h2 className="mb-2 flex items-center gap-2 font-bold">
          <span className="stamp-outline grid size-9 place-items-center text-primary">
            <MailQuestion className="size-4" aria-hidden />
          </span>
          {t("invitations.title")}
        </h2>
        <Alert variant={unavailable ? "default" : "destructive"}>
          <AlertDescription>
            {unavailable ? t("invitations.unavailable") : t("invitations.loadError")}
          </AlertDescription>
        </Alert>
        {!unavailable ? (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void invitations.refetch()}
          >
            {t("common.retry")}
          </Button>
        ) : null}
      </section>
    );
  }

  const rows = invitations.data ?? [];
  if (rows.length === 0 && !notice) return null;

  return (
    <section aria-label={t("invitations.title")} className="notebook-surface p-6">
      <h2 className="mb-2 flex items-center gap-2 font-bold">
        <span className="stamp-outline grid size-9 place-items-center text-primary">
          <MailQuestion className="size-4" aria-hidden />
        </span>
        {t("invitations.title")}
      </h2>
      <p className="mb-4 text-sm leading-6 text-muted-foreground">{t("invitations.hint")}</p>
      {notice ? (
        <Alert className="mb-4">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {actionError ? (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}
      <ul className="space-y-3">
        {rows.map((invitation) => {
          const name =
            lang === "en" && invitation.organizationNameEn
              ? invitation.organizationNameEn
              : invitation.organizationName;
          const canRespond = canRespondToInvitation(invitation);
          const busy = busyId === invitation.membershipId;
          return (
            <li
              key={invitation.membershipId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-4"
            >
              <div className="min-w-0">
                <p className="font-bold">{name}</p>
                <p className="text-sm text-muted-foreground">
                  {invitation.state === "expired" || !canRespond
                    ? t(
                        `invitations.state.${invitation.state === "pending" ? "expired" : invitation.state}`,
                      )
                    : t("invitations.expires", {
                        date: new Date(invitation.expiresAt).toLocaleDateString(
                          lang === "en" ? "en" : "ar",
                        ),
                      })}
                </p>
              </div>
              {canRespond ? (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => respond.mutate({ invitation, accept: true })}
                  >
                    {busy ? t("invitations.working") : t("invitations.accept")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => respond.mutate({ invitation, accept: false })}
                  >
                    {t("invitations.reject")}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

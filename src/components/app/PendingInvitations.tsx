import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MailQuestion } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ActionButton } from "@/components/app/ActionButton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { errorKey } from "@/lib/errors";
import { canRespondToInvitation, type PendingInvitation } from "@/lib/invitations";
import type { BundlePart } from "@/lib/home-bundle";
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
export function PendingInvitations({
  bundled,
  onRetryBundled,
}: {
  /** Invitations already fetched by the dashboard bundle: no second query. */
  bundled?: BundlePart<PendingInvitation[]>;
  onRetryBundled?: () => void;
} = {}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const queryClient = useQueryClient();
  const invitations = useQuery({
    ...pendingInvitationsOptions,
    enabled: bundled === undefined,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ id: string; accept: boolean } | null>(null);

  const respond = useMutation({
    mutationFn: ({ invitation, accept }: { invitation: PendingInvitation; accept: boolean }) =>
      respondToInvitation(invitation.membershipId, accept),
    onMutate: ({ invitation, accept }) => {
      setBusy({ id: invitation.membershipId, accept });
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
        queryClient.invalidateQueries({ queryKey: ["madrasti"] }),
      ]);
    },
    onError: (error) => {
      setActionError(
        error instanceof InvitationConsentUnavailableError
          ? t("invitations.unavailable")
          : t(errorKey(error)),
      );
    },
    onSettled: () => setBusy(null),
  });

  if (bundled === undefined && invitations.isLoading) return null;

  const bundledError = bundled !== undefined && !bundled.ok;
  if (bundledError || (bundled === undefined && invitations.isError)) {
    // Fail closed and honest: until the consent RPCs are deployed the
    // invitee is told acceptance is not enabled yet — never auto-joined
    // through the old bulk claim as a fallback.
    const unavailable =
      bundledError && bundled !== undefined
        ? bundled.unavailable
        : invitations.error instanceof InvitationConsentUnavailableError;
    return (
      <section aria-label={t("invitations.title")} className="notebook-surface p-6">
        <h2 className="mb-2 flex items-center gap-2 font-bold">
          <span className="grid size-11 place-items-center rounded-[14px] bg-chip-amber text-chip-amber-foreground">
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
            onClick={() => (onRetryBundled ? onRetryBundled() : void invitations.refetch())}
          >
            {t("common.retry")}
          </Button>
        ) : null}
      </section>
    );
  }

  const rows = bundled?.ok ? bundled.data : (invitations.data ?? []);
  if (rows.length === 0 && !notice) return null;

  return (
    <section aria-label={t("invitations.title")} className="notebook-surface p-6">
      <h2 className="mb-2 flex items-center gap-2 font-bold">
        <span className="grid size-11 place-items-center rounded-[14px] bg-chip-amber text-chip-amber-foreground">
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
          const rowBusy = busy?.id === invitation.membershipId;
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
                  <ActionButton
                    size="sm"
                    disabled={rowBusy}
                    phase={rowBusy && busy?.accept ? "working" : undefined}
                    workingLabel={t("invitations.working")}
                    onAction={() => respond.mutateAsync({ invitation, accept: true })}
                  >
                    {t("invitations.accept")}
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    variant="outline"
                    disabled={rowBusy}
                    phase={rowBusy && !busy?.accept ? "working" : undefined}
                    workingLabel={t("invitations.working")}
                    onAction={() => respond.mutateAsync({ invitation, accept: false })}
                  >
                    {t("invitations.reject")}
                  </ActionButton>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

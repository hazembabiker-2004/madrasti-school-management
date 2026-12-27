import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { Text } from "react-native";

import {
  Btn,
  Card,
  Field,
  rtl,
  Screen,
  StateView,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import {
  formatPortalCode,
  normalizePortalCode,
  type FamilyInvitation,
} from "@/lib/madrasti/family";
import {
  fetchMyInvitations,
  redeemPortalCode,
  respondToInvitation,
} from "@/lib/madrasti/family-api";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import { stripBidiControls } from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

/**
 * قبول دعوة المدرسة والربط التلقائي — two explicit paths, neither
 * silent:
 * 1. Portal link code: the school's one-time code (typed, or
 *    carried by the verified https invitation link) is redeemed
 *    only on the big accept tap; the server then links this
 *    account to the school and its child/student record.
 * 2. Membership invitation: explicit accept/reject per
 *    organization (wave324 consent contract).
 * Consent is never queued offline and the code is never stored or
 * logged — it reaches the server now or the screen says it did not.
 */

const STATE_NOTES: Partial<Record<FamilyInvitation["state"], MessageKey>> = {
  expired: "invitationExpired",
  blocked: "invitationBlocked",
  org_inactive: "invitationOrgInactive",
};

export default function InvitationsScreen() {
  const { ready, session, locale, identityKey, reload } = useSession();
  const params = useLocalSearchParams<{ code?: string }>();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // A code arriving on the verified link is prefilled for the
  // explicit accept tap — never redeemed on arrival.
  const [code, setCode] = useState(() =>
    typeof params.code === "string" ? formatPortalCode(params.code) : "",
  );
  const identityRef = useRef(identityKey);
  identityRef.current = identityKey;

  const state = useAsync(
    async () => (session ? fetchMyInvitations() : []),
    [identityKey, Boolean(session)],
  );
  const invitations = state.data ?? [];
  const normalizedCode = normalizePortalCode(code);

  if (ready && !session) return <Redirect href="/login" />;

  async function redeem() {
    if (busyId || !normalizedCode) return;
    const forIdentity = identityKey;
    setBusyId("portal-code");
    setNotice(null);
    setFailed(null);
    try {
      const outcome = await redeemPortalCode(normalizedCode);
      if (identityRef.current !== forIdentity) return;
      if (outcome.ok) {
        setCode("");
        setNotice(t(locale, "portalCodeLinked"));
        router.replace("/(tabs)/me");
        return;
      }
      setFailed(
        t(
          locale,
          outcome.error === "already_linked"
            ? "portalCodeAlreadyLinked"
            : outcome.error === "rate_limited"
              ? "portalCodeRateLimited"
              : "portalCodeInvalid",
        ),
      );
    } catch {
      if (identityRef.current !== forIdentity) return;
      setFailed(t(locale, "invitationActionFailed"));
    } finally {
      if (identityRef.current === forIdentity) setBusyId(null);
    }
  }

  async function respond(invitation: FamilyInvitation, accept: boolean) {
    if (busyId) return;
    const forIdentity = identityKey;
    setBusyId(invitation.membershipId);
    setNotice(null);
    setFailed(null);
    try {
      const outcome = await respondToInvitation(invitation.membershipId, accept);
      if (identityRef.current !== forIdentity) return;
      if (outcome === "active") {
        await reload();
        if (identityRef.current !== forIdentity) return;
        setNotice(t(locale, "invitationAccepted"));
        router.replace("/(tabs)/me");
        return;
      }
      setNotice(t(locale, "invitationRejected"));
      state.reload();
    } catch {
      if (identityRef.current !== forIdentity) return;
      setFailed(t(locale, "invitationActionFailed"));
    } finally {
      if (identityRef.current === forIdentity) setBusyId(null);
    }
  }

  return (
    <Screen locale={locale} title={t(locale, "invitations")}>
      <Text style={[styles.muted, dir.align]}>{t(locale, "invitationsIntro")}</Text>
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={[styles.strong, dir.align]}>
          {notice}
        </Text>
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" style={[styles.strong, dir.align]}>
          {failed}
        </Text>
      ) : null}

      <Card>
        <Text style={[styles.figure, dir.align]} accessibilityRole="header">
          {t(locale, "portalCodeTitle")}
        </Text>
        <Text style={[styles.muted, dir.align]}>{t(locale, "portalCodeIntro")}</Text>
        <Field
          label={t(locale, "portalCodeLabel")}
          value={code}
          onChangeText={(value) => setCode(formatPortalCode(value))}
          maxLength={19}
          autoComplete="off"
          textContentType="none"
          returnKeyType="go"
          onSubmitEditing={() => void redeem()}
          locale={locale}
        />
        <Btn
          label={busyId === "portal-code" ? t(locale, "loading") : t(locale, "portalCodeAccept")}
          busy={busyId === "portal-code"}
          disabled={busyId !== null || !normalizedCode}
          onPress={() => void redeem()}
        />
      </Card>

      {state.loading ? <StateView locale={locale} kind="loading" /> : null}
      {state.error ? (
        <Card>
          <Text style={[styles.muted, dir.align]}>{t(locale, "invitationsFailed")}</Text>
          <Btn label={t(locale, "retry")} tone="ghost" onPress={state.reload} />
        </Card>
      ) : null}
      {!state.loading && !state.error && invitations.length === 0 ? (
        <StateView locale={locale} kind="empty" message={t(locale, "invitationsNone")} />
      ) : null}
      {invitations.map((invitation) => {
        const orgName = stripBidiControls(
          locale === "ar"
            ? invitation.organizationName
            : (invitation.organizationNameEn ?? invitation.organizationName),
        );
        const note = STATE_NOTES[invitation.state];
        const busy = busyId === invitation.membershipId;
        return (
          <Card key={invitation.membershipId}>
            <Text style={[styles.figure, dir.align]} accessibilityRole="header">
              {t(locale, "invitationFrom").replace("{org}", orgName)}
            </Text>
            {note ? <Text style={[styles.muted, dir.align]}>{t(locale, note)}</Text> : null}
            {invitation.state === "pending" ? (
              <>
                <Btn
                  label={busy ? t(locale, "loading") : t(locale, "invitationAccept")}
                  busy={busy}
                  disabled={busyId !== null}
                  onPress={() => void respond(invitation, true)}
                />
                <Btn
                  label={t(locale, "invitationReject")}
                  tone="ghost"
                  disabled={busyId !== null}
                  onPress={() => void respond(invitation, false)}
                />
              </>
            ) : null}
          </Card>
        );
      })}
      <Btn
        label={t(locale, "familyBackToChildren")}
        tone="ghost"
        onPress={() => router.replace("/(tabs)/me")}
      />
    </Screen>
  );
}

import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { Text, View } from "react-native";

import {
  Btn,
  Card,
  Field,
  IconBadge,
  rtl,
  Screen,
  Stamp,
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

  async function redeem(): Promise<boolean> {
    if (busyId || !normalizedCode) return false;
    const forIdentity = identityKey;
    setBusyId("portal-code");
    setNotice(null);
    setFailed(null);
    try {
      const outcome = await redeemPortalCode(normalizedCode);
      if (identityRef.current !== forIdentity) return false;
      if (outcome.ok) {
        setCode("");
        setNotice(t(locale, "portalCodeLinked"));
        router.replace("/(tabs)/me");
        return true;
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
      return false;
    } catch {
      if (identityRef.current !== forIdentity) return false;
      setFailed(t(locale, "invitationActionFailed"));
      return false;
    } finally {
      if (identityRef.current === forIdentity) setBusyId(null);
    }
  }

  async function respond(invitation: FamilyInvitation, accept: boolean): Promise<boolean> {
    if (busyId) return false;
    const forIdentity = identityKey;
    setBusyId(invitation.membershipId);
    setNotice(null);
    setFailed(null);
    try {
      const outcome = await respondToInvitation(invitation.membershipId, accept);
      if (identityRef.current !== forIdentity) return false;
      if (outcome === "active") {
        await reload();
        if (identityRef.current !== forIdentity) return false;
        setNotice(t(locale, "invitationAccepted"));
        router.replace("/(tabs)/me");
        return true;
      }
      setNotice(t(locale, "invitationRejected"));
      state.reload();
      return true;
    } catch {
      if (identityRef.current !== forIdentity) return false;
      setFailed(t(locale, "invitationActionFailed"));
      return false;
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
          label={t(locale, "portalCodeAccept")}
          live
          busyLabel={t(locale, "loading")}
          successLabel={t(locale, "actionDone")}
          errorLabel={t(locale, "actionFailed")}
          busy={busyId === "portal-code"}
          disabled={busyId !== null || !normalizedCode}
          onPress={() => redeem()}
        />
      </Card>

      {state.loading && !state.data ? <StateView locale={locale} kind="loading" /> : null}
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
            <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
              <IconBadge kind="mail" tone="green" size={52} />
              <Text style={[styles.strong, dir.align, { flex: 1 }]} accessibilityRole="header">
                {t(locale, "invitationFrom").replace("{org}", orgName)}
              </Text>
              <Stamp label={t(locale, "daftarName")} rect />
            </View>
            {note ? <Text style={[styles.muted, dir.align]}>{t(locale, note)}</Text> : null}
            {invitation.state === "pending" ? (
              <>
                <Btn
                  label={t(locale, "invitationAccept")}
                  live
                  busyLabel={t(locale, "loading")}
                  successLabel={t(locale, "actionDone")}
                  errorLabel={t(locale, "actionFailed")}
                  busy={busy}
                  disabled={busyId !== null}
                  onPress={() => respond(invitation, true)}
                />
                <Btn
                  label={t(locale, "invitationReject")}
                  tone="danger"
                  live
                  busyLabel={t(locale, "loading")}
                  successLabel={t(locale, "actionDone")}
                  errorLabel={t(locale, "actionFailed")}
                  disabled={busyId !== null}
                  onPress={() => respond(invitation, false)}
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

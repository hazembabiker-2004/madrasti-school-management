import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  Btn,
  Card,
  Field,
  fontFamily,
  rtl,
  useMadrastiColors,
  type MadrastiColors,
} from "@/components/madrasti/ui";
import { claimInvitations } from "@/lib/madrasti/api";
import { t } from "@/lib/madrasti/i18n";
import {
  authLinkNeedsConfirmation,
  decodeAuthTokenIdentity,
  looksLikeAuthLink,
  parseAuthLink,
  SET_PASSWORD_REDIRECT,
  validateNewPassword,
  type AuthLink,
} from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";
import { supabase } from "@/lib/madrasti/supabase";

/**
 * Set-password / password-reset screen for invited and recovering users.
 *
 * Entry paths, in order:
 * 1. An Auth return link (invite or recovery) opened as
 *    madrasti://set-password#access_token=…&refresh_token=…&type=…,
 *    madrasti://set-password?code=… (PKCE) or ?token_hash=…&type=… —
 *    parsed strictly (scheme/host/type, V-01), and exchanged for a
 *    session through the one canonical Supabase client only after
 *    explicit confirmation when it would replace an active session
 *    belonging to a different (or unknown) account. Never parsed
 *    into storage by hand and never logged.
 * 2. An already signed-in session (e.g. the invite link signed the user in
 *    first) — the form sets a new password for that account.
 * 3. No session and no link — an honest explanation plus a recovery-link
 *    request. The request answer is deliberately generic (no account
 *    enumeration) and does not claim an email was sent: delivery depends
 *    on the project's SMTP/site-url configuration, which is an operator
 *    step outside this screen.
 */
export default function SetPasswordScreen() {
  const { locale, configured, session, ready } = useSession();
  const colors = useMadrastiColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const dir = rtl(locale);
  const [linkState, setLinkState] = useState<"checking" | "none" | "failed">("checking");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [requested, setRequested] = useState(false);
  const [pending, setPending] = useState<{
    link: NonNullable<AuthLink>;
    currentEmail: string;
    incomingEmail: string | null;
  } | null>(null);
  const seenUrls = useRef(new Set<string>());
  const linkQueue = useRef<Promise<void>>(Promise.resolve());

  async function consumeLink(link: NonNullable<AuthLink>) {
    const incoming = link.kind === "tokens" ? decodeAuthTokenIdentity(link.accessToken) : null;
    const result =
      link.kind === "tokens"
        ? await supabase.auth.setSession({
            access_token: link.accessToken,
            refresh_token: link.refreshToken,
          })
        : link.kind === "code"
          ? await supabase.auth.exchangeCodeForSession(link.code)
          : await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
    const user = result.data?.user ?? result.data?.session?.user ?? null;
    // The identity shown before consumption must be the identity the
    // server actually signed in; a forged token payload ends here.
    if (result.error || !user || (incoming && user.id !== incoming.userId)) {
      if (!result.error && user) await supabase.auth.signOut({ scope: "local" });
      setPending(null);
      setLinkState("failed");
      return;
    }
    setPending(null);
    setLinkState("none");
  }

  useEffect(() => {
    let alive = true;
    async function handle(url: string | null | undefined) {
      if (url) {
        if (seenUrls.current.has(url)) return;
        seenUrls.current.add(url);
      }
      const link = parseAuthLink(url);
      if (!link) {
        if (!alive) return;
        if (looksLikeAuthLink(url)) setLinkState("failed");
        else setLinkState((state) => (state === "checking" ? "none" : state));
        return;
      }
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!alive) return;
      const existing = data.session?.user ?? null;
      const incoming = link.kind === "tokens" ? decodeAuthTokenIdentity(link.accessToken) : null;
      if (authLinkNeedsConfirmation(existing?.id, incoming)) {
        setPending({
          link,
          currentEmail: existing?.email ?? "",
          incomingEmail: incoming?.email ?? null,
        });
        setLinkState("none");
        return;
      }
      await consumeLink(link);
    }
    // Serialize: two links arriving together must not both read the
    // pre-link session and race past the identity confirmation; the
    // second is judged against the session the first one created.
    const enqueue = (url: string | null | undefined) => {
      linkQueue.current = linkQueue.current.then(() => handle(url));
    };
    void Linking.getInitialURL().then(enqueue);
    const subscription = Linking.addEventListener("url", ({ url }) => enqueue(url));
    return () => {
      alive = false;
      subscription.remove();
    };
    // Runs once on mount; consumeLink is read through the first
    // render's closure, which is the render that captured the link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const passwordError = validateNewPassword(password, confirmation);
  const showPasswordError = password.length > 0 || confirmation.length > 0;
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const hasSession = Boolean(session);

  async function submit() {
    if (busy || passwordError || !hasSession) return;
    setBusy(true);
    setFailed(false);
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) {
      setBusy(false);
      setFailed(true);
      return;
    }
    // An invited user who just set a password claims their memberships
    // (confirmed email only; the server re-checks) before entering.
    await claimInvitations(data.user);
    setBusy(false);
    router.replace("/(tabs)");
  }

  async function requestReset() {
    if (busy || !emailValid) return;
    setBusy(true);
    // Generic outcome either way: never reveal whether the email exists,
    // and never claim delivery — SMTP is an operator configuration step.
    await supabase.auth
      .resetPasswordForEmail(email.trim(), { redirectTo: SET_PASSWORD_REDIRECT })
      .then(
        () => undefined,
        () => undefined,
      );
    setBusy(false);
    setRequested(true);
  }

  return (
    <SafeAreaView style={[styles.safe, { direction: dir.direction }]}>
      <View style={styles.cover}>
        <Text style={[styles.appName, dir.align]} accessibilityRole="header">
          {t(locale, "appName")}
        </Text>
        <Text style={[styles.heading, dir.align]}>{t(locale, "setPassword")}</Text>
      </View>
      <Card>
        {!configured ? (
          <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
            {t(locale, "configMissing")}
          </Text>
        ) : null}
        {pending ? (
          <>
            <Text style={[styles.heading, dir.align]}>{t(locale, "setPasswordConfirmTitle")}</Text>
            <Text style={[styles.hint, dir.align]}>
              {pending.currentEmail
                ? pending.incomingEmail
                  ? t(locale, "setPasswordConfirmKnown")
                      .replace("{current}", pending.currentEmail)
                      .replace("{incoming}", pending.incomingEmail)
                  : t(locale, "setPasswordConfirmUnknown").replace(
                      "{current}",
                      pending.currentEmail,
                    )
                : pending.incomingEmail
                  ? t(locale, "setPasswordConfirmFreshKnown").replace(
                      "{incoming}",
                      pending.incomingEmail,
                    )
                  : t(locale, "setPasswordConfirmFreshUnknown")}
            </Text>
            <Btn
              label={t(locale, "setPasswordConfirmContinue")}
              onPress={() => {
                setBusy(true);
                void consumeLink(pending.link).finally(() => setBusy(false));
              }}
              disabled={busy || !configured}
              busy={busy}
            />
            <Btn
              label={t(
                locale,
                pending.currentEmail ? "setPasswordConfirmCancel" : "setPasswordConfirmFreshCancel",
              )}
              onPress={() => {
                setPending(null);
                router.replace(hasSession ? "/(tabs)" : "/login");
              }}
              tone="ghost"
            />
          </>
        ) : hasSession ? (
          <>
            <Text style={[styles.hint, dir.align]}>{t(locale, "setPasswordHint")}</Text>
            {session?.user.email ? (
              <Text style={[styles.hint, dir.align]}>
                {t(locale, "setPasswordFor").replace("{email}", session.user.email)}
              </Text>
            ) : null}
            <Field
              label={t(locale, "newPassword")}
              value={password}
              onChangeText={setPassword}
              secure
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="next"
              error={
                showPasswordError && passwordError === "shortPassword"
                  ? t(locale, "passwordTooShort")
                  : null
              }
              locale={locale}
            />
            <Field
              label={t(locale, "confirmPassword")}
              value={confirmation}
              onChangeText={setConfirmation}
              secure
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="go"
              onSubmitEditing={() => void submit()}
              error={
                showPasswordError && passwordError === "passwordMismatch"
                  ? t(locale, "passwordMismatch")
                  : null
              }
              locale={locale}
            />
            {failed || linkState === "failed" ? (
              <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
                {t(locale, "setPasswordFailed")}
              </Text>
            ) : null}
            <Btn
              label={busy ? t(locale, "loading") : t(locale, "setPassword")}
              onPress={() => void submit()}
              disabled={Boolean(passwordError) || busy || !configured}
              busy={busy}
            />
          </>
        ) : (
          <>
            <Text style={[styles.hint, dir.align]}>
              {!ready || linkState === "checking"
                ? t(locale, "loading")
                : linkState === "failed"
                  ? t(locale, "setPasswordLinkInvalid")
                  : t(locale, "setPasswordNoSession")}
            </Text>
            <Text style={[styles.hint, dir.align]}>{t(locale, "resetRequestHint")}</Text>
            <Field
              label={t(locale, "email")}
              value={email}
              onChangeText={setEmail}
              keyboard="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="go"
              onSubmitEditing={() => void requestReset()}
              error={email.length > 0 && !emailValid ? t(locale, "invalidEmail") : null}
              locale={locale}
            />
            {requested ? (
              <Text accessibilityLiveRegion="polite" style={[styles.hint, dir.align]}>
                {t(locale, "resetRequested")}
              </Text>
            ) : null}
            <Btn
              label={busy ? t(locale, "loading") : t(locale, "resetRequest")}
              onPress={() => void requestReset()}
              disabled={!emailValid || busy || !configured}
              busy={busy}
            />
          </>
        )}
        <Btn
          label={t(locale, "backToLogin")}
          onPress={() => router.replace("/login")}
          tone="ghost"
        />
      </Card>
    </SafeAreaView>
  );
}

function makeStyles(colors: MadrastiColors) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg, padding: 20, justifyContent: "center", gap: 20 },
    cover: {
      borderBottomWidth: 3,
      borderBottomColor: colors.primary,
      paddingBottom: 16,
      gap: 8,
    },
    appName: {
      color: colors.ink,
      fontSize: 32,
      lineHeight: 48,
      fontWeight: "900",
      fontFamily: fontFamily.bold,
    },
    heading: {
      fontSize: 22,
      lineHeight: 34,
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: colors.ink,
    },
    hint: { color: colors.muted, fontSize: 15, lineHeight: 24, fontFamily: fontFamily.regular },
    warn: { color: colors.absent, fontSize: 15, lineHeight: 24, fontFamily: fontFamily.regular },
  });
}

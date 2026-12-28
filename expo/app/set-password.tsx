import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { DaftarMascot, SpeechBubble } from "@/components/madrasti/mosaic-welcome";
import {
  Btn,
  Card,
  Field,
  fontFamily,
  ProgressBar,
  rtl,
  RuledPaper,
  Squiggle,
  useMadrastiColors,
  type MadrastiColors,
} from "@/components/madrasti/ui";
import {
  CAPTCHA_REDIRECT,
  captchaOptions,
  captchaTokenFromRedirect,
  captchaUrlWithState,
  expoCaptchaState,
  isCaptchaAttemptFresh,
} from "@/lib/madrasti/captcha";
import { scaledFontSize, scaledLineHeight, type EffectiveComfort } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { t } from "@/lib/madrasti/i18n";
import {
  enqueueHeldAuthLink,
  isLinkPasswordStateValid,
  LINK_PASSWORD_TTL_MS,
  looksLikeAuthLink,
  parseAuthLink,
  pruneHeldAuthLinks,
  rememberSeenAuthLink,
  SET_PASSWORD_REDIRECT,
  isValidEmailInput,
  MAX_EMAIL_LENGTH,
  MAX_PASSWORD_LENGTH,
  validateNewPassword,
  type AuthLink,
  type HeldAuthLink,
  type LinkPasswordState,
} from "@/lib/madrasti/logic";
import { fetchMyInvitations } from "@/lib/madrasti/family-api";
import { withTimeout } from "@/lib/madrasti/offline-core";
import { changePassword } from "@/lib/madrasti/password-change";
import { useSession } from "@/lib/madrasti/session";
import { supabase } from "@/lib/madrasti/supabase";

/**
 * Set-password / password-reset screen for invited and recovering users.
 *
 * Entry paths, in order:
 * 1. An Auth return link (invite or recovery) opened as
 *    madrasti://set-password?code=… (PKCE) or ?token_hash=…&type=…,
 *    or the prepared https App Link equivalent — parsed strictly
 *    (scheme/host/type), and exchanged for a session through the one
 *    canonical Supabase client only after explicit confirmation.
 *    Fragment access/refresh tokens are refused outright: any app
 *    can claim the custom scheme and harvest a bearer session from
 *    such a link. Credentials are never logged.
 * 2. An already signed-in session — changing the password requires
 *    re-entering the current password (reauthentication), and every
 *    successful change ends sign-in on all other devices.
 * 3. No session and no link — an honest explanation plus a recovery-link
 *    request. The request answer is deliberately generic (no account
 *    enumeration) and does not claim an email was sent: delivery depends
 *    on the project's SMTP/site-url configuration, which is an operator
 *    step outside this screen.
 */
type PendingLink = {
  link: NonNullable<AuthLink>;
  // Explicit session-existence flag: an existing user may have no
  // e-mail on the session, and that must never read as a fresh
  // sign-in. currentEmail is display-only.
  hasExistingUser: boolean;
  currentEmail: string;
  incomingEmail: string | null;
};

export default function SetPasswordScreen() {
  const { locale, configured, session, ready } = useSession();
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const styles = useMemo(() => makeStyles(colors, effective), [colors, effective]);
  const dir = rtl(locale);
  const [linkState, setLinkState] = useState<"checking" | "none" | "failed">("checking");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [failureKind, setFailureKind] = useState<"reauth" | "update" | "revoke" | null>(null);
  // Set only when this screen's session came from a just-consumed
  // single-use link (the link itself is the reauthentication), and
  // bound to THAT user + consumption time (pentest5): a bare boolean
  // outlived session switches — the next user inherited "no current
  // password needed" — and never expired.
  const [linkPassword, setLinkPassword] = useState<LinkPasswordState>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [requested, setRequested] = useState(false);
  // Inert unless EXPO_PUBLIC_CAPTCHA_URL is configured (pentest3 #14):
  // the recovery request carries a Captcha token exactly like sign-in,
  // bound to a one-time attempt state (pentest3 #9).
  const [captcha] = useState(expoCaptchaState);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaNotice, setCaptchaNotice] = useState<"required" | "config" | null>(null);
  const [pending, setPending] = useState<PendingLink | null>(null);
  const [queuedLinks, setQueuedLinks] = useState(0);
  const seenUrls = useRef<string[]>([]);
  const linkQueue = useRef<Promise<void>>(Promise.resolve());
  // Mirrors of pending/waiting for the serialized queue tasks, which
  // run outside render and must see the latest confirmation state.
  const pendingRef = useRef<PendingLink | null>(null);
  const waitingUrlsRef = useRef<HeldAuthLink[]>([]);
  const aliveRef = useRef(true);

  function updatePending(next: PendingLink | null) {
    pendingRef.current = next;
    setPending(next);
  }

  async function consumeLink(link: NonNullable<AuthLink>) {
    // Deadline-bounded (pentest5): a hung exchange must fail visibly,
    // not spin forever. The fetch layer aborts the socket too.
    const result = await withTimeout(
      link.kind === "code"
        ? supabase.auth.exchangeCodeForSession(link.code)
        : supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type }),
      20_000,
    ).catch(() => ({ data: { user: null, session: null }, error: new Error("timeout") }));
    const user = result.data?.user ?? result.data?.session?.user ?? null;
    if (result.error || !user) {
      if (!result.error && user) await supabase.auth.signOut({ scope: "local" });
      updatePending(null);
      setLinkState("failed");
      return;
    }
    setLinkPassword({ userId: user.id, consumedAt: Date.now() });
    updatePending(null);
    setLinkState("none");
  }

  async function processLink(url: string | null | undefined) {
    const link = parseAuthLink(url);
    if (!link) {
      if (!aliveRef.current) return;
      if (looksLikeAuthLink(url)) setLinkState("failed");
      else setLinkState((state) => (state === "checking" ? "none" : state));
      return;
    }
    const { data } = await withTimeout(supabase.auth.getSession(), 10_000).catch(() => ({
      data: { session: null },
    }));
    if (!aliveRef.current) return;
    const existing = data.session?.user ?? null;
    // Always confirm: with fragment tokens refused, the account
    // behind a code/token_hash is unknowable before verification.
    updatePending({
      link,
      hasExistingUser: existing !== null,
      currentEmail: existing?.email ?? "",
      incomingEmail: null,
    });
    setLinkState("none");
  }

  // Links that arrived while a confirmation was on screen wait here,
  // in arrival order, and are judged one at a time against the
  // session the previous decision left behind -- never written over
  // the pending link silently.
  async function drainWaitingLinks() {
    // Held links expire (pentest3 #15): stale credential material is
    // dropped, never offered for confirmation after its TTL.
    waitingUrlsRef.current = pruneHeldAuthLinks(waitingUrlsRef.current, Date.now());
    setQueuedLinks(waitingUrlsRef.current.length);
    while (aliveRef.current && pendingRef.current === null && waitingUrlsRef.current.length > 0) {
      const [next, ...rest] = waitingUrlsRef.current;
      waitingUrlsRef.current = rest;
      setQueuedLinks(waitingUrlsRef.current.length);
      if (!next) break;
      await processLink(next.url);
      waitingUrlsRef.current = pruneHeldAuthLinks(waitingUrlsRef.current, Date.now());
      setQueuedLinks(waitingUrlsRef.current.length);
    }
  }

  async function handleUrl(url: string | null | undefined) {
    if (url) {
      if (seenUrls.current.includes(url)) return;
      seenUrls.current = rememberSeenAuthLink(seenUrls.current, url);
    }
    if (pendingRef.current !== null && url && (parseAuthLink(url) || looksLikeAuthLink(url))) {
      waitingUrlsRef.current = enqueueHeldAuthLink(waitingUrlsRef.current, url, Date.now());
      setQueuedLinks(waitingUrlsRef.current.length);
      return;
    }
    await processLink(url);
    await drainWaitingLinks();
  }

  // Every link task -- arrival, confirmation consume, cancel -- runs
  // through this one queue. A rejected task is reported and the chain
  // stays alive for the next link instead of breaking silently.
  function enqueueLinkTask(task: () => Promise<void>) {
    linkQueue.current = linkQueue.current.then(task).catch((error: unknown) => {
      console.error(error);
      if (aliveRef.current) setLinkState("failed");
    });
  }

  useEffect(() => {
    aliveRef.current = true;
    // Serialize: two links arriving together must not both read the
    // pre-link session and race past the identity confirmation; the
    // second is judged against the session the first one created.
    void Linking.getInitialURL()
      .then((url) => enqueueLinkTask(() => handleUrl(url)))
      .catch((error: unknown) => {
        console.error(error);
        if (aliveRef.current) setLinkState("failed");
      });
    const subscription = Linking.addEventListener("url", ({ url }) =>
      enqueueLinkTask(() => handleUrl(url)),
    );
    return () => {
      aliveRef.current = false;
      subscription.remove();
    };
    // Runs once on mount; the queue tasks read refs and stable state
    // setters, so the first render's closures stay correct.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const passwordError = validateNewPassword(password, confirmation);
  const showPasswordError = password.length > 0 || confirmation.length > 0;
  const emailValid = isValidEmailInput(email);
  const hasSession = Boolean(session);
  // Link mode only for the exact user who consumed the link, briefly
  // (pentest5). Any other session must reauthenticate with the
  // current password.
  const linkConsumed = isLinkPasswordStateValid(linkPassword, session?.user.id);
  // Identity change clears every typed secret and the link state in
  // the same render (adjust-state pattern): nothing typed for one
  // account is submitted for another.
  const [stateIdentity, setStateIdentity] = useState(session?.user.id ?? null);
  if (stateIdentity !== (session?.user.id ?? null)) {
    setStateIdentity(session?.user.id ?? null);
    setPassword("");
    setConfirmation("");
    setCurrentPassword("");
    setLinkPassword(null);
    setFailureKind(null);
    setFailed(false);
    setCaptchaToken(null);
  }
  // Link mode expires on screen too, not only at submit.
  useEffect(() => {
    if (!linkPassword) return;
    const remaining = LINK_PASSWORD_TTL_MS - (Date.now() - linkPassword.consumedAt);
    if (remaining <= 0) {
      setLinkPassword(null);
      return;
    }
    const timer = setTimeout(() => setLinkPassword(null), remaining);
    return () => clearTimeout(timer);
  }, [linkPassword]);

  async function submit() {
    if (busy || passwordError || !hasSession || !session) return;
    if (!linkConsumed && !currentPassword) return;
    // Pentest4 (wave333 مفتاح العتمة #4): changing the password with
    // the current one reauthenticates through a real sign-in, which
    // the server rejects without a Captcha token when Captcha is
    // enabled. Mirror requestReset: refuse locally with the same
    // notices instead of failing at the server every time. Link mode
    // performs no sign-in and needs no token.
    if (!linkConsumed && captcha.kind === "invalid") {
      setCaptchaNotice("config");
      return;
    }
    if (!linkConsumed && captcha.kind === "on" && !captchaToken) {
      setCaptchaNotice("required");
      return;
    }
    setBusy(true);
    setFailed(false);
    setFailureKind(null);
    setCaptchaNotice(null);
    const result = await changePassword({
      auth: supabase.auth,
      mode: linkConsumed ? "link" : "current",
      userId: session.user.id,
      email: session.user.email ?? null,
      currentPassword: linkConsumed ? undefined : currentPassword,
      newPassword: password,
      captchaToken: linkConsumed ? null : captchaToken,
    });
    // Captcha tokens are single-use; a retry needs a fresh check.
    if (!linkConsumed) setCaptchaToken(null);
    if (!result.ok) {
      setBusy(false);
      setFailed(true);
      setFailureKind(result.stage === "revoke-others" ? "revoke" : result.stage);
      return;
    }
    // Setting a password never accepts invitations automatically
    // (wave324 vuln 7); consent is explicit per organization. After
    // an invite/recovery link, a pending invitation is offered at
    // once on its own screen — one explicit accept links the
    // account to the school and its child, no code to type. A
    // failed lookup never blocks entry; the invitation stays
    // reachable from «أبنائي»/«صفحتي» and its notification.
    if (linkConsumed) {
      const pending = await fetchMyInvitations()
        .then((rows) => rows.some((row) => row.state === "pending"))
        .catch(() => false);
      if (pending) {
        setBusy(false);
        router.replace("/invitations");
        return;
      }
    }
    setBusy(false);
    router.replace("/(tabs)");
  }

  async function verifyCaptcha() {
    if (captcha.kind !== "on" || busy) return;
    setCaptchaNotice(null);
    // Lazy imports mirror login.tsx (static imports break the bun test
    // renderer). A fresh random state binds this attempt; without it
    // the round-trip does not start, and a stale return is refused.
    const WebBrowser = await import("expo-web-browser").catch(() => null);
    const Crypto = await import("expo-crypto").catch(() => null);
    const attempt = Crypto ? Crypto.randomUUID() : null;
    const issuedAt = Date.now();
    const url = attempt ? captchaUrlWithState(captcha.url, attempt) : null;
    const result =
      WebBrowser && url
        ? await WebBrowser.openAuthSessionAsync(url, CAPTCHA_REDIRECT).catch(() => null)
        : null;
    const token =
      result?.type === "success" && isCaptchaAttemptFresh(issuedAt, Date.now())
        ? captchaTokenFromRedirect(result.url, attempt)
        : null;
    setCaptchaToken(token);
    if (!token) setCaptchaNotice("required");
  }

  async function requestReset() {
    if (busy || !emailValid) return;
    if (captcha.kind === "invalid") {
      setCaptchaNotice("config");
      return;
    }
    if (captcha.kind === "on" && !captchaToken) {
      setCaptchaNotice("required");
      return;
    }
    setBusy(true);
    setCaptchaNotice(null);
    // Generic outcome either way: never reveal whether the email exists,
    // and never claim delivery — SMTP is an operator configuration step.
    await withTimeout(
      supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: SET_PASSWORD_REDIRECT,
        ...(captchaOptions(captchaToken) ?? {}),
      }),
      20_000,
    ).then(
      () => undefined,
      () => undefined,
    );
    // Captcha tokens are single-use; a retry needs a fresh check.
    setCaptchaToken(null);
    setBusy(false);
    setRequested(true);
  }

  return (
    <SafeAreaView style={[styles.safe, { direction: dir.direction }]}>
      <RuledPaper holes />
      <View style={styles.cover}>
        <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
          <DaftarMascot size={84} pose="key" />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <SpeechBubble>{t(locale, "daftarName")}</SpeechBubble>
            <Text style={[styles.appName, dir.align]} accessibilityRole="header">
              {t(locale, "setPassword")}
            </Text>
            <Squiggle width={130} />
          </View>
        </View>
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
              {pending.hasExistingUser
                ? pending.currentEmail
                  ? pending.incomingEmail
                    ? t(locale, "setPasswordConfirmKnown")
                        .replace("{current}", pending.currentEmail)
                        .replace("{incoming}", pending.incomingEmail)
                    : t(locale, "setPasswordConfirmUnknown").replace(
                        "{current}",
                        pending.currentEmail,
                      )
                  : pending.incomingEmail
                    ? t(locale, "setPasswordConfirmSessionKnown").replace(
                        "{incoming}",
                        pending.incomingEmail,
                      )
                    : t(locale, "setPasswordConfirmSessionUnknown")
                : pending.incomingEmail
                  ? t(locale, "setPasswordConfirmFreshKnown").replace(
                      "{incoming}",
                      pending.incomingEmail,
                    )
                  : t(locale, "setPasswordConfirmFreshUnknown")}
            </Text>
            {queuedLinks > 0 ? (
              <Text style={[styles.hint, dir.align]} accessibilityLiveRegion="polite">
                {t(locale, "setPasswordLinkQueued")}
              </Text>
            ) : null}
            <Btn
              label={t(locale, "setPasswordConfirmContinue")}
              onPress={() => {
                const link = pending.link;
                setBusy(true);
                enqueueLinkTask(async () => {
                  try {
                    await consumeLink(link);
                    await drainWaitingLinks();
                  } finally {
                    setBusy(false);
                  }
                });
              }}
              disabled={busy || !configured}
              busy={busy}
            />
            <Btn
              label={t(
                locale,
                pending.hasExistingUser
                  ? "setPasswordConfirmCancel"
                  : "setPasswordConfirmFreshCancel",
              )}
              onPress={() => {
                const staySignedIn = hasSession;
                enqueueLinkTask(async () => {
                  updatePending(null);
                  // A waiting link gets its own confirmation instead
                  // of being dropped by the navigation away.
                  if (waitingUrlsRef.current.length > 0) await drainWaitingLinks();
                  else router.replace(staySignedIn ? "/(tabs)" : "/login");
                });
              }}
              disabled={busy}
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
            {!linkConsumed ? (
              <>
                <Text style={[styles.hint, dir.align]}>{t(locale, "currentPasswordHint")}</Text>
                <Field
                  label={t(locale, "currentPassword")}
                  value={currentPassword}
                  onChangeText={(value) => setCurrentPassword(value.slice(0, MAX_PASSWORD_LENGTH))}
                  maxLength={MAX_PASSWORD_LENGTH}
                  secure
                  autoComplete="password"
                  textContentType="password"
                  returnKeyType="next"
                  locale={locale}
                />
              </>
            ) : null}
            <Field
              label={t(locale, "newPassword")}
              value={password}
              onChangeText={(value) => setPassword(value.slice(0, MAX_PASSWORD_LENGTH))}
              maxLength={MAX_PASSWORD_LENGTH}
              secure
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="next"
              error={
                showPasswordError && passwordError === "shortPassword"
                  ? t(locale, "passwordTooShort")
                  : showPasswordError && passwordError === "longPassword"
                    ? t(locale, "passwordTooLong")
                    : null
              }
              locale={locale}
            />
            {password.length > 0 ? (
              <View style={{ gap: 6 }}>
                <View style={[dir.row, { justifyContent: "space-between" }]}>
                  <Text style={[styles.hint, dir.align]}>{t(locale, "passwordStrength")}</Text>
                  <Text style={[styles.hint, dir.align]}>
                    {t(
                      locale,
                      password.length >= 14
                        ? "passwordStrong"
                        : password.length >= 10
                          ? "passwordMedium"
                          : "passwordWeak",
                    )}
                  </Text>
                </View>
                <ProgressBar
                  ratio={Math.min(1, password.length / 14)}
                  tone={password.length >= 10 ? "green" : "amber"}
                  label={t(locale, "passwordStrength")}
                />
                <Text style={[styles.hint, dir.align]}>ⓘ {t(locale, "passwordRule")}</Text>
              </View>
            ) : null}
            <Field
              label={t(locale, "confirmPassword")}
              value={confirmation}
              onChangeText={(value) => setConfirmation(value.slice(0, MAX_PASSWORD_LENGTH))}
              maxLength={MAX_PASSWORD_LENGTH}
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
                {t(
                  locale,
                  failureKind === "reauth"
                    ? "passwordChangeReauthFailed"
                    : failureKind === "revoke"
                      ? "passwordChangedOthersKept"
                      : "setPasswordFailed",
                )}
              </Text>
            ) : null}
            {!linkConsumed && captcha.kind === "invalid" ? (
              <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
                {t(locale, "captchaConfigError")}
              </Text>
            ) : !linkConsumed && captchaNotice === "required" ? (
              <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
                {t(locale, "captchaRequired")}
              </Text>
            ) : null}
            {!linkConsumed && captcha.kind === "on" ? (
              <Btn
                label={t(locale, captchaToken ? "captchaDone" : "captchaVerify")}
                onPress={() => void verifyCaptcha()}
                disabled={busy || !configured || Boolean(captchaToken)}
                tone="ghost"
              />
            ) : null}
            <Btn
              label={busy ? t(locale, "loading") : t(locale, "setPassword")}
              onPress={() => void submit()}
              disabled={
                Boolean(passwordError) || busy || !configured || (!linkConsumed && !currentPassword)
              }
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
              onChangeText={(value) => setEmail(value.slice(0, MAX_EMAIL_LENGTH))}
              maxLength={MAX_EMAIL_LENGTH}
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
            {captcha.kind === "invalid" || captchaNotice === "config" ? (
              <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
                {t(locale, "captchaConfigError")}
              </Text>
            ) : captchaNotice === "required" ? (
              <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
                {t(locale, "captchaRequired")}
              </Text>
            ) : null}
            {captcha.kind === "on" ? (
              <Btn
                label={t(locale, captchaToken ? "captchaDone" : "captchaVerify")}
                onPress={() => void verifyCaptcha()}
                disabled={busy || !configured || Boolean(captchaToken)}
                tone="ghost"
              />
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

function makeStyles(colors: MadrastiColors, eff: EffectiveComfort) {
  const fs = (base: number) => scaledFontSize(base, eff);
  const lh = (base: number) => scaledLineHeight(base, eff);
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg, padding: 20, justifyContent: "center", gap: 20 },
    cover: { gap: 8 },
    appName: {
      color: colors.inkNavy,
      fontSize: fs(28),
      lineHeight: lh(28),
      fontWeight: "900",
      fontFamily: fontFamily.bold,
    },
    heading: {
      fontSize: fs(22),
      lineHeight: lh(22),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: colors.ink,
    },
    hint: {
      color: colors.muted,
      fontSize: fs(15),
      lineHeight: lh(15),
      fontFamily: fontFamily.regular,
    },
    warn: {
      color: colors.absent,
      fontSize: fs(15),
      lineHeight: lh(15),
      fontFamily: fontFamily.regular,
    },
  });
}

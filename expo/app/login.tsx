import { router } from "expo-router";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { DaftarMascot, SpeechBubble } from "@/components/madrasti/mosaic-welcome";
import { PublicPageLinks } from "@/components/madrasti/public-pages";
import {
  Btn,
  Card,
  Field,
  fontFamily,
  rtl,
  RuledPaper,
  Squiggle,
  Stamp,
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
import { isValidEmailInput, MAX_EMAIL_LENGTH, MAX_PASSWORD_LENGTH } from "@/lib/madrasti/logic";
import { withTimeout } from "@/lib/madrasti/offline-core";
import { useSession } from "@/lib/madrasti/session";
import { supabase } from "@/lib/madrasti/supabase";

export default function LoginScreen() {
  const { locale, configured, toggleLocale } = useSession();
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const styles = useMemo(() => makeStyles(colors, effective), [colors, effective]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"credentials" | "connection" | null>(null);
  // Inert unless EXPO_PUBLIC_CAPTCHA_URL is configured (see lib/madrasti/captcha.ts).
  const [captcha] = useState(expoCaptchaState);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaNotice, setCaptchaNotice] = useState<"required" | "config" | null>(null);
  const dir = rtl(locale);

  const emailError =
    email.length > 0 && !isValidEmailInput(email) ? t(locale, "invalidEmail") : null;
  const passwordError =
    password.length > 0 && password.length < 6 ? t(locale, "shortPassword") : null;
  const valid =
    !emailError &&
    !passwordError &&
    isValidEmailInput(email) &&
    password.length >= 6 &&
    password.length <= MAX_PASSWORD_LENGTH;

  async function verifyCaptcha() {
    if (captcha.kind !== "on" || busy) return;
    setCaptchaNotice(null);
    // Lazy: static expo-web-browser/expo-crypto imports break the bun
    // test renderer. The one-time state binds the returned token to
    // this attempt (V-08); without it the round-trip does not start.
    const WebBrowser = await import("expo-web-browser").catch(() => null);
    const Crypto = await import("expo-crypto").catch(() => null);
    const attempt = Crypto ? Crypto.randomUUID() : null;
    const issuedAt = Date.now();
    const url = attempt ? captchaUrlWithState(captcha.url, attempt) : null;
    const result =
      WebBrowser && url
        ? await WebBrowser.openAuthSessionAsync(url, CAPTCHA_REDIRECT).catch(() => null)
        : null;
    // A stale return is refused, exactly as on set-password (pentest3 #9).
    const token =
      result?.type === "success" && isCaptchaAttemptFresh(issuedAt, Date.now())
        ? captchaTokenFromRedirect(result.url, attempt)
        : null;
    setCaptchaToken(token);
    if (!token) setCaptchaNotice("required");
  }

  async function signIn(): Promise<boolean> {
    if (!valid || busy) return false;
    if (captcha.kind === "invalid") {
      setCaptchaNotice("config");
      return false;
    }
    if (captcha.kind === "on" && !captchaToken) {
      setCaptchaNotice("required");
      return false;
    }
    setBusy(true);
    setFailed(null);
    setCaptchaNotice(null);
    const options = captchaOptions(captchaToken);
    // Deadline-bounded (pentest5): a hung sign-in fails visibly
    // instead of spinning forever; the fetch layer aborts the socket.
    const { data, error } = await withTimeout(
      supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
        ...(options ? { options } : {}),
      }),
      20_000,
    ).catch(() => ({ data: { user: null, session: null }, error: new Error("timeout") }));
    // Captcha tokens are single-use; a retry needs a fresh check.
    setCaptchaToken(null);
    if (error) {
      setBusy(false);
      // A network/timeout failure is دفتر tripping, not wrong
      // credentials: say so in human words and offer a real retry.
      const message = error.message ?? "";
      setFailed(/timeout|network|fetch|connection/i.test(message) ? "connection" : "credentials");
      return false;
    }
    // No automatic invitation claim (wave324 vuln 7): each organization
    // invitation needs the invitee's explicit accept/reject.
    setBusy(false);
    router.replace("/(tabs)");
    return true;
  }

  return (
    <SafeAreaView style={[styles.safe, { direction: dir.direction }]}>
      <RuledPaper holes />
      <View style={styles.cover}>
        <View style={[dir.row, { alignItems: "center", justifyContent: "space-between" }]}>
          <SpeechBubble>{t(locale, "greetingWelcome")}</SpeechBubble>
          <Stamp label={t(locale, "stampSudan")} />
        </View>
        <View style={{ alignItems: "center" }}>
          <DaftarMascot size={116} />
        </View>
        <Text style={[styles.appName, dir.align]} accessibilityRole="header">
          {t(locale, "appName")}
        </Text>
        <Squiggle tone="rose" width={150} />
        <Text style={[styles.tagline, dir.align]}>{t(locale, "tagline")}</Text>
      </View>
      <Card>
        <Text style={[styles.heading, dir.align]}>{t(locale, "login")}</Text>
        {!configured ? (
          <View style={styles.connectionSheet}>
            <DaftarMascot size={72} pose="trip" />
            <Text accessibilityRole="header" style={[styles.heading, dir.align]}>
              {t(locale, "connectionTitle")}
            </Text>
            <Text accessibilityRole="alert" style={[styles.connectionBody, dir.align]}>
              {t(locale, "configMissing")}
            </Text>
          </View>
        ) : null}
        <Field
          label={t(locale, "email")}
          value={email}
          onChangeText={(value) => setEmail(value.slice(0, MAX_EMAIL_LENGTH))}
          maxLength={MAX_EMAIL_LENGTH}
          keyboard="email-address"
          autoComplete="email"
          textContentType="emailAddress"
          returnKeyType="next"
          error={emailError}
          locale={locale}
        />
        <Field
          label={t(locale, "password")}
          value={password}
          onChangeText={(value) => setPassword(value.slice(0, MAX_PASSWORD_LENGTH))}
          maxLength={MAX_PASSWORD_LENGTH}
          secure
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void signIn()}
          error={passwordError}
          locale={locale}
        />
        {failed === "connection" ? (
          <View style={styles.connectionSheet}>
            <DaftarMascot size={64} pose="trip" />
            <Text accessibilityRole="alert" style={[styles.connectionBody, dir.align]}>
              {t(locale, "connectionReason")}
            </Text>
          </View>
        ) : failed ? (
          <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
            {t(locale, "loginFailed")}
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
          label={t(locale, failed === "connection" ? "connectionRetry" : "signIn")}
          live
          busyLabel={t(locale, "loading")}
          successLabel={t(locale, "actionDone")}
          errorLabel={t(locale, "actionFailed")}
          onPress={() => signIn()}
          disabled={!valid || busy || !configured}
          busy={busy}
        />
        <Btn
          label={t(locale, "forgotPassword")}
          onPress={() => router.push("/set-password")}
          tone="ghost"
        />
        <Btn label={t(locale, "language")} onPress={toggleLocale} tone="ghost" />
      </Card>
      {/* Public pages stay reachable before sign-in: download, about,
          privacy and the developer, as quiet ghost links under the form. */}
      <View style={styles.publicLinks}>
        <PublicPageLinks locale={locale} />
      </View>
    </SafeAreaView>
  );
}

function makeStyles(colors: MadrastiColors, eff: EffectiveComfort) {
  const fs = (base: number) => scaledFontSize(base, eff);
  const lh = (base: number) => scaledLineHeight(base, eff);
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg, padding: 20, justifyContent: "center", gap: 16 },
    // Notebook cover: paper, a stamp-red م in a ruled box, double rule below.
    cover: { gap: 6 },
    appName: {
      color: colors.inkNavy,
      fontSize: fs(44),
      lineHeight: lh(44),
      fontWeight: "900",
      fontFamily: fontFamily.display,
    },
    tagline: {
      color: colors.muted,
      fontSize: fs(16),
      lineHeight: lh(16),
      fontFamily: fontFamily.regular,
    },
    heading: {
      fontSize: fs(22),
      lineHeight: lh(22),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: colors.ink,
    },
    connectionSheet: { alignItems: "center", gap: 8, paddingVertical: 4 },
    connectionBody: {
      color: colors.text,
      fontSize: fs(17),
      lineHeight: lh(17),
      fontFamily: fontFamily.regular,
    },
    warn: {
      color: colors.absent,
      fontSize: fs(16),
      lineHeight: lh(16),
      fontFamily: fontFamily.regular,
    },
    publicLinks: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      gap: 8,
    },
  });
}

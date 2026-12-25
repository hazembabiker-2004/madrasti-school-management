import { router } from "expo-router";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PublicPageLinks } from "@/components/madrasti/public-pages";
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
import {
  CAPTCHA_REDIRECT,
  captchaOptions,
  captchaTokenFromRedirect,
  captchaUrlWithState,
  expoCaptchaState,
} from "@/lib/madrasti/captcha";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";
import { supabase } from "@/lib/madrasti/supabase";

export default function LoginScreen() {
  const { locale, configured, toggleLocale } = useSession();
  const colors = useMadrastiColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Inert unless EXPO_PUBLIC_CAPTCHA_URL is configured (see lib/madrasti/captcha.ts).
  const [captcha] = useState(expoCaptchaState);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaNotice, setCaptchaNotice] = useState<"required" | "config" | null>(null);
  const dir = rtl(locale);

  const emailError =
    email.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ? t(locale, "invalidEmail")
      : null;
  const passwordError =
    password.length > 0 && password.length < 6 ? t(locale, "shortPassword") : null;
  const valid = !emailError && !passwordError && email.trim().length > 0 && password.length >= 6;

  async function verifyCaptcha() {
    if (captcha.kind !== "on" || busy) return;
    setCaptchaNotice(null);
    // Lazy: static expo-web-browser/expo-crypto imports break the bun
    // test renderer. The one-time state binds the returned token to
    // this attempt (V-08); without it the round-trip does not start.
    const WebBrowser = await import("expo-web-browser").catch(() => null);
    const Crypto = await import("expo-crypto").catch(() => null);
    const attempt = Crypto ? Crypto.randomUUID() : null;
    const url = attempt ? captchaUrlWithState(captcha.url, attempt) : null;
    const result =
      WebBrowser && url
        ? await WebBrowser.openAuthSessionAsync(url, CAPTCHA_REDIRECT).catch(() => null)
        : null;
    const token = result?.type === "success" ? captchaTokenFromRedirect(result.url, attempt) : null;
    setCaptchaToken(token);
    if (!token) setCaptchaNotice("required");
  }

  async function signIn() {
    if (!valid || busy) return;
    if (captcha.kind === "invalid") {
      setCaptchaNotice("config");
      return;
    }
    if (captcha.kind === "on" && !captchaToken) {
      setCaptchaNotice("required");
      return;
    }
    setBusy(true);
    setFailed(false);
    setCaptchaNotice(null);
    const options = captchaOptions(captchaToken);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
      ...(options ? { options } : {}),
    });
    // Captcha tokens are single-use; a retry needs a fresh check.
    setCaptchaToken(null);
    if (error) {
      setBusy(false);
      setFailed(true);
      return;
    }
    // Claim pending invitations only for a confirmed email (the server
    // re-checks); failure must not block sign-in, mirroring the web login.
    await claimInvitations(data.user);
    setBusy(false);
    router.replace("/(tabs)");
  }

  return (
    <SafeAreaView style={[styles.safe, { direction: dir.direction }]}>
      <View style={styles.cover}>
        <Text style={styles.mark} accessibilityElementsHidden>
          م
        </Text>
        <Text style={[styles.appName, dir.align]} accessibilityRole="header">
          {t(locale, "appName")}
        </Text>
        <Text style={[styles.tagline, dir.align]}>{t(locale, "tagline")}</Text>
      </View>
      <Card>
        <Text style={[styles.heading, dir.align]}>{t(locale, "login")}</Text>
        {!configured ? (
          <Text accessibilityRole="alert" style={[styles.warn, dir.align]}>
            {t(locale, "configMissing")}
          </Text>
        ) : null}
        <Field
          label={t(locale, "email")}
          value={email}
          onChangeText={setEmail}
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
          onChangeText={setPassword}
          secure
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void signIn()}
          error={passwordError}
          locale={locale}
        />
        {failed ? (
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
          label={busy ? t(locale, "loading") : t(locale, "signIn")}
          onPress={() => void signIn()}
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

function makeStyles(colors: MadrastiColors) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg, padding: 20, justifyContent: "center", gap: 20 },
    // Notebook cover: paper, a stamp-red م in a ruled box, double rule below.
    cover: {
      borderBottomWidth: 3,
      borderBottomColor: colors.primary,
      paddingBottom: 16,
      gap: 8,
    },
    mark: {
      color: colors.stamp,
      borderWidth: 2,
      borderColor: colors.stamp,
      borderRadius: 4,
      alignSelf: "flex-start",
      paddingHorizontal: 10,
      paddingVertical: 2,
      fontSize: 22,
      lineHeight: 34,
      fontWeight: "900",
      fontFamily: fontFamily.bold,
      overflow: "hidden",
    },
    appName: {
      color: colors.ink,
      fontSize: 36,
      lineHeight: 54,
      fontWeight: "900",
      fontFamily: fontFamily.bold,
    },
    tagline: { color: colors.muted, fontSize: 16, lineHeight: 26, fontFamily: fontFamily.regular },
    heading: {
      fontSize: 22,
      lineHeight: 34,
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: colors.ink,
    },
    warn: { color: colors.absent, fontSize: 15, lineHeight: 24, fontFamily: fontFamily.regular },
    publicLinks: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      gap: 8,
    },
  });
}

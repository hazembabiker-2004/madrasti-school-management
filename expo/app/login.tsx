import { router } from "expo-router";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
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
  const dir = rtl(locale);

  const emailError =
    email.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ? t(locale, "invalidEmail")
      : null;
  const passwordError =
    password.length > 0 && password.length < 6 ? t(locale, "shortPassword") : null;
  const valid = !emailError && !passwordError && email.trim().length > 0 && password.length >= 6;

  async function signIn() {
    if (!valid || busy) return;
    setBusy(true);
    setFailed(false);
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setBusy(false);
    if (error) setFailed(true);
    else router.replace("/(tabs)");
  }

  return (
    <SafeAreaView style={styles.safe}>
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
        <Btn
          label={busy ? t(locale, "loading") : t(locale, "signIn")}
          onPress={() => void signIn()}
          disabled={!valid || busy || !configured}
          busy={busy}
        />
        <Btn label={t(locale, "language")} onPress={toggleLocale} tone="ghost" />
      </Card>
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
      fontWeight: "900",
      fontFamily: fontFamily.bold,
      overflow: "hidden",
    },
    appName: { color: colors.ink, fontSize: 36, fontWeight: "900", fontFamily: fontFamily.bold },
    tagline: { color: colors.muted, fontSize: 16, fontFamily: fontFamily.regular },
    heading: { fontSize: 22, fontWeight: "800", fontFamily: fontFamily.bold, color: colors.ink },
    warn: { color: colors.absent, fontSize: 15, fontFamily: fontFamily.regular },
  });
}

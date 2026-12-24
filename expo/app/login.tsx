import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Btn, Card, colors, Field, rtl } from "@/components/madrasti/ui";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";
import { supabase } from "@/lib/madrasti/supabase";

export default function LoginScreen() {
  const { locale, configured, toggleLocale } = useSession();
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
      <View style={styles.hero}>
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
          error={emailError}
          locale={locale}
        />
        <Field
          label={t(locale, "password")}
          value={password}
          onChangeText={setPassword}
          secure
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
        />
        <Btn label={t(locale, "language")} onPress={toggleLocale} tone="ghost" />
      </Card>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg, padding: 20, justifyContent: "center", gap: 20 },
  hero: {
    backgroundColor: colors.navy,
    borderRadius: 28,
    padding: 28,
    gap: 8,
  },
  appName: { color: "#fff", fontSize: 40, fontWeight: "900" },
  tagline: { color: "#c7d4f2", fontSize: 17 },
  heading: { fontSize: 22, fontWeight: "800", color: colors.navy },
  warn: { color: colors.absent, fontSize: 15 },
});

import { router, Stack } from "expo-router";
import { Text, View } from "react-native";

import { DaftarMascot } from "@/components/madrasti/mosaic-welcome";
import {
  Btn,
  rtl,
  Screen,
  Squiggle,
  Stamp,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";

/**
 * 404 of the reference images: huge navy «404» with a hand squiggle,
 * دفتر searching the open register, red «غير موجودة» stamp, one clear
 * way home and a support link — on the same ruled paper as every page.
 */
export default function NotFoundScreen() {
  const { locale } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const colors = useMadrastiColors();
  return (
    <>
      <Stack.Screen options={{ title: t(locale, "notFoundTitle"), headerShown: false }} />
      <Screen locale={locale} title={t(locale, "notFoundTitle")}>
        <View style={{ alignItems: "center", gap: 10, paddingTop: 12 }}>
          <Text
            accessibilityRole="header"
            style={{
              color: colors.inkNavy,
              fontSize: 92,
              lineHeight: 140,
              fontWeight: "800",
              fontFamily: styles.figure.fontFamily,
              textAlign: "center",
            }}
          >
            404
          </Text>
          <Squiggle tone="rose" width={170} />
          <DaftarMascot size={150} pose="search" />
          <Stamp label={t(locale, "stampNotFound")} tone="rose" />
          <Text style={[styles.strong, dir.align, { textAlign: "center" }]}>
            {t(locale, "notFoundBody")}
          </Text>
        </View>
        <Btn label={t(locale, "notFoundHome")} onPress={() => router.replace("/")} />
        <Btn label={t(locale, "contactUs")} tone="ghost" onPress={() => router.push("/privacy")} />
      </Screen>
    </>
  );
}

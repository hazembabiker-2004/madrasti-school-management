import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { Btn, Card, rtl, Screen, useMadrastiStyles } from "@/components/madrasti/ui";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";

/**
 * A lost route lands on a register sheet, not the stock Expo template:
 * the same paper, double rule and stamp voice as every other screen,
 * in the app's own language, with one clear way back to the morning.
 */
export default function NotFoundScreen() {
  const { locale } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  return (
    <>
      <Stack.Screen options={{ title: t(locale, "notFoundTitle"), headerShown: false }} />
      <Screen locale={locale} title={t(locale, "notFoundTitle")}>
        <Card>
          <Text style={[styles.strong, dir.align]}>{t(locale, "notFoundBody")}</Text>
          <Btn label={t(locale, "notFoundHome")} onPress={() => router.replace("/")} />
        </Card>
      </Screen>
    </>
  );
}

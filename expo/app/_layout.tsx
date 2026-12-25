// Subpath imports: the package root re-exports all nine weights, which
// would bundle ~1.7MB of fonts for the two weights actually used.
import { NotoSansArabic_400Regular } from "@expo-google-fonts/noto-sans-arabic/400Regular";
import { NotoSansArabic_700Bold } from "@expo-google-fonts/noto-sans-arabic/700Bold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useMadrastiColors } from "@/components/madrasti/ui";
import { DirectionProvider, resolveDirection } from "@/lib/madrasti/direction";
import { OfflineBanner } from "@/lib/madrasti/offline-banner";
import { SessionProvider, useSession } from "@/lib/madrasti/session";
import { ReduceMotionSync } from "@/lib/motion";

export default function RootLayout() {
  const colors = useMadrastiColors();
  // Arabic font from @expo-google-fonts/noto-sans-arabic (OFL-1.1, see
  // assets/fonts/README.md), registered under the family names used by
  // components/madrasti/ui.tsx. If loading fails the app still renders
  // with the platform Arabic fallback rather than hanging on a blank
  // screen.
  const [fontsLoaded, fontError] = useFonts({
    NotoSansArabic: NotoSansArabic_400Regular,
    "NotoSansArabic-Bold": NotoSansArabic_700Bold,
  });

  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

  return (
    <SafeAreaProvider>
      <SessionProvider>
        <ReduceMotionSync />
        <StatusBar style="auto" />
        <RootStack />
      </SessionProvider>
    </SafeAreaProvider>
  );
}

/**
 * The navigation root carries the app locale's direction (never the
 * device's), so every screen, header and tab bar lays out from the
 * same reading start. See lib/madrasti/direction.ts.
 */
function RootStack() {
  const colors = useMadrastiColors();
  const { locale } = useSession();
  const dir = resolveDirection(locale);
  // App-switcher privacy cover: when the app leaves the foreground an
  // opaque cover replaces the school data in the task snapshot. This
  // is a JS mitigation — iOS takes its snapshot as the app resigns
  // active, so a native snapshot/FLAG_SECURE plugin would be stronger;
  // no such native module is in the bundle, and adding one needs a
  // native build to verify. The cover also hides data from a casual
  // glance at the switcher on both platforms.
  const [covered, setCovered] = useState(AppState.currentState !== "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      setCovered(next !== "active");
    });
    return () => subscription.remove();
  }, []);
  return (
    <DirectionProvider locale={locale}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {/* The connection strip owns the top safe-area inset for every
            screen; Screen (components/madrasti/ui) therefore adds none. */}
        <OfflineBanner locale={locale} />
        <View style={{ flex: 1 }}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.bg, direction: dir.direction },
              headerStyle: { backgroundColor: colors.card },
              headerTintColor: colors.ink,
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="login" />
            <Stack.Screen name="set-password" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="search" options={{ headerShown: true, title: "" }} />
            <Stack.Screen name="invoices" options={{ headerShown: true, title: "" }} />
          </Stack>
        </View>
        {covered ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: colors.bg,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: colors.ink, fontSize: 28, fontWeight: "800" }}>
              {locale === "ar" ? "مدرستي" : "Madrasti"}
            </Text>
          </View>
        ) : null}
      </View>
    </DirectionProvider>
  );
}

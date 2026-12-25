// Subpath imports: the package root re-exports all nine weights, which
// would bundle ~1.7MB of fonts for the two weights actually used.
import { NotoSansArabic_400Regular } from "@expo-google-fonts/noto-sans-arabic/400Regular";
import { NotoSansArabic_700Bold } from "@expo-google-fonts/noto-sans-arabic/700Bold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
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
      </View>
    </DirectionProvider>
  );
}

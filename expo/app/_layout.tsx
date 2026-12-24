import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useMadrastiColors } from "@/components/madrasti/ui";
import { SessionProvider } from "@/lib/madrasti/session";

export default function RootLayout() {
  const colors = useMadrastiColors();
  // Bundled Arabic font (OFL-1.1, see assets/fonts/README.md). If loading
  // fails the app still renders with the platform Arabic fallback rather
  // than hanging on a blank screen.
  const [fontsLoaded, fontError] = useFonts({
    NotoSansArabic: require("../assets/fonts/NotoSansArabic-Regular.ttf"),
    "NotoSansArabic-Bold": require("../assets/fonts/NotoSansArabic-Bold.ttf"),
  });

  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="auto" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
            headerStyle: { backgroundColor: colors.card },
            headerTintColor: colors.ink,
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="login" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="search" options={{ headerShown: true, title: "" }} />
          <Stack.Screen name="invoices" options={{ headerShown: true, title: "" }} />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}

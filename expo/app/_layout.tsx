import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { SessionProvider } from "@/lib/madrasti/session";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false }}>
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

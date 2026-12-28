// Self-hosted subset fonts (SPEC §3): Plex body 400/500/600 + Kufi
// headings 700/800 from assets/fonts/ (assembled from ../fonts-src/
// text parts by ../scripts/assemble-fonts.mjs) — see its README for
// source, licence (OFL-1.1) and regeneration. No font package.
import IBMPlexSansArabicMedium from "@/assets/fonts/IBMPlexSansArabic-Medium.ttf";
import IBMPlexSansArabicRegular from "@/assets/fonts/IBMPlexSansArabic-Regular.ttf";
import IBMPlexSansArabicSemiBold from "@/assets/fonts/IBMPlexSansArabic-SemiBold.ttf";
import NotoKufiArabicBold from "@/assets/fonts/NotoKufiArabic-Bold.ttf";
import NotoKufiArabicExtraBold from "@/assets/fonts/NotoKufiArabic-ExtraBold.ttf";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Text, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { OpeningMosaic } from "@/components/madrasti/mosaic-welcome";
import { FirstRunWelcome } from "@/components/madrasti/onboarding";
import { useMadrastiColors } from "@/components/madrasti/ui";
import { resolvePaletteName } from "@/lib/madrasti/comfort";
import { ComfortProvider, useComfort } from "@/lib/madrasti/comfort-provider";
import { DirectionProvider, resolveDirection } from "@/lib/madrasti/direction";
import { t } from "@/lib/madrasti/i18n";
import { OfflineBanner } from "@/lib/madrasti/offline-banner";
import { openingName, shouldShowOpening } from "@/lib/madrasti/opening";
import { SessionProvider, useSession } from "@/lib/madrasti/session";
import { ReduceMotionSync } from "@/lib/motion";

export default function RootLayout() {
  // Comfort (font size, simple mode, sun contrast, manual appearance)
  // wraps everything, including the opening mosaic and login: a
  // person who needs large text needs it before signing in too.
  return (
    <ComfortProvider>
      <RootLayoutInner />
    </ComfortProvider>
  );
}

function RootLayoutInner() {
  const colors = useMadrastiColors();
  const systemScheme = useColorScheme();
  const { preferences } = useComfort();
  const paletteName = resolvePaletteName(preferences, systemScheme);
  // Registered under the family names components/madrasti/theme.ts
  // tokens reference. If loading fails the app still renders with
  // the platform Arabic fallback rather than hanging on a blank
  // screen.
  const [fontsLoaded, fontError] = useFonts({
    IBMPlexSansArabic: IBMPlexSansArabicRegular,
    "IBMPlexSansArabic-Medium": IBMPlexSansArabicMedium,
    "IBMPlexSansArabic-SemiBold": IBMPlexSansArabicSemiBold,
    "NotoKufiArabic-Bold": NotoKufiArabicBold,
    "NotoKufiArabic-ExtraBold": NotoKufiArabicExtraBold,
  });

  if (!fontsLoaded && !fontError) {
    // First thing on screen, before anything else can render: دفتر
    // waves while «مدرستي» assembles as mosaic (platform font until
    // the Arabic font lands; no school name before sign-in, ever).
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <OpeningMosaic locale="ar" name={t("ar", "appName")} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <SessionProvider>
        <ReduceMotionSync />
        <StatusBar style={paletteName === "dark" ? "light" : "dark"} />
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
  const { locale, ready, session, ctx, error, cachedOrgName } = useSession();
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
  // Opening mosaic: covers session restore and the context load
  // right after sign-in (school name from the local cache), then
  // lifts immediately. The first-run welcome waits underneath it.
  const opening = shouldShowOpening({
    ready,
    signedIn: session !== null,
    contextReady: ctx !== null,
    contextError: error,
  });
  const openingTitle = openingName({
    signedIn: session !== null,
    cachedOrgName,
    appName: t(locale, "appName"),
  });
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
            <Stack.Screen name="invitations" />
            <Stack.Screen name="family/index" />
            <Stack.Screen name="family/[studentId]" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="search" options={{ headerShown: true, title: "" }} />
            <Stack.Screen name="invoices" options={{ headerShown: true, title: "" }} />
          </Stack>
        </View>
        {opening ? (
          <OpeningMosaic locale={locale} name={openingTitle} />
        ) : (
          <FirstRunWelcome locale={locale} />
        )}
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
              zIndex: 50,
            }}
          >
            <Text style={{ color: colors.ink, fontSize: 28, lineHeight: 44, fontWeight: "800" }}>
              {locale === "ar" ? "مدرستي" : "Madrasti"}
            </Text>
          </View>
        ) : null}
      </View>
    </DirectionProvider>
  );
}

import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { MosaicName, WavingDaftar } from "./mosaic-welcome";
import { fontFamily, useMadrastiColors } from "./theme";
import { Btn } from "./ui";
import { resolveDirection } from "@/lib/madrasti/direction";
import { t } from "@/lib/madrasti/i18n";
import type { Locale } from "@/lib/madrasti/logic";
import {
  isLastOnboardingPage,
  nextOnboardingIndex,
  ONBOARDING_PAGES,
  ONBOARDING_SEEN_KEY,
  ONBOARDING_SEEN_VALUE,
  parseOnboardingSeen,
  previousOnboardingIndex,
} from "@/lib/madrasti/opening";

/**
 * First-run welcome: دفتر walks the new person through the register,
 * section by section — the index tabs of a bound school ledger, ruled
 * lines, the red margin, the double rule. Original to Madrasti's
 * notebook identity; no borrowed mascot routine, no generic cards.
 * Skippable from every page, and shown once per device: finishing or
 * skipping writes the plain seen-flag (opening.ts) and it never
 * returns, signed in or out, until wipe-all clears it.
 */
export function FirstRunWelcome({ locale }: { locale: Locale }) {
  // null = storage has not answered yet; render nothing rather than
  // flashing the welcome at someone who already saw it.
  const [seen, setSeen] = useState<boolean | null>(null);
  const [index, setIndex] = useState(0);
  const finishing = useRef(false);
  const colors = useMadrastiColors();
  const dir = resolveDirection(locale);

  useEffect(() => {
    let cancelled = false;
    // Lazy: a static AsyncStorage import pulls native code into the
    // bun test renderer (same reason login.tsx lazy-loads its modules).
    void import("@react-native-async-storage/async-storage")
      .then(async (mod) => {
        const value = await mod.default.getItem(ONBOARDING_SEEN_KEY).catch(() => null);
        if (!cancelled) setSeen(parseOnboardingSeen(value));
      })
      .catch(() => {
        // Storage unreadable: do not trap the person behind a welcome
        // whose seen-flag could never be written either.
        if (!cancelled) setSeen(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function finish() {
    if (finishing.current) return;
    finishing.current = true;
    setSeen(true);
    void import("@react-native-async-storage/async-storage")
      .then((mod) => mod.default.setItem(ONBOARDING_SEEN_KEY, ONBOARDING_SEEN_VALUE))
      .catch(() => undefined);
  }

  if (seen !== false) return null;

  const page = ONBOARDING_PAGES[index] ?? ONBOARDING_PAGES[0];
  if (!page) return null;
  const last = isLastOnboardingPage(index);
  const margin =
    dir.marginEdge === "right"
      ? { borderRightWidth: 4, borderRightColor: colors.margin }
      : { borderLeftWidth: 4, borderLeftColor: colors.margin };

  return (
    <View
      style={[
        {
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: colors.bg,
          direction: dir.direction,
          zIndex: 30,
        },
        margin,
      ]}
    >
      <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom", "left", "right"]}>
        {/* Ledger index tabs: one tab per section, the open section
            raised on the paper like a thumb index in a bound register. */}
        <View
          style={[dir.row, { paddingHorizontal: 16, paddingTop: 12, gap: 6 }]}
          accessibilityLabel={t(locale, "onboardingPageOf")
            .replace("{page}", String(index + 1))
            .replace("{total}", String(ONBOARDING_PAGES.length))}
        >
          {ONBOARDING_PAGES.map((entry, i) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={t(locale, entry.titleKey)}
              accessibilityState={{ selected: i === index }}
              onPress={() => setIndex(i)}
              style={{
                flex: 1,
                minHeight: 44,
                justifyContent: "center",
                alignItems: "center",
                borderTopLeftRadius: 8,
                borderTopRightRadius: 8,
                borderWidth: 1,
                borderBottomWidth: i === index ? 0 : 1,
                borderColor: colors.border,
                backgroundColor: i === index ? colors.card : "transparent",
                paddingHorizontal: 4,
              }}
            >
              <Text
                style={{
                  color: i === index ? colors.primary : colors.muted,
                  fontSize: 13,
                  lineHeight: 21,
                  fontFamily: fontFamily.bold,
                  textAlign: "center",
                }}
              >
                {String(i + 1)}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={{ height: 1, backgroundColor: colors.border, marginHorizontal: 16 }} />

        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            paddingHorizontal: 28,
            paddingVertical: 24,
            gap: 16,
            alignItems: "center",
          }}
        >
          <WavingDaftar size={120} />
          {index === 0 ? <MosaicName name={t(locale, "appName")} fontSize={30} /> : null}
          <Text
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontSize: 24,
              lineHeight: 38,
              fontWeight: "800",
              fontFamily: fontFamily.bold,
              textAlign: "center",
            }}
          >
            {t(locale, page.titleKey)}
          </Text>
          <View style={{ alignSelf: "stretch", gap: 3 }}>
            <View style={{ height: 3, backgroundColor: colors.primary }} />
            <View style={{ height: 1, backgroundColor: colors.brass }} />
          </View>
          <Text
            style={{
              color: colors.muted,
              fontSize: 16,
              lineHeight: 27,
              fontFamily: fontFamily.regular,
              textAlign: "center",
            }}
          >
            {t(locale, page.bodyKey)}
          </Text>
          {/* Ruled lines under the entry, as on the register page. */}
          <View style={{ alignSelf: "stretch", gap: 14, paddingTop: 6 }}>
            {[0, 1, 2].map((line) => (
              <View key={line} style={{ height: 1, backgroundColor: colors.border }} />
            ))}
          </View>
        </ScrollView>

        <View style={{ paddingHorizontal: 20, paddingBottom: 16, gap: 10 }}>
          <Btn
            label={last ? t(locale, "onboardingStart") : t(locale, "continue")}
            onPress={() => (last ? finish() : setIndex(nextOnboardingIndex(index)))}
          />
          <View style={[dir.row, { justifyContent: "space-between", alignItems: "center" }]}>
            {index > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(locale, "back")}
                onPress={() => setIndex(previousOnboardingIndex(index))}
                style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
              >
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: 15,
                    lineHeight: 24,
                    fontFamily: fontFamily.bold,
                  }}
                >
                  {t(locale, "back")}
                </Text>
              </Pressable>
            ) : (
              <View />
            )}
            {!last ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(locale, "onboardingSkip")}
                onPress={finish}
                style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
              >
                <Text
                  style={{
                    color: colors.muted,
                    fontSize: 15,
                    lineHeight: 24,
                    fontFamily: fontFamily.regular,
                  }}
                >
                  {t(locale, "onboardingSkip")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

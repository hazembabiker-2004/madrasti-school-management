// The دفتر download sheet in Expo, mirroring the web sheet
// (src/components/app/DownloadProgress.tsx): دفتر carries the sheet
// while its ruled rows check off — only as real bytes/items land.
// Without a known total the rows breathe in turn and the sheet
// names what arrived instead of inventing a percent. The stamp
// lands only in the done phase, after the file is really saved or
// the page really opened. Transform/opacity on the native driver,
// fewer rows on lite, and everything rests still under reduced
// motion. Any future Expo download/export renders this sheet with
// downloadProgressView; today it serves opening the download page.

import { useEffect, useRef } from "react";
import { Animated, Text, View } from "react-native";

import { DaftarMascot } from "@/components/madrasti/mosaic-welcome";
import { fontFamily, rtl, useMadrastiColors } from "@/components/madrasti/ui";
import { scaledFontSize, scaledLineHeight } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { formatMiB, type DownloadProgressView } from "@/lib/madrasti/download-progress";
import { t } from "@/lib/madrasti/i18n";
import { formatNumber, type Locale } from "@/lib/madrasti/logic";
import { useReduceMotion } from "@/lib/motion";
import { isLite } from "@/lib/variant";

function SheetRow({
  index,
  checked,
  waiting,
  animate,
}: {
  index: number;
  checked: boolean;
  waiting: boolean;
  animate: boolean;
}) {
  const colors = useMadrastiColors();
  const breathe = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!waiting || !animate) {
      breathe.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(index * 110),
        Animated.timing(breathe, {
          toValue: 1,
          duration: isLite ? 420 : 550,
          useNativeDriver: true,
        }),
        Animated.timing(breathe, {
          toValue: 0,
          duration: isLite ? 420 : 550,
          useNativeDriver: true,
        }),
        Animated.delay(Math.max(0, 1100 - index * 110)),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [animate, breathe, index, waiting]);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
    >
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 3,
          borderWidth: 1,
          borderColor: checked ? colors.primary : colors.border,
          backgroundColor: checked ? colors.primary : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? (
          <Text style={{ color: colors.onPrimary, fontSize: 11, fontWeight: "800" }}>✓</Text>
        ) : null}
      </View>
      <Animated.View
        style={{
          flex: 1,
          height: 8,
          borderRadius: 2,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          backgroundColor: checked ? colors.primary : colors.border,
          opacity: waiting
            ? breathe.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.9] })
            : checked
              ? 0.35
              : 0.55,
        }}
      />
    </View>
  );
}

export function DownloadSheet({
  locale,
  view,
  name,
  headlineOverride,
}: {
  locale: Locale;
  view: DownloadProgressView;
  name: string;
  /** For operations that are not byte transfers (opening a page). */
  headlineOverride?: string;
}) {
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const reduceMotion = useReduceMotion();
  const dir = rtl(locale);
  const font = scaledFontSize(15, effective);
  const line = scaledLineHeight(15, effective);
  const small = scaledFontSize(13, effective);
  const smallLine = scaledLineHeight(13, effective);
  const { phase, percent } = view;

  // دفتر steps gently while carrying; still under reduced motion.
  const step = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (phase !== "downloading" || reduceMotion) {
      step.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(step, {
          toValue: 1,
          duration: isLite ? 640 : 900,
          useNativeDriver: true,
        }),
        Animated.timing(step, {
          toValue: 0,
          duration: isLite ? 640 : 900,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, reduceMotion, step]);

  // The stamp lands once when the work really finishes.
  const stampScale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (phase !== "done" || reduceMotion) return;
    stampScale.setValue(1.35);
    Animated.timing(stampScale, {
      toValue: 1,
      duration: isLite ? 180 : 260,
      useNativeDriver: true,
    }).start();
  }, [phase, reduceMotion, stampScale]);

  const headline =
    headlineOverride ??
    (phase === "done"
      ? t(locale, "downloadDone")
      : phase === "error"
        ? t(locale, "downloadFailed")
        : phase === "cancelled"
          ? t(locale, "downloadCancelled")
          : percent === null && view.receivedBytes === 0
            ? t(locale, "downloadPreparing").replace("{name}", name)
            : t(locale, "downloadReceiving").replace("{name}", name));
  const detail =
    phase === "downloading" && view.totalBytes !== null
      ? t(locale, "downloadReceivedOf")
          .replace("{received}", formatMiB(view.receivedBytes))
          .replace("{total}", formatMiB(view.totalBytes))
      : phase === "downloading" && view.receivedBytes > 0
        ? t(locale, "downloadReceivedOnly").replace("{received}", formatMiB(view.receivedBytes))
        : null;

  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: colors.card,
        borderWidth: 1,
        borderColor: colors.borderGreen,
        borderStartWidth: 3,
        borderStartColor: colors.margin,
        borderRadius: 18,
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 10,
      }}
    >
      <View style={[dir.row, { alignItems: "flex-start", gap: 10 }]}>
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            transform: [
              {
                translateY: step.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }),
              },
              {
                rotate: step.interpolate({
                  inputRange: [0, 1],
                  outputRange: ["-1deg", "1deg"],
                }),
              },
            ],
          }}
        >
          <DaftarMascot size={52} />
        </Animated.View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              color: colors.ink,
              fontSize: font,
              lineHeight: line,
              fontWeight: "800",
              fontFamily: fontFamily.bold,
              textAlign: dir.align.textAlign,
            }}
          >
            {headline}
          </Text>
          {detail ? (
            <Text
              style={{
                color: colors.muted,
                fontSize: small,
                lineHeight: smallLine,
                fontFamily: fontFamily.regular,
                textAlign: dir.align.textAlign,
              }}
            >
              {detail}
            </Text>
          ) : null}
        </View>
        {percent !== null && phase === "downloading" ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              borderWidth: 1.5,
              borderColor: colors.primary,
              borderRadius: 999,
              paddingHorizontal: 8,
              paddingVertical: 2,
            }}
          >
            <Text
              style={{
                color: colors.primary,
                fontSize: scaledFontSize(17, effective),
                fontWeight: "800",
                fontFamily: fontFamily.bold,
              }}
            >
              {t(locale, "downloadPercent").replace("{percent}", formatNumber(percent, locale))}
            </Text>
          </View>
        ) : null}
        {phase === "done" ? (
          <Animated.View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              borderWidth: 2,
              borderColor: colors.primary,
              borderRadius: 999,
              paddingHorizontal: 8,
              paddingVertical: 2,
              transform: [{ rotate: "-6deg" }, { scale: stampScale }],
            }}
          >
            <Text
              style={{
                color: colors.primary,
                fontSize: small,
                fontWeight: "800",
                fontFamily: fontFamily.bold,
              }}
            >
              ✓
            </Text>
          </Animated.View>
        ) : null}
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={headline}
        {...(percent === null
          ? {}
          : {
              accessibilityValue: { min: 0, max: 100, now: percent, text: detail ?? undefined },
            })}
        style={{ gap: 5 }}
      >
        {Array.from({ length: view.rows }, (_, row) => (
          <SheetRow
            key={row}
            index={row}
            checked={row < view.checkedRows}
            waiting={phase === "downloading" && percent === null}
            animate={!reduceMotion}
          />
        ))}
      </View>
    </View>
  );
}

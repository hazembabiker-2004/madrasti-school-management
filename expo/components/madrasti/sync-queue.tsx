// The sync queue as دفتر sees it: little register cards waiting in a
// row, advancing toward the stamp while a send is really in flight,
// and دفتر's stamp landing with the honest sent count. Counts come
// from live-ux's syncQueueView (real queue numbers; cards capped for
// weak phones, overflow named). Transform/opacity on the native
// driver only; reduced motion and known-offline rest the cards still
// — visible, never pretending to move.

import { useEffect, useRef } from "react";
import { Animated, Text, View } from "react-native";

import { fontFamily, rtl, useMadrastiColors } from "@/components/madrasti/ui";
import { scaledFontSize, scaledLineHeight } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { t } from "@/lib/madrasti/i18n";
import type { SyncQueueView } from "@/lib/madrasti/live-ux";
import { formatNumber, type Locale } from "@/lib/madrasti/logic";
import { useReduceMotion } from "@/lib/motion";
import { isLite } from "@/lib/variant";

function QueueCard({
  index,
  animate,
  sign,
  review,
}: {
  index: number;
  animate: boolean;
  sign: 1 | -1;
  review: boolean;
}) {
  const colors = useMadrastiColors();
  const step = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!animate) {
      step.setValue(0);
      return;
    }
    // One card at a time leans toward the stamp, in queue order:
    // the front card moves first, the rest follow a beat later.
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(index * 160),
        Animated.timing(step, {
          toValue: 1,
          duration: isLite ? 320 : 480,
          useNativeDriver: true,
        }),
        Animated.timing(step, {
          toValue: 0,
          duration: isLite ? 240 : 360,
          useNativeDriver: true,
        }),
        Animated.delay(Math.max(0, 640 - index * 160)),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [animate, index, step]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 26,
        height: 34,
        borderRadius: 3,
        borderWidth: 1,
        borderColor: review ? colors.stamp : colors.border,
        backgroundColor: colors.card,
        paddingTop: 6,
        paddingHorizontal: 4,
        gap: 3,
        opacity: step.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1] }),
        transform: [
          {
            translateX: step.interpolate({
              inputRange: [0, 1],
              outputRange: [0, sign * 7],
            }),
          },
          {
            rotate: step.interpolate({
              inputRange: [0, 1],
              outputRange: ["0deg", `${sign * -4}deg`],
            }),
          },
        ],
      }}
    >
      <View style={{ height: 2, backgroundColor: colors.primary, opacity: 0.7 }} />
      <View style={{ height: 2, backgroundColor: colors.border }} />
      <View style={{ height: 2, backgroundColor: colors.border, width: "70%" }} />
    </Animated.View>
  );
}

export function SyncQueueStrip({ locale, view }: { locale: Locale; view: SyncQueueView }) {
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const reduceMotion = useReduceMotion();
  const dir = rtl(locale);
  const font = scaledFontSize(13, effective);
  const line = scaledLineHeight(13, effective);
  // Cards advance toward the reading end: left in Arabic, right in
  // English. The stamp sits at that end.
  const sign: 1 | -1 = locale === "ar" ? -1 : 1;

  // دفتر stamps each time the sent count actually grows.
  const stampScale = useRef(new Animated.Value(1)).current;
  const lastDone = useRef(0);
  useEffect(() => {
    if (view.done > lastDone.current && !reduceMotion) {
      stampScale.setValue(1.35);
      Animated.timing(stampScale, {
        toValue: 1,
        duration: isLite ? 180 : 260,
        useNativeDriver: true,
      }).start();
    }
    lastDone.current = view.done;
  }, [reduceMotion, stampScale, view.done]);

  if (view.phase === "idle") return null;

  const chips: { key: string; label: string; color: string }[] = [];
  if (view.waiting > 0) {
    chips.push({
      key: "waiting",
      label: t(locale, "syncWaiting").replace("{count}", formatNumber(view.waiting, locale)),
      color: colors.brass,
    });
  }
  if (view.sending > 0) {
    chips.push({
      key: "sending",
      label: t(locale, "syncSending").replace("{count}", formatNumber(view.sending, locale)),
      color: colors.primary,
    });
  }
  if (view.done > 0) {
    chips.push({
      key: "done",
      label: t(locale, "syncDone").replace("{count}", formatNumber(view.done, locale)),
      color: colors.primary,
    });
  }
  if (view.review > 0) {
    chips.push({
      key: "review",
      label: t(locale, "syncReview").replace("{count}", formatNumber(view.review, locale)),
      color: colors.stamp,
    });
  }
  const label = chips.map((chip) => chip.label).join(" · ");

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityLabel={label}
      style={[dir.row, { alignItems: "center", gap: 10, flexWrap: "wrap" }]}
    >
      {view.cards > 0 ? (
        <View style={[dir.row, { alignItems: "center", gap: 4 }]}>
          {Array.from({ length: view.cards }, (_, i) => (
            <QueueCard
              key={i}
              index={i}
              animate={view.animate}
              sign={sign}
              review={view.phase === "review"}
            />
          ))}
          {view.overflow > 0 ? (
            <Text
              style={{
                color: colors.muted,
                fontSize: font,
                lineHeight: line,
                fontFamily: fontFamily.bold,
              }}
            >
              {t(locale, "syncMoreCards").replace("{count}", formatNumber(view.overflow, locale))}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={[dir.row, { alignItems: "center", gap: 6, flexWrap: "wrap", flex: 1 }]}>
        {chips.map((chip) => (
          <View
            key={chip.key}
            style={{
              borderWidth: 1,
              borderColor: chip.color,
              borderRadius: 999,
              paddingHorizontal: 7,
              paddingVertical: 2,
            }}
          >
            <Text
              style={{
                color: chip.color,
                fontSize: font,
                lineHeight: line,
                fontFamily: fontFamily.bold,
              }}
            >
              {chip.label}
            </Text>
          </View>
        ))}
      </View>
      {view.done > 0 ? (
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
              fontSize: font,
              lineHeight: line,
              fontWeight: "800",
              fontFamily: fontFamily.bold,
            }}
          >
            {t(locale, "syncStamped").replace("{count}", formatNumber(view.done, locale))}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

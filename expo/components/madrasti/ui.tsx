import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { MosaicLoading } from "./mosaic-welcome";
import {
  DEFAULT_COMFORT_PREFERENCES,
  effectiveComfort,
  scaledFontSize,
  scaledLineHeight,
  type EffectiveComfort,
} from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { DirectionProvider, resolveDirection, useDirection } from "@/lib/madrasti/direction";
import { t } from "@/lib/madrasti/i18n";
import {
  ACTION_PHASE_HOLD_MS,
  actionAcceptsTap,
  actionPhaseAfter,
  skeletonLineWidths,
  skeletonRows,
  type ActionPhase,
} from "@/lib/madrasti/live-ux";
import { stripBidiControls, type Locale } from "@/lib/madrasti/logic";
import { useReduceMotion } from "@/lib/motion";
import { isLite } from "@/lib/variant";

import { fontFamily, palettes, useMadrastiColors, type MadrastiColors } from "./theme";

export { colors, fontFamily, palettes, useMadrastiColors, type MadrastiColors } from "./theme";

/**
 * Direction styles for a locale, from the single direction system in
 * lib/madrasti/direction.ts: the root carries `direction`, rows stay
 * plain "row" (Yoga flips them from the reading start), and nothing
 * here consults the device's I18nManager — so no double inversion
 * and the margin rule always sits at the reading start.
 */
export function rtl(locale: Locale) {
  return resolveDirection(locale);
}

export function Screen({
  locale,
  title,
  children,
  action,
}: {
  locale: Locale;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  // A sheet settling on the desk: one short fade/rise on entry,
  // skipped entirely when the person asked for reduced motion.
  const entrance = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled) return;
      if (reduce) {
        entrance.setValue(1);
        return;
      }
      Animated.timing(entrance, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }).start();
    });
    return () => {
      cancelled = true;
    };
  }, [entrance]);
  return (
    <DirectionProvider locale={locale}>
      {/* No top edge: the offline banner in the root layout already
          consumes the top safe-area inset above every screen. */}
      <SafeAreaView
        style={[styles.safe, { direction: dir.direction }]}
        edges={["bottom", "left", "right"]}
      >
        <View style={[styles.header, dir.row]}>
          <Text style={[styles.title, dir.align]} accessibilityRole="header">
            {title}
          </Text>
          {action}
        </View>
        <View style={styles.ruleThick} />
        <View style={styles.ruleThin} />
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Animated.View
            style={{
              gap: 14,
              opacity: entrance,
              transform: [
                {
                  translateY: entrance.interpolate({
                    inputRange: [0, 1],
                    outputRange: [6, 0],
                  }),
                },
              ],
            }}
          >
            {children}
          </Animated.View>
        </ScrollView>
      </SafeAreaView>
    </DirectionProvider>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const styles = useMadrastiStyles();
  const palette = useMadrastiColors();
  const dir = useDirection();
  // Physical margin edge from the app locale (right in Arabic, left
  // in English) — never borderStart, which follows the device.
  const margin =
    dir.marginEdge === "right"
      ? { borderRightWidth: 3, borderRightColor: palette.margin }
      : { borderLeftWidth: 3, borderLeftColor: palette.margin };
  return <View style={[styles.card, { direction: dir.direction }, margin]}>{children}</View>;
}

/**
 * The one action button. With `live`, a promise-returning onPress
 * drives the phase itself: busy tiles + phase text while it runs,
 * دفتر's stamp (✓) on success, a shake + honest text on failure —
 * a resolved `false` (handled failure) stamps error, never success.
 * Duplicate taps are refused while busy and while success is stamped;
 * error rests tappable for retry. Callers that manage their own busy
 * state keep working: `busy` still shows the busy phase, and phase
 * labels are optional. Reduced motion stills every animation; the
 * phase text and symbol always carry the meaning alone.
 */
export function Btn({
  label,
  onPress,
  disabled,
  busy,
  tone = "primary",
  live = false,
  busyLabel,
  successLabel,
  errorLabel,
}: {
  label: string;
  onPress: () => unknown;
  disabled?: boolean;
  busy?: boolean;
  tone?: "primary" | "ghost" | "danger";
  /** Drive busy/success/error phases from the returned promise. */
  live?: boolean;
  busyLabel?: string;
  successLabel?: string;
  errorLabel?: string;
}) {
  const styles = useMadrastiStyles();
  const palette = useMadrastiColors();
  const reduceMotion = useReduceMotion();
  const [phase, setPhase] = useState<ActionPhase>("idle");
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const effective: ActionPhase = busy ? "busy" : phase;
  // Display-only Bidi stripping (pentest5): labels can carry
  // user-controlled names (organizations, sections).
  const shownLabel = stripBidiControls(
    effective === "busy"
      ? (busyLabel ?? label)
      : effective === "success"
        ? (successLabel ?? label)
        : effective === "error"
          ? (errorLabel ?? label)
          : label,
  );

  useEffect(
    () => () => {
      if (holdTimer.current) clearTimeout(holdTimer.current);
    },
    [],
  );

  // Busy tiles breathe; success stamps in; error shakes once.
  const pulse = useRef(new Animated.Value(0)).current;
  const stamp = useRef(new Animated.Value(1)).current;
  const shake = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (effective !== "busy" || reduceMotion) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: isLite ? 640 : 900,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [effective, pulse, reduceMotion]);
  useEffect(() => {
    if (reduceMotion) return;
    if (effective === "success") {
      stamp.setValue(1.4);
      Animated.timing(stamp, { toValue: 1, duration: 240, useNativeDriver: true }).start();
    } else if (effective === "error") {
      Animated.sequence([
        Animated.timing(shake, { toValue: 1, duration: 55, useNativeDriver: true }),
        Animated.timing(shake, { toValue: -1, duration: 55, useNativeDriver: true }),
        Animated.timing(shake, { toValue: 1, duration: 55, useNativeDriver: true }),
        Animated.timing(shake, { toValue: 0, duration: 55, useNativeDriver: true }),
      ]).start();
    }
  }, [effective, reduceMotion, shake, stamp]);

  const settle = (next: "success" | "error") => {
    setPhase(next);
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setPhase("idle"), ACTION_PHASE_HOLD_MS);
  };
  const handlePress = () => {
    if (disabled || !actionAcceptsTap(effective)) return;
    const result = onPress();
    if (!live) return;
    if (result instanceof Promise) {
      setPhase("busy");
      void result.then(
        (value) => settle(actionPhaseAfter(value)),
        () => settle("error"),
      );
    } else if (result === false) {
      settle("error");
    }
  };
  const blocked = Boolean(disabled || effective === "busy" || effective === "success");
  const symbol = effective === "success" ? "✓" : effective === "error" ? "!" : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={shownLabel}
      accessibilityLiveRegion="polite"
      accessibilityState={{ disabled: blocked, busy: effective === "busy" }}
      disabled={blocked}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.btn,
        tone === "primary" && styles.btnPrimary,
        tone === "danger" && styles.btnDanger,
        tone === "ghost" && styles.btnGhost,
        effective === "error" && tone !== "ghost" && styles.btnDanger,
        effective === "error" && tone === "ghost" && { borderColor: palette.stamp },
        pressed && !blocked && styles.btnPressed,
        disabled && styles.btnDim,
      ]}
    >
      <Animated.View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          transform: [
            { translateX: shake.interpolate({ inputRange: [-1, 1], outputRange: [-4, 4] }) },
          ],
        }}
      >
        {effective === "busy" ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ flexDirection: "row", gap: 3 }}
          >
            {[0, 1, 2].map((i) => (
              <Animated.View
                key={i}
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 2,
                  backgroundColor: tone === "ghost" ? palette.primary : palette.onPrimary,
                  opacity: reduceMotion
                    ? 0.7
                    : pulse.interpolate({
                        inputRange: [i / 3, (i + 1) / 3, 1],
                        outputRange: [0.35, 1, 0.35],
                        extrapolate: "clamp",
                      }),
                }}
              />
            ))}
          </View>
        ) : null}
        {symbol ? (
          <Animated.Text
            accessibilityElementsHidden
            style={[
              styles.btnText,
              tone === "ghost" && {
                color: effective === "error" ? palette.stamp : palette.primary,
              },
              { transform: [{ scale: stamp }] },
            ]}
          >
            {symbol}
          </Animated.Text>
        ) : null}
        <Text
          style={[
            styles.btnText,
            tone === "ghost" && styles.btnGhostText,
            effective === "error" && tone === "ghost" && { color: palette.stamp },
          ]}
        >
          {shownLabel}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  color,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  color?: string;
}) {
  const palette = useMadrastiColors();
  const styles = useMadrastiStyles();
  const shownLabel = stripBidiControls(label);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={shownLabel}
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && {
          backgroundColor: color ?? palette.primary,
          borderColor: color ?? palette.primary,
        },
        pressed && styles.chipPressed,
      ]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{shownLabel}</Text>
    </Pressable>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  secure,
  keyboard,
  error,
  locale,
  autoComplete,
  textContentType,
  returnKeyType,
  onSubmitEditing,
  maxLength = 512,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  secure?: boolean;
  keyboard?: "email-address" | "numeric" | "default";
  error?: string | null;
  locale: Locale;
  autoComplete?: "email" | "password" | "new-password" | "off";
  textContentType?: "emailAddress" | "password" | "newPassword" | "none";
  returnKeyType?: "next" | "done" | "search" | "go";
  onSubmitEditing?: () => void;
  /** Hard input ceiling (wave335 Expo-11); callers pass tighter bounds. */
  maxLength?: number;
}) {
  const dir = rtl(locale);
  const palette = useMadrastiColors();
  const styles = useMadrastiStyles();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, dir.align]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={secure}
        keyboardType={keyboard ?? "default"}
        autoCapitalize="none"
        autoComplete={autoComplete}
        textContentType={textContentType}
        returnKeyType={returnKeyType}
        onSubmitEditing={onSubmitEditing}
        maxLength={maxLength}
        placeholderTextColor={palette.muted}
        style={[styles.input, dir.align, dir.writing, error ? styles.inputError : null]}
      />
      {error ? (
        <Text accessibilityRole="alert" style={[styles.errorText, dir.align]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Live skeleton: an empty كشف page breathing while data loads —
 * ruled lines under the margin rule, shaped like the register rows
 * that will land, never like data it does not have. Opacity pulse on
 * the native driver, fewer rows on lite, still under reduced motion,
 * and hidden from screen readers (the mosaic above announces).
 */
export function LiveSkeleton() {
  const palette = useMadrastiColors();
  const dir = useDirection();
  const reduceMotion = useReduceMotion();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      pulse.setValue(0.5);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: isLite ? 700 : 950,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: isLite ? 700 : 950,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);
  const margin =
    dir.marginEdge === "right"
      ? { borderRightWidth: 3, borderRightColor: palette.margin }
      : { borderLeftWidth: 3, borderLeftColor: palette.margin };
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ gap: 10 }}
    >
      {Array.from({ length: skeletonRows(isLite) }, (_, row) => {
        const [first, second] = skeletonLineWidths(row);
        return (
          <Animated.View
            key={row}
            style={[
              {
                backgroundColor: palette.card,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: palette.border,
                padding: 16,
                gap: 10,
                direction: dir.direction,
                opacity: reduceMotion
                  ? 0.75
                  : pulse.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.55 + row * 0.08, 1 - row * 0.08],
                    }),
              },
              margin,
            ]}
          >
            <View
              style={{
                height: 14,
                borderRadius: 3,
                backgroundColor: palette.border,
                width: `${first}%`,
              }}
            />
            <View
              style={{
                height: 11,
                borderRadius: 3,
                backgroundColor: palette.border,
                width: `${second}%`,
                opacity: 0.7,
              }}
            />
          </Animated.View>
        );
      })}
    </View>
  );
}

export function StateView({
  locale,
  kind,
  message,
  onRetry,
  orgName,
}: {
  locale: Locale;
  kind: "loading" | "empty" | "error" | "denied";
  message?: string;
  onRetry?: () => void;
  /** Organization name for the mosaic greeting while loading. */
  orgName?: string | undefined;
}) {
  const styles = useMadrastiStyles();
  if (kind === "loading") {
    // Every wait speaks the one mosaic language: دفتر beside the
    // name assembling tile by tile, ruled-tile progress, no spinner.
    return (
      <View style={{ paddingVertical: 16, gap: 12 }}>
        <MosaicLoading
          locale={locale}
          {...(orgName ? { orgName } : {})}
          {...(message ? { message } : {})}
        />
        <LiveSkeleton />
      </View>
    );
  }
  return (
    <View style={styles.state} accessibilityLiveRegion="polite">
      <Text style={styles.stateText}>
        {message ?? t(locale, kind === "empty" ? "empty" : kind === "denied" ? "denied" : "error")}
      </Text>
      {onRetry ? <Btn label={t(locale, "retry")} onPress={onRetry} tone="ghost" /> : null}
    </View>
  );
}

// Every text style carries an explicit lineHeight of roughly 1.5-1.65x
// its fontSize (the web standard): Arabic ascenders/descenders clip at
// the platform default (~1.2x). Guarded by architecture tests in
// lib/madrasti/logic.test.ts.
function makeStyles(c: MadrastiColors, eff: EffectiveComfort) {
  // In-app font step only; React Native applies the OS font scale on
  // top at render (allowFontScaling is never disabled in this kit),
  // so system text size keeps being respected. minHeight + wrapping
  // text everywhere: the combined scale grows surfaces, never clips.
  const fs = (base: number) => scaledFontSize(base, eff);
  const lh = (base: number) => scaledLineHeight(base, eff);
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    header: {
      flexWrap: "wrap",
      gap: 8,
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 8,
    },
    title: {
      fontSize: fs(24),
      lineHeight: lh(24),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: c.ink,
      flex: 1,
    },
    ruleThick: { height: 3, backgroundColor: c.primary, marginHorizontal: 16 },
    ruleThin: { height: 1, backgroundColor: c.brass, marginHorizontal: 16, marginTop: 2 },
    body: { padding: 16, gap: eff.simpleMode ? 18 : 14, paddingBottom: 32 },
    // A register sheet: paper surface, small paper radius, hairline border
    // and the red margin rule at the start edge. No shadow — paper on a desk.
    card: {
      backgroundColor: c.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.border,
      padding: 16,
      gap: 10,
    },
    btn: {
      minHeight: eff.touchMin,
      borderRadius: 6,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
      paddingVertical: 10,
    },
    btnPrimary: { backgroundColor: c.primary },
    btnDanger: { backgroundColor: c.absent },
    btnGhost: { backgroundColor: "transparent", borderWidth: 1, borderColor: c.border },
    btnDim: { opacity: 0.45 },
    btnPressed: { opacity: 0.82, transform: [{ scale: 0.98 }] },
    btnText: {
      color: c.onPrimary,
      fontSize: fs(16),
      lineHeight: lh(16),
      textAlign: "center",
      fontWeight: "700",
      fontFamily: fontFamily.bold,
    },
    btnGhostText: { color: c.ink },
    // Register marks are squared, not pills: a tick in a box on the كشف.
    chip: {
      minHeight: eff.simpleMode ? 52 : 44,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
      paddingHorizontal: 14,
      paddingVertical: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    chipPressed: { opacity: 0.75, transform: [{ scale: 0.97 }] },
    chipText: {
      color: c.text,
      fontSize: fs(15),
      lineHeight: lh(15),
      fontWeight: "600",
      textAlign: "center",
      fontFamily: fontFamily.bold,
    },
    chipTextSelected: { color: c.onPrimary },
    field: { gap: 6 },
    label: {
      fontSize: fs(15),
      lineHeight: lh(15),
      fontWeight: "700",
      fontFamily: fontFamily.bold,
      color: c.ink,
    },
    input: {
      minHeight: eff.simpleMode ? 60 : 52,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
      paddingHorizontal: 14,
      paddingVertical: 10,
      fontSize: fs(16),
      lineHeight: lh(16),
      fontFamily: fontFamily.regular,
      color: c.text,
    },
    inputError: { borderColor: c.absent },
    errorText: {
      color: c.absent,
      fontSize: fs(14),
      lineHeight: lh(14),
      fontFamily: fontFamily.regular,
    },
    state: { alignItems: "center", gap: 14, paddingVertical: 40, paddingHorizontal: 20 },
    stateText: {
      color: c.muted,
      fontSize: fs(16),
      lineHeight: lh(16),
      textAlign: "center",
      fontFamily: fontFamily.regular,
    },
    rowWrap: { flexWrap: "wrap", gap: 8 },
    muted: { color: c.muted, fontSize: fs(14), lineHeight: lh(14), fontFamily: fontFamily.regular },
    strong: {
      color: c.text,
      fontSize: fs(16),
      lineHeight: lh(16),
      fontWeight: "700",
      fontFamily: fontFamily.bold,
    },
    figure: {
      fontSize: fs(24),
      lineHeight: lh(24),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: c.ink,
    },
  });
}

export type MadrastiStyles = ReturnType<typeof makeStyles>;

/** Static light styles for non-component callers; components use the hook. */
export const styles: MadrastiStyles = makeStyles(
  palettes.light,
  effectiveComfort(DEFAULT_COMFORT_PREFERENCES),
);

export function useMadrastiStyles(): MadrastiStyles {
  const palette = useMadrastiColors();
  const { effective } = useComfort();
  return useMemo(() => makeStyles(palette, effective), [palette, effective]);
}

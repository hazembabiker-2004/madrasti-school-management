import { useEffect, useMemo, useRef, type ReactNode } from "react";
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
import { stripBidiControls, type Locale } from "@/lib/madrasti/logic";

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

export function Btn({
  label,
  onPress,
  disabled,
  busy,
  tone = "primary",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: "primary" | "ghost" | "danger";
}) {
  const styles = useMadrastiStyles();
  // Display-only Bidi stripping (pentest5): labels can carry
  // user-controlled names (organizations, sections).
  const shownLabel = stripBidiControls(label);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={shownLabel}
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        tone === "primary" && styles.btnPrimary,
        tone === "danger" && styles.btnDanger,
        tone === "ghost" && styles.btnGhost,
        pressed && !disabled && !busy && styles.btnPressed,
        (disabled || busy) && styles.btnDim,
      ]}
    >
      <Text style={[styles.btnText, tone === "ghost" && styles.btnGhostText]}>{shownLabel}</Text>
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
      <View style={{ paddingVertical: 16 }}>
        <MosaicLoading
          locale={locale}
          {...(orgName ? { orgName } : {})}
          {...(message ? { message } : {})}
        />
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

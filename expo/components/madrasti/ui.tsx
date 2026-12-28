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

import Svg, { Path } from "react-native-svg";

import {
  chipColors,
  fontFamily,
  palettes,
  useMadrastiColors,
  type ChipTone,
  type MadrastiColors,
} from "./theme";

export {
  chipColors,
  colors,
  fontFamily,
  palettes,
  useMadrastiColors,
  type ChipTone,
  type MadrastiColors,
} from "./theme";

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
  footer,
}: {
  locale: Locale;
  title: string;
  children: ReactNode;
  action?: ReactNode;
  /** Sticky bottom action sheet (attendance «حفظ وإغلاق الكشف»). */
  footer?: ReactNode;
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
        <RuledPaper />
        <View style={[styles.header, dir.row]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.title, dir.align]} accessibilityRole="header">
              {title}
            </Text>
            <Squiggle />
          </View>
          {action}
        </View>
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
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </SafeAreaView>
    </DirectionProvider>
  );
}

export function Card({
  children,
  tone,
}: {
  children: ReactNode;
  /** Pastel-filled card (KPI/hero sheets of the reference images). */
  tone?: ChipTone;
}) {
  const styles = useMadrastiStyles();
  const palette = useMadrastiColors();
  const dir = useDirection();
  const fill = tone ? chipColors(palette, tone) : null;
  return (
    <View
      style={[
        styles.card,
        { direction: dir.direction },
        fill ? { backgroundColor: fill.backgroundColor, borderColor: fill.color } : null,
      ]}
    >
      {children}
    </View>
  );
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
  tone?: "primary" | "ghost" | "danger" | "navy";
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
        tone === "navy" && styles.btnNavy,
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
                  backgroundColor:
                    tone === "ghost"
                      ? palette.primary
                      : tone === "danger"
                        ? palette.stamp
                        : palette.onPrimary,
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
              (tone === "ghost" || tone === "danger") && {
                color: effective === "error" || tone === "danger" ? palette.stamp : palette.primary,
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
            tone === "danger" && styles.btnDangerText,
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
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const glyph = secure
    ? "lock"
    : keyboard === "email-address"
      ? "mail"
      : keyboard === "numeric"
        ? "hash"
        : "pen";
  const tone: ChipTone = secure ? "amber" : keyboard === "email-address" ? "green" : "blue";
  const badge = chipColors(palette, tone);
  return (
    <View style={styles.field}>
      <Text style={[styles.label, dir.align]}>{label}</Text>
      <View
        style={[
          styles.inputWrap,
          dir.row,
          focused && !error ? styles.inputFocused : null,
          error ? styles.inputError : null,
        ]}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.inputBadge, { backgroundColor: badge.backgroundColor }]}
        >
          <GlyphIcon kind={glyph} color={badge.color} size={18} />
        </View>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={secure && !shown}
          keyboardType={keyboard ?? "default"}
          autoCapitalize="none"
          autoComplete={autoComplete}
          textContentType={textContentType}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          maxLength={maxLength}
          placeholder={label}
          placeholderTextColor={palette.muted}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, dir.align, dir.writing]}
        />
        {secure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
            onPress={() => setShown((v) => !v)}
            style={styles.inputEye}
          >
            <Text style={[styles.inputGlyph, { color: palette.muted }]}>{shown ? "◉" : "◎"}</Text>
          </Pressable>
        ) : value.length > 0 && keyboard !== "numeric" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="مسح"
            onPress={() => onChangeText("")}
            style={styles.inputEye}
          >
            <Text style={[styles.inputGlyph, { color: palette.stamp }]}>✕</Text>
          </Pressable>
        ) : null}
      </View>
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
  const margin = {};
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
                borderRadius: 18,
                borderWidth: 1,
                borderColor: palette.borderGreen,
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
      <Squiggle tone={kind === "error" || kind === "denied" ? "rose" : "green"} />
      <Text style={styles.stateText}>
        {message ?? t(locale, kind === "empty" ? "empty" : kind === "denied" ? "denied" : "error")}
      </Text>
      {onRetry ? <Btn label={t(locale, "retry")} onPress={onRetry} tone="ghost" /> : null}
    </View>
  );
}

/** Small drawn glyph set (SPEC §7: line icons in pastel containers). */
export type GlyphKind =
  | "mail"
  | "lock"
  | "hash"
  | "pen"
  | "search"
  | "bell"
  | "calendar"
  | "check"
  | "clock"
  | "book"
  | "chart"
  | "wallet"
  | "shield"
  | "home"
  | "people"
  | "download"
  | "info"
  | "code"
  | "star"
  | "receipt"
  | "bus";

const GLYPH_PATHS: Record<GlyphKind, string> = {
  mail: "M3 6h18v12H3zM3 7l9 6 9-6",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3M12 15v2",
  hash: "M9 4L7 20M17 4l-2 16M4 9h17M3 15h17",
  pen: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  search: "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM16 16l5 5",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l2 3H4zM10 21a2 2 0 0 0 4 0",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  check: "M4 12.5l5 5L20 6.5",
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2",
  book: "M12 6c-2-1.5-5-2-8-1.5v14c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5v-14c-3-.5-6 0-8 1.5zM12 6v14",
  chart: "M5 20V10M12 20V4M19 20v-7",
  wallet: "M3 7h18v12H3zM3 7l3-3h12v3M16 13h2",
  shield: "M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6zM9 12l2 2 4-4",
  home: "M4 11l8-7 8 7M6 10v10h12V10",
  people:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c.8-3 3-4.5 6-4.5s5.2 1.5 6 4.5M16 5a3.5 3.5 0 0 1 0 7M18 15.7c1.6.7 2.6 2 3 4.3",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  info: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8h.01",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  star: "M12 4l2.2 4.8L19.5 10l-3.8 3.6.9 5.2L12 16.4l-4.6 2.4.9-5.2L4.5 10l5.3-1.2z",
  receipt: "M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21zM9 8h6M9 12h6",
  bus: "M5 4h14v13H5zM5 11h14M8 20a1.6 1.6 0 1 0 0-3.2A1.6 1.6 0 0 0 8 20zM16 20a1.6 1.6 0 1 0 0-3.2A1.6 1.6 0 0 0 16 20z",
};

export function GlyphIcon({
  kind,
  color,
  size = 22,
}: {
  kind: GlyphKind;
  color: string;
  size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden>
      <Path
        d={GLYPH_PATHS[kind]}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** Pastel square/circle container for a glyph (SPEC §5 list cards). */
export function IconBadge({
  kind,
  tone = "green",
  size = 48,
  round = false,
}: {
  kind: GlyphKind;
  tone?: ChipTone;
  size?: number;
  round?: boolean;
}) {
  const palette = useMadrastiColors();
  const c = chipColors(palette, tone);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: round ? size / 2 : 14,
        backgroundColor: c.backgroundColor,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <GlyphIcon kind={kind} color={c.color} size={Math.round(size * 0.52)} />
    </View>
  );
}

/**
 * The notebook page itself (SPEC §4): cream paper, ruling every 28pt,
 * red margin rule 18pt from the reading start, optional spiral holes
 * on the end edge for explicit notebook pages. Pure Views, no image,
 * hidden from screen readers and touch.
 */
export function RuledPaper({ holes = false }: { holes?: boolean }) {
  const palette = useMadrastiColors();
  const dir = useDirection();
  const start = dir.marginEdge === "right" ? { right: 18 } : { left: 18 };
  const end = dir.marginEdge === "right" ? { left: 6 } : { right: 6 };
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" }}
    >
      {Array.from({ length: 48 }, (_, i) => (
        <View
          key={i}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 28 * (i + 1),
            height: 1,
            backgroundColor: palette.line,
            opacity: 0.85,
          }}
        />
      ))}
      <View
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          width: 1.5,
          backgroundColor: palette.marginRed,
          opacity: 0.55,
          ...start,
        }}
      />
      {holes
        ? Array.from({ length: 16 }, (_, i) => (
            <View
              key={i}
              style={{
                position: "absolute",
                top: 32 + i * 64,
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: palette.paperDeep,
                borderWidth: 1,
                borderColor: palette.border,
                ...end,
              }}
            />
          ))
        : null}
    </View>
  );
}

/** Hand-drawn pen squiggle under headings (SPEC §3) — never a straight rule. */
export function Squiggle({
  tone = "green",
  width = 120,
}: {
  tone?: "green" | "rose";
  width?: number;
}) {
  const palette = useMadrastiColors();
  return (
    <Svg
      width={width}
      height={8}
      viewBox="0 0 120 8"
      accessibilityElementsHidden
      style={{ marginTop: 2 }}
    >
      <Path
        d="M2 5 C 18 1, 30 8, 46 4 S 78 1, 94 5 S 112 7, 118 3"
        fill="none"
        stroke={tone === "rose" ? palette.marginRed : palette.primary}
        strokeWidth={3}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Section heading with squiggle, as «قائمة هذا الصباح» in the images. */
export function SectionTitle({ children }: { children: string }) {
  const styles = useMadrastiStyles();
  const dir = useDirection();
  return (
    <View>
      <Text style={[styles.sectionTitle, dir.align]} accessibilityRole="header">
        {stripBidiControls(children)}
      </Text>
      <Squiggle width={96} />
    </View>
  );
}

/** Pastel status pill (SPEC §5): meaning-locked colors, icon optional. */
export function StatusChip({
  label,
  tone = "green",
  icon,
}: {
  label: string;
  tone?: ChipTone;
  icon?: GlyphKind;
}) {
  const palette = useMadrastiColors();
  const styles = useMadrastiStyles();
  const c = chipColors(palette, tone);
  return (
    <View style={[styles.statusChip, { backgroundColor: c.backgroundColor }]}>
      {icon ? <GlyphIcon kind={icon} color={c.color} size={14} /> : null}
      <Text style={[styles.statusChipText, { color: c.color }]}>{stripBidiControls(label)}</Text>
    </View>
  );
}

/**
 * Tilted stamp (SPEC §5): double border, -8°, stamped on the card —
 * never a button. `rect` is the dashed tilted badge (مدفوع/الأخف/الآن).
 */
export function Stamp({
  label,
  tone = "green",
  rect = false,
}: {
  label: string;
  tone?: "green" | "rose";
  rect?: boolean;
}) {
  const palette = useMadrastiColors();
  const styles = useMadrastiStyles();
  const color = tone === "rose" ? palette.stamp : palette.primary;
  return (
    <View
      accessibilityElementsHidden
      style={[
        rect ? styles.stampRect : styles.stampRound,
        { borderColor: color, transform: [{ rotate: rect ? "-6deg" : "-8deg" }] },
      ]}
    >
      <Text style={[styles.stampText, { color }]}>{stripBidiControls(label)}</Text>
    </View>
  );
}

/** Pastel KPI sheet (SPEC §5): round icon, big navy figure, label below. */
export function KpiCard({
  label,
  value,
  tone = "green",
  icon,
}: {
  label: string;
  value: string;
  tone?: ChipTone;
  icon?: GlyphKind;
}) {
  const palette = useMadrastiColors();
  const styles = useMadrastiStyles();
  const c = chipColors(palette, tone);
  return (
    <View
      style={[styles.kpi, { backgroundColor: c.backgroundColor, borderColor: c.color }]}
      accessible
      accessibilityLabel={`${label}: ${value}`}
    >
      {icon ? (
        <View style={[styles.kpiIcon, { backgroundColor: palette.card }]}>
          <GlyphIcon kind={icon} color={c.color} size={20} />
        </View>
      ) : null}
      <Text style={[styles.kpiValue, { color: palette.inkNavy }]}>{value}</Text>
      <Text style={[styles.kpiLabel, { color: c.color }]}>{label}</Text>
    </View>
  );
}

const AVATAR_TONES: ChipTone[] = ["green", "rose", "blue", "amber", "lavender", "peach"];

/** Initials avatar in a pastel circle, as the attendance register rows. */
export function AvatarInitials({ name, size = 44 }: { name: string; size?: number }) {
  const palette = useMadrastiColors();
  const styles = useMadrastiStyles();
  const clean = stripBidiControls(name).trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const initials = (parts[0]?.[0] ?? "؟") + (parts.length > 1 ? (parts[1]?.[0] ?? "") : "");
  let hash = 0;
  for (const ch of clean) hash = (hash * 31 + ch.codePointAt(0)!) % 997;
  const c = chipColors(palette, AVATAR_TONES[hash % AVATAR_TONES.length] ?? "green");
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: c.backgroundColor,
        borderWidth: 1,
        borderColor: c.color,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={[styles.avatarText, { color: c.color }]}>{initials}</Text>
    </View>
  );
}

/** Thin green progress bar (results subjects, password strength). */
export function ProgressBar({
  ratio,
  tone = "green",
  label,
}: {
  ratio: number;
  tone?: ChipTone;
  label?: string;
}) {
  const palette = useMadrastiColors();
  const clamped = Math.min(1, Math.max(0, ratio));
  const fill = tone === "green" ? palette.primaryBright : chipColors(palette, tone).color;
  return (
    <View
      accessible={Boolean(label)}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={{
        height: 8,
        borderRadius: 999,
        backgroundColor: palette.paperDeep,
        overflow: "hidden",
        alignSelf: "stretch",
      }}
    >
      <View
        style={{
          height: 8,
          borderRadius: 999,
          backgroundColor: fill,
          width: `${Math.round(clamped * 100)}%`,
        }}
      />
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
      paddingTop: 14,
      paddingBottom: 6,
    },
    title: {
      fontSize: fs(28),
      lineHeight: lh(28),
      fontWeight: "800",
      fontFamily: fontFamily.display,
      color: c.inkNavy,
    },
    sectionTitle: {
      fontSize: fs(20),
      lineHeight: lh(20),
      fontWeight: "700",
      fontFamily: fontFamily.display,
      color: c.inkNavy,
    },
    ruleThick: { height: 3, backgroundColor: c.primary, marginHorizontal: 16 },
    ruleThin: { height: 1, backgroundColor: c.brass, marginHorizontal: 16, marginTop: 2 },
    body: { padding: 16, gap: eff.simpleMode ? 18 : 14, paddingBottom: 32 },
    footer: {
      backgroundColor: c.card,
      borderTopWidth: 1,
      borderTopColor: c.borderGreen,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 14,
      gap: 10,
    },
    // Paper card of the images: cream-white, 18px corners, thin green
    // border, one soft paper shadow.
    card: {
      backgroundColor: c.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.borderGreen,
      padding: eff.simpleMode ? 20 : 16,
      gap: 10,
      shadowColor: c.inkNavy,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.07,
      shadowRadius: 10,
      elevation: 2,
    },
    btn: {
      minHeight: Math.max(eff.touchMin, 54),
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    btnPrimary: { backgroundColor: c.primary },
    btnNavy: { backgroundColor: c.inkNavy },
    // Danger is the soft rose sheet (sign-out in «المزيد»); filled red
    // is reserved for a confirmed delete, which callers stamp live.
    btnDanger: { backgroundColor: c.chipRoseBg, borderWidth: 1.5, borderColor: c.chipRoseFg },
    btnGhost: { backgroundColor: c.card, borderWidth: 1.5, borderColor: c.primary },
    btnDim: { backgroundColor: c.paperDeep, opacity: 0.75 },
    btnPressed: { opacity: 0.9, transform: [{ scale: 0.98 }] },
    btnText: {
      color: c.onPrimary,
      fontSize: fs(17),
      lineHeight: lh(17),
      textAlign: "center",
      fontWeight: "700",
      fontFamily: fontFamily.bold,
    },
    btnGhostText: { color: c.primary },
    btnDangerText: { color: c.stamp },
    // Filter/status chips are pills; the active one is filled green.
    chip: {
      minHeight: eff.simpleMode ? 52 : 44,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
      paddingHorizontal: 14,
      paddingVertical: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    chipPressed: { opacity: 0.8, transform: [{ scale: 0.97 }] },
    chipText: {
      color: c.text,
      fontSize: fs(14),
      lineHeight: lh(14),
      fontWeight: "600",
      textAlign: "center",
      fontFamily: fontFamily.bold,
    },
    chipTextSelected: { color: c.onPrimary },
    statusChip: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 5,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    statusChipText: {
      fontSize: fs(12),
      lineHeight: lh(12),
      fontWeight: "600",
      fontFamily: fontFamily.bold,
    },
    stampRound: {
      alignSelf: "flex-start",
      borderWidth: 2,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 10,
      opacity: 0.88,
      backgroundColor: "transparent",
    },
    stampRect: {
      alignSelf: "flex-start",
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderRadius: 6,
      paddingHorizontal: 8,
      paddingVertical: 2,
      opacity: 0.92,
    },
    stampText: {
      fontSize: fs(13),
      lineHeight: lh(13),
      fontWeight: "800",
      fontFamily: fontFamily.display,
      textAlign: "center",
    },
    kpi: {
      flex: 1,
      minWidth: 92,
      borderRadius: 18,
      borderWidth: 1,
      padding: 14,
      gap: 4,
      alignItems: "center",
    },
    kpiIcon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    kpiValue: {
      fontSize: fs(30),
      lineHeight: lh(30),
      fontWeight: "800",
      fontFamily: fontFamily.display,
      fontVariant: ["tabular-nums"],
      textAlign: "center",
    },
    kpiLabel: {
      fontSize: fs(13),
      lineHeight: lh(13),
      fontWeight: "600",
      fontFamily: fontFamily.bold,
      textAlign: "center",
    },
    avatarText: {
      fontSize: fs(15),
      lineHeight: lh(15),
      fontWeight: "800",
      fontFamily: fontFamily.display,
    },
    field: { gap: 6 },
    label: {
      fontSize: fs(15),
      lineHeight: lh(15),
      fontWeight: "700",
      fontFamily: fontFamily.bold,
      color: c.inkNavy,
    },
    inputWrap: {
      minHeight: eff.simpleMode ? 62 : 56,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: c.border,
      backgroundColor: c.card,
      paddingHorizontal: 10,
      paddingVertical: 6,
      alignItems: "center",
      gap: 10,
    },
    inputFocused: {
      borderColor: c.primary,
      shadowColor: c.chipGreenBg,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 1,
      shadowRadius: 3,
      elevation: 2,
    },
    inputBadge: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    inputGlyph: {
      fontSize: fs(16),
      lineHeight: lh(16),
      fontFamily: fontFamily.bold,
      textAlign: "center",
    },
    inputEye: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    input: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      fontSize: fs(16),
      lineHeight: lh(16),
      fontFamily: fontFamily.regular,
      color: c.text,
    },
    inputError: { borderColor: c.marginRed },
    errorText: {
      color: c.stamp,
      fontSize: fs(13),
      lineHeight: lh(13),
      fontFamily: fontFamily.regular,
    },
    state: { alignItems: "center", gap: 12, paddingVertical: 36, paddingHorizontal: 20 },
    stateText: {
      color: c.muted,
      fontSize: fs(16),
      lineHeight: lh(16),
      textAlign: "center",
      fontFamily: fontFamily.regular,
    },
    rowWrap: { flexWrap: "wrap", gap: 8 },
    muted: { color: c.muted, fontSize: fs(13), lineHeight: lh(13), fontFamily: fontFamily.regular },
    strong: {
      color: c.text,
      fontSize: fs(16),
      lineHeight: lh(16),
      fontWeight: "700",
      fontFamily: fontFamily.bold,
    },
    figure: {
      fontSize: fs(30),
      lineHeight: lh(30),
      fontWeight: "800",
      fontFamily: fontFamily.display,
      color: c.inkNavy,
      fontVariant: ["tabular-nums"],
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

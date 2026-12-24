import { useMemo, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { t } from "@/lib/madrasti/i18n";
import type { Locale } from "@/lib/madrasti/logic";

// "School notebook" identity, drawn from the paper artefacts of a Sudanese
// school office: the attendance register, the wall timetable, the fee
// ledger and the school stamp. Warm paper ground, ink text, deep
// board-green for action, stamp red kept rare so it still means
// "closed / overdue / attention", brass for double rules. No blue, no
// violet, no floating white cards: surfaces are register sheets with a
// hairline border and a margin rule, like a ruled exercise book.
//
// Dark is «حبر ليلي» (night ink): the same register under a desk lamp,
// mirroring the web `.dark` tokens in src/styles.css. Every text pair in
// both palettes clears WCAG AA 4.5:1 (measured: dark ink on card 12.5:1,
// dark muted on card 7.7:1, dark onPrimary on primary 8.2:1, stamp on
// dark card 6.0:1). app.json sets userInterfaceStyle "automatic", so the
// system scheme drives useMadrastiColors; screens must read colors and
// styles through the hooks below, never the static light exports (kept
// only for non-component callers that cannot hook).
export const palettes = {
  light: {
    ink: "#1e2b26",
    primary: "#175c3a",
    onPrimary: "#ffffff",
    stamp: "#a83a28",
    brass: "#8a6414",
    bg: "#f6f1e7",
    card: "#fffdf8",
    text: "#1e2b26",
    muted: "#55645a",
    border: "#d8cfbb",
    margin: "#d9a08f",
    present: "#175c3a",
    absent: "#a83a28",
    late: "#9a6206",
    excused: "#5b6b73",
  },
  dark: {
    ink: "#ede6d6",
    primary: "#7ac79b",
    onPrimary: "#14231a",
    stamp: "#e08a72",
    brass: "#d9b45c",
    bg: "#141a17",
    card: "#1d2621",
    text: "#ede6d6",
    muted: "#a9bbae",
    border: "#39463d",
    margin: "#8a5546",
    present: "#7ac79b",
    absent: "#e08a72",
    late: "#e8b34b",
    excused: "#9fb4bc",
  },
} as const;

export type MadrastiColors = { [K in keyof (typeof palettes)["light"]]: string };

/** Static light palette for non-component callers; components use the hook. */
export const colors: MadrastiColors = palettes.light;

export function useMadrastiColors(): MadrastiColors {
  return useColorScheme() === "dark" ? palettes.dark : palettes.light;
}

// Arabic font from @expo-google-fonts/noto-sans-arabic (OFL-1.1), loaded
// in app/_layout.tsx; no binary TTF lives in the repository. The web app
// uses IBM Plex Sans Arabic; Noto Sans Arabic is the offline-safe stand-in
// until the font package decision is taken (see docs/expo-parity.md).
// Latin glyphs fall back per-platform.
export const fontFamily = {
  regular: "NotoSansArabic",
  bold: "NotoSansArabic-Bold",
} as const;

export function rtl(locale: Locale) {
  const isRtl = locale === "ar";
  return {
    row: { flexDirection: isRtl ? ("row-reverse" as const) : ("row" as const) },
    align: { textAlign: isRtl ? ("right" as const) : ("left" as const) },
    writing: { writingDirection: isRtl ? ("rtl" as const) : ("ltr" as const) },
  };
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
  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={[styles.header, dir.row]}>
        <Text style={[styles.title, dir.align]} accessibilityRole="header">
          {title}
        </Text>
        {action}
      </View>
      <View style={styles.ruleThick} />
      <View style={styles.ruleThin} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const styles = useMadrastiStyles();
  return <View style={styles.card}>{children}</View>;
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), busy: Boolean(busy) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        tone === "primary" && styles.btnPrimary,
        tone === "danger" && styles.btnDanger,
        tone === "ghost" && styles.btnGhost,
        (pressed || disabled) && styles.btnDim,
      ]}
    >
      <Text style={[styles.btnText, tone === "ghost" && styles.btnGhostText]}>{label}</Text>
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={[
        styles.chip,
        selected && {
          backgroundColor: color ?? palette.primary,
          borderColor: color ?? palette.primary,
        },
      ]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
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
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  secure?: boolean;
  keyboard?: "email-address" | "numeric" | "default";
  error?: string | null;
  locale: Locale;
  autoComplete?: "email" | "password" | "off";
  textContentType?: "emailAddress" | "password" | "none";
  returnKeyType?: "next" | "done" | "search" | "go";
  onSubmitEditing?: () => void;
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
}: {
  locale: Locale;
  kind: "loading" | "empty" | "error" | "denied";
  message?: string;
  onRetry?: () => void;
}) {
  const palette = useMadrastiColors();
  const styles = useMadrastiStyles();
  return (
    <View style={styles.state} accessibilityLiveRegion="polite">
      {kind === "loading" ? <ActivityIndicator color={palette.primary} size="large" /> : null}
      <Text style={styles.stateText}>
        {message ??
          t(
            locale,
            kind === "loading"
              ? "loading"
              : kind === "empty"
                ? "empty"
                : kind === "denied"
                  ? "denied"
                  : "error",
          )}
      </Text>
      {onRetry ? <Btn label={t(locale, "retry")} onPress={onRetry} tone="ghost" /> : null}
    </View>
  );
}

function makeStyles(c: MadrastiColors) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    header: {
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 8,
    },
    title: {
      fontSize: 24,
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: c.ink,
      flex: 1,
    },
    ruleThick: { height: 3, backgroundColor: c.primary, marginHorizontal: 16 },
    ruleThin: { height: 1, backgroundColor: c.brass, marginHorizontal: 16, marginTop: 2 },
    body: { padding: 16, gap: 14, paddingBottom: 32 },
    // A register sheet: paper surface, small paper radius, hairline border
    // and the red margin rule at the start edge. No shadow — paper on a desk.
    card: {
      backgroundColor: c.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.border,
      borderStartWidth: 3,
      borderStartColor: c.margin,
      padding: 16,
      gap: 10,
    },
    btn: {
      minHeight: 48,
      borderRadius: 6,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    btnPrimary: { backgroundColor: c.primary },
    btnDanger: { backgroundColor: c.absent },
    btnGhost: { backgroundColor: "transparent", borderWidth: 1, borderColor: c.border },
    btnDim: { opacity: 0.55 },
    btnText: { color: c.onPrimary, fontSize: 16, fontWeight: "700", fontFamily: fontFamily.bold },
    btnGhostText: { color: c.ink },
    // Register marks are squared, not pills: a tick in a box on the كشف.
    chip: {
      minHeight: 44,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
      paddingHorizontal: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    chipText: { color: c.text, fontSize: 15, fontWeight: "600", fontFamily: fontFamily.bold },
    chipTextSelected: { color: c.onPrimary },
    field: { gap: 6 },
    label: { fontSize: 15, fontWeight: "700", fontFamily: fontFamily.bold, color: c.ink },
    input: {
      minHeight: 52,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
      paddingHorizontal: 14,
      fontSize: 16,
      fontFamily: fontFamily.regular,
      color: c.text,
    },
    inputError: { borderColor: c.absent },
    errorText: { color: c.absent, fontSize: 14, fontFamily: fontFamily.regular },
    state: { alignItems: "center", gap: 14, paddingVertical: 40, paddingHorizontal: 20 },
    stateText: {
      color: c.muted,
      fontSize: 16,
      textAlign: "center",
      fontFamily: fontFamily.regular,
    },
    rowWrap: { flexWrap: "wrap", gap: 8 },
    muted: { color: c.muted, fontSize: 14, fontFamily: fontFamily.regular },
    strong: { color: c.text, fontSize: 16, fontWeight: "700", fontFamily: fontFamily.bold },
    figure: { fontSize: 24, fontWeight: "800", fontFamily: fontFamily.bold, color: c.ink },
  });
}

export type MadrastiStyles = ReturnType<typeof makeStyles>;

/** Static light styles for non-component callers; components use the hook. */
export const styles: MadrastiStyles = makeStyles(palettes.light);

export function useMadrastiStyles(): MadrastiStyles {
  const palette = useMadrastiColors();
  return useMemo(() => makeStyles(palette), [palette]);
}

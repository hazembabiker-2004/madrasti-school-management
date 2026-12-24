import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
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
export const colors = {
  ink: "#1e2b26",
  primary: "#175c3a",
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
};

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
  return <View style={styles.card}>{children}</View>;
}

export function Btn({
  label,
  onPress,
  disabled,
  tone = "primary",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: "primary" | "ghost" | "danger";
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={[
        styles.chip,
        selected && {
          backgroundColor: color ?? colors.primary,
          borderColor: color ?? colors.primary,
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
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  secure?: boolean;
  keyboard?: "email-address" | "numeric" | "default";
  error?: string | null;
  locale: Locale;
}) {
  const dir = rtl(locale);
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
  return (
    <View style={styles.state} accessibilityLiveRegion="polite">
      {kind === "loading" ? <ActivityIndicator color={colors.primary} size="large" /> : null}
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

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: {
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  title: { fontSize: 24, fontWeight: "800", color: colors.ink, flex: 1 },
  ruleThick: { height: 3, backgroundColor: colors.primary, marginHorizontal: 16 },
  ruleThin: { height: 1, backgroundColor: colors.brass, marginHorizontal: 16, marginTop: 2 },
  body: { padding: 16, gap: 14, paddingBottom: 32 },
  // A register sheet: paper surface, small paper radius, hairline border
  // and the red margin rule at the start edge. No shadow — paper on a desk.
  card: {
    backgroundColor: colors.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderStartWidth: 3,
    borderStartColor: colors.margin,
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
  btnPrimary: { backgroundColor: colors.primary },
  btnDanger: { backgroundColor: colors.absent },
  btnGhost: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.border },
  btnDim: { opacity: 0.55 },
  btnText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  btnGhostText: { color: colors.ink },
  // Register marks are squared, not pills: a tick in a box on the كشف.
  chip: {
    minHeight: 44,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  chipText: { color: colors.text, fontSize: 15, fontWeight: "600" },
  chipTextSelected: { color: "#fff" },
  field: { gap: 6 },
  label: { fontSize: 15, fontWeight: "700", color: colors.ink },
  input: {
    minHeight: 52,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.text,
  },
  inputError: { borderColor: colors.absent },
  errorText: { color: colors.absent, fontSize: 14 },
  state: { alignItems: "center", gap: 14, paddingVertical: 40, paddingHorizontal: 20 },
  stateText: { color: colors.muted, fontSize: 16, textAlign: "center" },
  rowWrap: { flexWrap: "wrap", gap: 8 },
  muted: { color: colors.muted, fontSize: 14 },
  strong: { color: colors.text, fontSize: 16, fontWeight: "700" },
  figure: { fontSize: 24, fontWeight: "800", color: colors.ink },
});

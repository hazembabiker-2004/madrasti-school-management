import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { colorScheme, useColorScheme } from "nativewind";
import { type ColorValue, DynamicColorIOS, Platform, StyleSheet } from "react-native";

export { innerRadius, radius } from "./radius";

// Spacing steps in pt; the same names as the Tailwind spacing tokens.
export const space = {
  inline: 4,
  stack: 8,
  item: 12,
  inset: 16,
  margin: 20,
  group: 32,
  pause: 48,
  hero: 96,
} as const;

// One device pixel: the width of every separator line (`border-hairline`, `h-hairline` in classes).
export const hairline = StyleSheet.hairlineWidth;

// Hex mirror of the RGB channels in global.css — change a token in both places.
export const palette = {
  light: {
    background: "#FBF3DF",
    foreground: "#22312A",
    card: "#FFFCF3",
    cardForeground: "#22312A",
    primary: "#14684A",
    primaryForeground: "#FFFCF3",
    secondary: "#F3E9D2",
    secondaryForeground: "#22312A",
    muted: "#F5EAD0",
    mutedForeground: "#5C6B60",
    destructive: "#A93B2C",
    destructiveForeground: "#FFFCF3",
    border: "#D9CBA8",
    input: "#9CC3A8",
  },
  dark: {
    background: "#15211B",
    foreground: "#EDE8DA",
    card: "#1E2C24",
    cardForeground: "#EDE8DA",
    primary: "#7FBF97",
    primaryForeground: "#15211B",
    secondary: "#26362C",
    secondaryForeground: "#EDE8DA",
    muted: "#1E2C24",
    mutedForeground: "#B9C2B4",
    destructive: "#E08A76",
    destructiveForeground: "#2A1812",
    border: "#3E4A42",
    input: "#3F6B50",
  },
} as const;

export type ColorScheme = keyof typeof palette;
export type ThemeColors = (typeof palette)[ColorScheme];

// NativeWind's store is what `dark:` utilities read, so hook colors and utilities cannot disagree.
export function useAppColorScheme(): ColorScheme {
  return useColorScheme().colorScheme === "dark" ? "dark" : "light";
}

export function useThemeColors(): ThemeColors {
  return palette[useAppColorScheme()];
}

/**
 * A color with a light and a dark value, for style props on every platform (`DynamicColorIOS` throws on Android).
 *
 * iOS swaps it natively when the appearance changes. Android and web return the value for the scheme at the time
 * of the call, so call it while rendering a component that re-renders on a scheme change (one using `useThemeColors`).
 */
export function dynamicColor(light: string, dark: string): ColorValue {
  if (Platform.OS === "ios") return DynamicColorIOS({ light, dark });
  return colorScheme.get() === "dark" ? dark : light;
}

function navigationTheme(scheme: ColorScheme, base: Theme): Theme {
  const colors = palette[scheme];
  return {
    ...base,
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.foreground,
      border: colors.border,
      notification: colors.destructive,
    },
  };
}

export const navigationThemes: Record<ColorScheme, Theme> = {
  light: navigationTheme("light", DefaultTheme),
  dark: navigationTheme("dark", DarkTheme),
};

import { useColorScheme } from "react-native";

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
    onPrimary: "#fffdf8",
    stamp: "#a83a28",
    brass: "#8a6414",
    bg: "#f6f1e7",
    card: "#fffdf8",
    text: "#1e2b26",
    muted: "#4f5d54",
    border: "#d8cfbb",
    margin: "#d9a08f",
    present: "#175c3a",
    absent: "#a83a28",
    late: "#9a6206",
    excused: "#5b6b73",
  },
  dark: {
    ink: "#ede8da",
    primary: "#7fbf97",
    onPrimary: "#16241b",
    stamp: "#e08a76",
    brass: "#d9b45c",
    bg: "#141a17",
    card: "#1d2621",
    text: "#ede8da",
    muted: "#b9c2b4",
    border: "#3e4a42",
    margin: "#8a5546",
    present: "#7fbf97",
    absent: "#e08a76",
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

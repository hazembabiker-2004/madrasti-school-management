import { useColorScheme } from "react-native";

import { resolvePaletteName } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";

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
// dark card 6.0:1). app.json sets userInterfaceStyle "automatic"; the
// person's comfort choices (lib/madrasti/comfort.ts) can override it
// with a manual light/dark or the sun palette below. Screens must
// read colors and styles through the hooks below, never the static
// light exports (kept only for non-component callers that cannot hook).
//
// Sun is «تباين الشمس»: the same register in direct Sudanese sunlight,
// where the paper ground and secondary text of the light palette sit
// near the 4.5:1 floor and collapse under glare (audit item 3).
// Near-black ink on white, darker board-green and stamp, strong
// borders; every text pair measures above 7:1 (ink on card 18.5:1,
// muted 11.5:1, primary 9.9:1, stamp 8.6:1, brass 7.7:1), pinned by
// the contrast test in lib/madrasti/comfort.test.ts.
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
  sun: {
    ink: "#0d1512",
    primary: "#0f4d2e",
    onPrimary: "#ffffff",
    stamp: "#8f2415",
    brass: "#6e4d08",
    bg: "#ffffff",
    card: "#ffffff",
    text: "#0d1512",
    muted: "#2e3d34",
    border: "#6b6250",
    margin: "#8f2f1d",
    present: "#0f4d2e",
    absent: "#8f2415",
    late: "#7a4a03",
    excused: "#3d4a50",
  },
} as const;

export type MadrastiColors = { [K in keyof (typeof palettes)["light"]]: string };

/** Static light palette for non-component callers; components use the hook. */
export const colors: MadrastiColors = palettes.light;

export function useMadrastiColors(): MadrastiColors {
  const systemScheme = useColorScheme();
  const { preferences } = useComfort();
  // Sun contrast wins over the manual choice, which wins over the
  // device scheme (comfort.ts resolvePaletteName).
  return palettes[resolvePaletteName(preferences, systemScheme)];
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

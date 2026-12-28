import { useColorScheme } from "react-native";

import { resolvePaletteName } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";

// Redesign-16 identity (SPEC.md §2, extracted from the 16 reference
// images): a living Sudanese school notebook page — warm ruled cream
// paper, red margin rule, navy ink for headings, board-green for
// action, pastel status chips, tilted stamps, and دفتر the mascot.
// Light values below are the SPEC hex tokens verbatim; every screen
// and role inherits them through these palettes, never local hex.
// Dark is «حبر ليلي» recalibrated to the same family per SPEC §2
// (bg #15211B, card #1E2C24, primary #7FBF97) keeping ruling, margin
// and squiggle. Sun is «تباين الشمس» (direct-sunlight contrast):
// near-black ink on white, darker board-green/stamp, strong borders;
// every text pair clears 7:1, pinned by lib/madrasti/ux.test.ts.
// Screens read colors through useMadrastiColors(), never the static
// light export (kept only for non-component callers that cannot hook).
export const palettes = {
  light: {
    ink: "#173A5E",
    inkNavy: "#173A5E",
    primary: "#14684A",
    primaryDeep: "#0C4A33",
    primaryBright: "#2E9E63",
    onPrimary: "#FFFCF3",
    stamp: "#A93B2C",
    marginRed: "#C14A3A",
    brass: "#9A7414",
    bg: "#FBF3DF",
    paperDeep: "#F5EAD0",
    card: "#FFFCF3",
    text: "#22312A",
    muted: "#5C6B60",
    border: "#D9CBA8",
    borderGreen: "#9CC3A8",
    line: "#E7DCC0",
    margin: "#C14A3A",
    present: "#14684A",
    absent: "#A93B2C",
    late: "#8A6414",
    excused: "#6B5A33",
    chipGreenBg: "#DFF2E2",
    chipGreenFg: "#14684A",
    chipRoseBg: "#FBE4DC",
    chipRoseFg: "#A93B2C",
    chipAmberBg: "#FBF0C4",
    chipAmberFg: "#8A6414",
    chipBlueBg: "#DCE9F6",
    chipBlueFg: "#24507E",
    chipLavenderBg: "#E9E2F6",
    chipLavenderFg: "#5B4A8A",
    chipSandBg: "#F3E9D2",
    chipSandFg: "#6B5A33",
    chipPeachBg: "#F6D9C8",
    chipPeachFg: "#8A4A1F",
  },
  dark: {
    ink: "#EDE8DA",
    inkNavy: "#B9D2EC",
    primary: "#7FBF97",
    primaryDeep: "#1E2C24",
    primaryBright: "#2E9E63",
    onPrimary: "#15211B",
    stamp: "#E08A76",
    marginRed: "#D97A66",
    brass: "#D9B45C",
    bg: "#15211B",
    paperDeep: "#101914",
    card: "#1E2C24",
    text: "#EDE8DA",
    muted: "#B9C2B4",
    border: "#3E4A42",
    borderGreen: "#3F6B50",
    line: "#26362C",
    margin: "#8A5546",
    present: "#7FBF97",
    absent: "#E08A76",
    late: "#E8B34B",
    excused: "#D8C49A",
    chipGreenBg: "#234434",
    chipGreenFg: "#A8DDB9",
    chipRoseBg: "#4A2A24",
    chipRoseFg: "#F0B3A4",
    chipAmberBg: "#4A3E1C",
    chipAmberFg: "#F2D98C",
    chipBlueBg: "#24384F",
    chipBlueFg: "#A9C8E8",
    chipLavenderBg: "#372F4F",
    chipLavenderFg: "#C9BDF0",
    chipSandBg: "#3E3626",
    chipSandFg: "#E4D3A8",
    chipPeachBg: "#4A3424",
    chipPeachFg: "#F0C4A0",
  },
  sun: {
    ink: "#0D1512",
    inkNavy: "#0B2A47",
    primary: "#0F4D2E",
    primaryDeep: "#0A3A22",
    primaryBright: "#0F4D2E",
    onPrimary: "#FFFFFF",
    stamp: "#8F2415",
    marginRed: "#8F2F1D",
    brass: "#6E4D08",
    bg: "#FFFFFF",
    paperDeep: "#F3E9D2",
    card: "#FFFFFF",
    text: "#0D1512",
    muted: "#2E3D34",
    border: "#6B6250",
    borderGreen: "#0F4D2E",
    line: "#D9CBA8",
    margin: "#8F2F1D",
    present: "#0F4D2E",
    absent: "#8F2415",
    late: "#7A4A03",
    excused: "#3D4A50",
    chipGreenBg: "#DFF2E2",
    chipGreenFg: "#0F4D2E",
    chipRoseBg: "#FBE4DC",
    chipRoseFg: "#8F2415",
    chipAmberBg: "#FBF0C4",
    chipAmberFg: "#6E4D08",
    chipBlueBg: "#DCE9F6",
    chipBlueFg: "#173A5E",
    chipLavenderBg: "#E9E2F6",
    chipLavenderFg: "#3E2F66",
    chipSandBg: "#F3E9D2",
    chipSandFg: "#4A3E1C",
    chipPeachBg: "#F6D9C8",
    chipPeachFg: "#6E3410",
  },
} as const;

export type MadrastiColors = { [K in keyof (typeof palettes)["light"]]: string };

/** Pastel chip/icon tones of SPEC §2/§5, by meaning only. */
export type ChipTone = "green" | "rose" | "amber" | "blue" | "lavender" | "sand" | "peach";

export function chipColors(
  c: MadrastiColors,
  tone: ChipTone,
): { backgroundColor: string; color: string } {
  switch (tone) {
    case "green":
      return { backgroundColor: c.chipGreenBg, color: c.chipGreenFg };
    case "rose":
      return { backgroundColor: c.chipRoseBg, color: c.chipRoseFg };
    case "amber":
      return { backgroundColor: c.chipAmberBg, color: c.chipAmberFg };
    case "blue":
      return { backgroundColor: c.chipBlueBg, color: c.chipBlueFg };
    case "lavender":
      return { backgroundColor: c.chipLavenderBg, color: c.chipLavenderFg };
    case "peach":
      return { backgroundColor: c.chipPeachBg, color: c.chipPeachFg };
    default:
      return { backgroundColor: c.chipSandBg, color: c.chipSandFg };
  }
}

/** Static light palette for non-component callers; components use the hook. */
export const colors: MadrastiColors = palettes.light;

export function useMadrastiColors(): MadrastiColors {
  const systemScheme = useColorScheme();
  const { preferences } = useComfort();
  // Sun contrast wins over the manual choice, which wins over the
  // device scheme (comfort.ts resolvePaletteName).
  return palettes[resolvePaletteName(preferences, systemScheme)];
}

// SPEC §3 fonts, self-hosted subset TTFs in assets/fonts/ (OFL-1.1,
// assembled from ../fonts-src/ text parts; provenance in
// assets/fonts/README.md), loaded in app/_layout.tsx:
// IBM Plex Sans Arabic body 400/500/600, Noto Kufi Arabic headings
// 700/800. `bold` is Plex SemiBold 600 — the heaviest body weight
// SPEC allows; display headings use Kufi ExtraBold 800.
export const fontFamily = {
  regular: "IBMPlexSansArabic",
  medium: "IBMPlexSansArabic-Medium",
  semibold: "IBMPlexSansArabic-SemiBold",
  bold: "IBMPlexSansArabic-SemiBold",
  display: "NotoKufiArabic-ExtraBold",
  displayBold: "NotoKufiArabic-Bold",
} as const;

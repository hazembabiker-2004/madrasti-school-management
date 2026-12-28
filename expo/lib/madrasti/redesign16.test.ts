// Redesign-16 (SPEC.md): the 16 reference images are the design
// contract for every Expo screen and role. These pins keep the SPEC
// tokens, shared notebook components and per-screen wiring from
// drifting back to the calmer pre-redesign register.
import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// theme.ts reads useColorScheme from react-native (see ux.test.ts).
mock.module("react-native", () => ({
  useColorScheme: () => "light",
  Platform: { OS: "ios" },
}));

const root = join(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("redesign16 SPEC tokens", () => {
  test("light palette is the SPEC hex table verbatim", async () => {
    const { palettes } = await import("../../components/madrasti/theme");
    const light = palettes.light;
    expect(light.bg).toBe("#FBF3DF");
    expect(light.paperDeep).toBe("#F5EAD0");
    expect(light.card).toBe("#FFFCF3");
    expect(light.inkNavy).toBe("#173A5E");
    expect(light.text).toBe("#22312A");
    expect(light.muted).toBe("#5C6B60");
    expect(light.primary).toBe("#14684A");
    expect(light.primaryDeep).toBe("#0C4A33");
    expect(light.primaryBright).toBe("#2E9E63");
    expect(light.marginRed).toBe("#C14A3A");
    expect(light.stamp).toBe("#A93B2C");
    expect(light.line).toBe("#E7DCC0");
    expect(light.border).toBe("#D9CBA8");
    expect(light.borderGreen).toBe("#9CC3A8");
    expect(light.chipGreenBg).toBe("#DFF2E2");
    expect(light.chipRoseBg).toBe("#FBE4DC");
    expect(light.chipAmberBg).toBe("#FBF0C4");
    expect(light.chipBlueBg).toBe("#DCE9F6");
    expect(light.chipLavenderBg).toBe("#E9E2F6");
    expect(light.chipSandBg).toBe("#F3E9D2");
    // Dark recalibrated to the same family (SPEC §2).
    expect(palettes.dark.bg).toBe("#15211B");
    expect(palettes.dark.card).toBe("#1E2C24");
    expect(palettes.dark.primary).toBe("#7FBF97");
  });

  test("light text pairs clear WCAG AA 4.5:1 on paper and card", async () => {
    const { palettes, chipColors } = await import("../../components/madrasti/theme");
    const luminance = (hex: string) => {
      const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
    };
    const light = palettes.light;
    for (const fg of [light.text, light.muted, light.inkNavy, light.primary, light.stamp]) {
      expect(ratio(fg, light.bg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(fg, light.card)).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(light.onPrimary, light.primary)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(light.onPrimary, light.primaryDeep)).toBeGreaterThanOrEqual(4.5);
    for (const tone of ["green", "rose", "amber", "blue", "lavender", "sand"] as const) {
      const chip = chipColors(light, tone);
      expect(ratio(chip.color, chip.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("geometry: 14 controls, 18 cards, 22 hero; app.json paper/green", async () => {
    const { radius } = await import("../radius");
    expect(radius).toEqual({ control: 14, card: 18, hero: 22 });
    const appJson = read("app.json");
    expect(appJson).toContain('"backgroundColor": "#FBF3DF"');
    expect(appJson).toContain('"backgroundColor": "#14684A"');
    const css = read("global.css");
    expect(css).toContain("--background: 251 243 223");
    expect(css).toContain("--primary: 20 104 74");
  });
});

describe("redesign16 shared notebook components", () => {
  const ui = read("components/madrasti/ui.tsx");

  test("ruled paper, squiggle, stamps, chips, KPI, avatar, progress exist once", () => {
    for (const name of [
      "RuledPaper",
      "Squiggle",
      "SectionTitle",
      "StatusChip",
      "Stamp",
      "KpiCard",
      "AvatarInitials",
      "ProgressBar",
      "IconBadge",
      "GlyphIcon",
    ]) {
      expect(ui).toContain(`export function ${name}`);
    }
    // Ruling every 28pt, margin 18pt from the reading start, holes 64pt.
    expect(ui).toContain("top: 28 * (i + 1)");
    expect(ui).toContain("{ right: 18 }");
    expect(ui).toContain("32 + i * 64");
    // Cards/buttons/inputs of the images.
    expect(ui).toContain("borderRadius: 18");
    expect(ui).toContain("borderRadius: 14");
    expect(ui).toContain("borderColor: c.borderGreen");
    expect(ui).toContain("borderRadius: 999");
  });

  test("daftar poses cover the 16 images", () => {
    const mosaic = read("components/madrasti/mosaic-welcome.tsx");
    for (const pose of ["search", "key", "bell", "code", "shield", "certificate", "sleep"]) {
      expect(mosaic).toContain(`"${pose}"`);
    }
    expect(mosaic).toContain("export function SpeechBubble");
  });

  test("bottom nav: pastel active pill, red line, red badge", () => {
    const tabs = read("app/(tabs)/_layout.tsx");
    expect(tabs).toContain("NotebookTabBar");
    expect(tabs).toContain("borderTopLeftRadius: 20");
    expect(tabs).toContain("backgroundColor: colors.marginRed");
    expect(tabs).toContain("visibleTabs(perms)");
  });
});

describe("redesign16 screens inherit the identity", () => {
  const screens: Record<string, string[]> = {
    "app/login.tsx": ["RuledPaper holes", "SpeechBubble", "stampSudan", "Squiggle"],
    "app/set-password.tsx": ['pose="key"', "ProgressBar", "passwordStrength"],
    "app/+not-found.tsx": ["404", 'pose="search"', "stampNotFound"],
    "app/search.tsx": ['pose="search"', "searchResults", "kindFilter"],
    "app/invoices.tsx": ["KpiCard", "stampPaid", "stampOverdue"],
    "app/download.tsx": ["badgeLightest", "badgeNewest", "worksOffline"],
    "app/(tabs)/index.tsx": ["KpiCard", "quickActions", "stampSudan"],
    "app/(tabs)/attendance.tsx": ["KpiCard", "AvatarInitials", "StatusChip"],
    "app/(tabs)/timetable.tsx": ["nowLesson", "IconBadge", "SectionTitle"],
    "app/(tabs)/results.tsx": ["stampPublished", "ProgressBar", "AvatarInitials"],
    "app/(tabs)/notifications.tsx": ['pose="bell"', "noMoreNotifications"],
    "app/(tabs)/more.tsx": ["AvatarInitials", 'tone="danger"'],
    "app/(tabs)/me.tsx": ["AvatarInitials", "StatusChip"],
    "components/madrasti/public-pages.tsx": [
      "ABOUT_FEATURES",
      "stampProtected",
      "madeInSudan",
      'pose="shield"',
    ],
    "components/madrasti/onboarding.tsx": ["RuledPaper holes", "Squiggle"],
    "lib/madrasti/offline-banner.tsx": ["chipColors", "primaryBright"],
  };
  for (const [path, pins] of Object.entries(screens)) {
    test(path, () => {
      const body = read(path);
      for (const pin of pins) expect(body).toContain(pin);
    });
  }

  test("no pre-redesign hex survives in Expo surfaces", () => {
    for (const path of ["components/madrasti/theme.ts", "lib/theme.ts", "global.css", "app.json"]) {
      const body = read(path).toLowerCase();
      expect(body).not.toContain("#175c3a");
      expect(body).not.toContain("#f6f1e7");
      expect(body).not.toContain("#fffdf8");
    }
  });
});

describe("Nabil blocker 1: Kufi/Plex fonts load locally in Expo", () => {
  const files = [
    "IBMPlexSansArabic-Regular.ttf",
    "IBMPlexSansArabic-Medium.ttf",
    "IBMPlexSansArabic-SemiBold.ttf",
    "NotoKufiArabic-Bold.ttf",
    "NotoKufiArabic-ExtraBold.ttf",
  ];

  test("fontFamily tokens are Plex body + Kufi display (SPEC §3)", async () => {
    const { fontFamily } = await import("../../components/madrasti/theme");
    expect(fontFamily.regular).toBe("IBMPlexSansArabic");
    expect(fontFamily.medium).toBe("IBMPlexSansArabic-Medium");
    expect(fontFamily.semibold).toBe("IBMPlexSansArabic-SemiBold");
    expect(fontFamily.bold).toBe("IBMPlexSansArabic-SemiBold");
    expect(fontFamily.display).toBe("NotoKufiArabic-ExtraBold");
    expect(fontFamily.displayBold).toBe("NotoKufiArabic-Bold");
  });

  test("_layout loads the five subset TTFs (assembled from fonts-src), no font package", () => {
    const layout = read("app/_layout.tsx");
    for (const file of files) expect(layout).toContain(`@/assets/fonts/${file}`);
    expect(layout).toContain("useFonts({");
    expect(layout).not.toContain("@expo-google-fonts/noto-sans-arabic");
    expect(read("package.json")).not.toContain("noto-sans-arabic");
    for (const file of files) {
      const bytes = readFileSync(join(root, "assets/fonts", file));
      // TrueType magic, subset size (full fonts are ~240KB each).
      expect([...bytes.subarray(0, 4)]).toEqual([0, 1, 0, 0]);
      expect(bytes.length).toBeGreaterThan(50_000);
      expect(bytes.length).toBeLessThan(160_000);
    }
    for (const licence of ["OFL-NotoKufiArabic.txt", "OFL-IBMPlexSansArabic.txt"]) {
      expect(read(`assets/fonts/${licence}`)).toContain("SIL Open Font License, Version 1.1");
    }
  });
});

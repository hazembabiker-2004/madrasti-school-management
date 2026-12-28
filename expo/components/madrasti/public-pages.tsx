import { router } from "expo-router";
import { useMemo, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { DaftarMascot, SpeechBubble, type DaftarPose } from "@/components/madrasti/mosaic-welcome";
import {
  AvatarInitials,
  Btn,
  Card,
  fontFamily,
  GlyphIcon,
  IconBadge,
  rtl,
  Screen,
  Squiggle,
  Stamp,
  StatusChip,
  type ChipTone,
  type GlyphKind,
  useMadrastiColors,
  useMadrastiStyles,
  type MadrastiColors,
} from "@/components/madrasti/ui";
import { scaledFontSize, scaledLineHeight, type EffectiveComfort } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import type { Locale } from "@/lib/madrasti/logic";

// Public pages (download / about / privacy / developer): readable
// without a session, so they hang off the login screen as well as the
// "more" tab. Each page is a different sheet of the same register —
// about a contents index, privacy a numbered ledger, developer the
// cover, download a choice ticket — دفتر in the page's own pose, an
// index tab at the sheet's edge, ruled rows between entries, and
// large dark sub-text for every age. Never identical stacked cards.
export type PublicPageId = "download" | "about" | "privacy" | "developer";

export const PUBLIC_PAGES: { id: PublicPageId; route: `/${PublicPageId}`; labelKey: MessageKey }[] =
  [
    { id: "download", route: "/download", labelKey: "publicDownload" },
    { id: "about", route: "/about", labelKey: "publicAbout" },
    { id: "privacy", route: "/privacy", labelKey: "publicPrivacy" },
    { id: "developer", route: "/developer", labelKey: "publicDeveloper" },
  ];

const PAGE_POSE: Record<PublicPageId, DaftarPose> = {
  download: "carry",
  about: "point",
  privacy: "shield",
  developer: "code",
};

/** «ماذا نقدم؟» grid of the about image: six pastel feature sheets. */
const ABOUT_FEATURES: { labelKey: MessageKey; icon: GlyphKind; tone: ChipTone }[] = [
  { labelKey: "attendance", icon: "check", tone: "green" },
  { labelKey: "results", icon: "chart", tone: "amber" },
  { labelKey: "timetable", icon: "calendar", tone: "blue" },
  { labelKey: "invoices", icon: "wallet", tone: "rose" },
  { labelKey: "notifications", icon: "bell", tone: "lavender" },
  { labelKey: "worksOffline", icon: "shield", tone: "green" },
];

const PAGE_ICON: Record<PublicPageId, { icon: GlyphKind; tone: ChipTone }> = {
  download: { icon: "download", tone: "amber" },
  about: { icon: "info", tone: "blue" },
  privacy: { icon: "shield", tone: "green" },
  developer: { icon: "code", tone: "lavender" },
};

export type PublicSection = { headingKey: MessageKey; bodyKeys: MessageKey[] };

/**
 * Index-tab links to the public pages. Callers wrap them: a stacked
 * card on "more" and inside each public page, a wrapping row under
 * the login form. `current` hides the page already open.
 */
export function PublicPageLinks({ locale, current }: { locale: Locale; current?: PublicPageId }) {
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const dir = rtl(locale);
  return (
    <>
      {PUBLIC_PAGES.filter((page) => page.id !== current).map((page) => (
        <Btn
          key={page.id}
          label={`${t(locale, page.labelKey)}  ${dir.marginEdge === "right" ? "‹" : "›"}`}
          tone="ghost"
          onPress={() => router.push(page.route)}
        />
      ))}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[dir.row, { gap: 8, justifyContent: "center" }]}
      >
        {PUBLIC_PAGES.filter((page) => page.id !== current).map((page) => (
          <IconBadge
            key={page.id}
            kind={PAGE_ICON[page.id].icon}
            tone={PAGE_ICON[page.id].tone}
            size={36}
            round
          />
        ))}
        <Text style={[styles.muted, { color: colors.muted }]}>{t(locale, "stampSudan")}</Text>
      </View>
    </>
  );
}

export function PublicPageScreen({
  locale,
  current,
  titleKey,
  introKey,
  sections,
  children,
}: {
  locale: Locale;
  current: PublicPageId;
  titleKey: MessageKey;
  introKey: MessageKey;
  sections: PublicSection[];
  /** Page-specific action (the download button) under the intro. */
  children?: ReactNode;
}) {
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const { effective } = useComfort();
  const local = useMemo(() => makeStyles(colors, effective), [colors, effective]);

  function goBack() {
    // Reached by deep link there is nothing to pop; the login screen
    // is the public entry these pages hang off.
    if (router.canGoBack()) router.back();
    else router.replace("/login");
  }

  return (
    <Screen
      locale={locale}
      title={t(locale, titleKey)}
      action={<Btn label={t(locale, "back")} tone="ghost" onPress={goBack} />}
    >
      {current === "privacy" ? (
        <View style={[local.banner, dir.row]}>
          <DaftarMascot size={92} pose="shield" />
          <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <SpeechBubble>{t(locale, "stampProtected")}</SpeechBubble>
            <Text style={[local.bannerText, dir.align]}>{t(locale, introKey)}</Text>
          </View>
        </View>
      ) : current === "developer" ? (
        <Card>
          <View style={[dir.row, { alignItems: "center", gap: 14 }]}>
            <AvatarInitials name={locale === "ar" ? "حازم بابكر" : "Hazem Babiker"} size={72} />
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text style={[local.intro, dir.align]}>
                {locale === "ar" ? "حازم بابكر" : "Hazem Babiker"}
              </Text>
              <StatusChip label={t(locale, "publicDeveloper")} tone="green" icon="code" />
            </View>
            <DaftarMascot size={72} pose="code" />
          </View>
          <Text style={[local.body, dir.align]}>{t(locale, introKey)}</Text>
          <View style={[dir.row, { gap: 10 }]}>
            <View style={[local.miniCard, { flex: 1 }]}>
              <Text style={[styles.strong, dir.align]}>{t(locale, "madeInSudan")}</Text>
            </View>
            <View style={[local.miniCard, { flex: 1 }]}>
              <Text style={[styles.strong, dir.align]}>{t(locale, "versionLabel")} 1.3.0</Text>
            </View>
          </View>
          <Stamp label={t(locale, "stampSudan")} />
        </Card>
      ) : (
        <Card>
          <View style={local.introRow}>
            <DaftarMascot size={84} pose={PAGE_POSE[current]} />
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <SpeechBubble>{t(locale, "daftarName")}</SpeechBubble>
              <Text style={[local.intro, dir.align]}>{t(locale, introKey)}</Text>
            </View>
          </View>
        </Card>
      )}
      {current === "about" ? (
        <>
          <Text style={[styles.strong, dir.align]} accessibilityRole="header">
            {t(locale, "publicAboutSystemTitle")}
          </Text>
          <Squiggle width={96} />
          <View style={[dir.row, { flexWrap: "wrap", gap: 10 }]}>
            {ABOUT_FEATURES.map((feature) => (
              <View key={feature.labelKey} style={local.feature}>
                <IconBadge kind={feature.icon} tone={feature.tone} size={52} round />
                <Text style={[styles.strong, { textAlign: "center" }]}>
                  {t(locale, feature.labelKey)}
                </Text>
              </View>
            ))}
          </View>
          <View style={[local.banner, dir.row]}>
            <GlyphIcon kind="shield" color={colors.onPrimary} size={28} />
            <Text style={[local.bannerText, dir.align, { flex: 1 }]}>
              {t(locale, "madeInSudan")}
            </Text>
            <Stamp label={t(locale, "stampSudan")} />
          </View>
        </>
      ) : null}
      <Card>
        {children}
        {sections.map((section, index) => (
          <View key={section.headingKey} style={local.entry}>
            <View style={local.entryHead}>
              {current === "privacy" ? (
                <IconBadge kind="check" tone="green" size={40} round />
              ) : (
                <Text style={local.entryNumber}>{index + 1}</Text>
              )}
              <Text style={[styles.strong, dir.align, local.entryTitle]} accessibilityRole="header">
                {t(locale, section.headingKey)}
              </Text>
            </View>
            {section.bodyKeys.map((bodyKey) => (
              <Text key={bodyKey} style={[local.body, dir.align]}>
                {t(locale, bodyKey)}
              </Text>
            ))}
          </View>
        ))}
      </Card>
      <Card>
        <Text style={[styles.strong, dir.align]}>{t(locale, "publicPages")}</Text>
        <PublicPageLinks locale={locale} current={current} />
      </Card>
      {current === "privacy" ? (
        <>
          <Stamp label={t(locale, "stampProtected")} tone="rose" />
          <Btn label={t(locale, "understood")} onPress={goBack} />
        </>
      ) : null}
      <View style={local.footer}>
        <Btn label={t(locale, "back")} tone="ghost" onPress={goBack} />
      </View>
    </Screen>
  );
}

function makeStyles(colors: MadrastiColors, eff: EffectiveComfort) {
  const fs = (base: number) => scaledFontSize(base, eff);
  const lh = (base: number) => scaledLineHeight(base, eff);
  return StyleSheet.create({
    tabRow: { flexDirection: "row" },
    tab: {
      color: colors.ink,
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.border,
      borderTopStartRadius: 14,
      borderTopEndRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 4,
      fontSize: fs(14),
      lineHeight: lh(14),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      overflow: "hidden",
    },
    introRow: { flexDirection: "row", alignItems: "center", gap: 14 },
    intro: {
      flex: 1,
      color: colors.text,
      fontSize: fs(18),
      lineHeight: lh(18),
      fontFamily: fontFamily.regular,
    },
    banner: {
      backgroundColor: colors.primaryDeep,
      borderRadius: 22,
      padding: 18,
      gap: 14,
      alignItems: "center",
    },
    bannerText: {
      color: colors.onPrimary,
      fontSize: fs(17),
      lineHeight: lh(17),
      fontWeight: "700",
      fontFamily: fontFamily.bold,
    },
    miniCard: {
      backgroundColor: colors.chipSandBg,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 12,
    },
    feature: {
      flexGrow: 1,
      flexBasis: "30%",
      minWidth: 96,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.borderGreen,
      borderRadius: 18,
      padding: 14,
      gap: 8,
      alignItems: "center",
    },
    entry: {
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      paddingVertical: 12,
      gap: 6,
    },
    entryHead: { flexDirection: "row", alignItems: "center", gap: 10 },
    entryNumber: {
      color: colors.stamp,
      borderWidth: 1.5,
      borderColor: colors.stamp,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 2,
      fontSize: fs(15),
      lineHeight: lh(15),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      overflow: "hidden",
      transform: [{ rotate: "-6deg" }],
    },
    entryTitle: { flex: 1, fontSize: fs(19), lineHeight: lh(19) },
    body: {
      color: colors.text,
      fontSize: fs(17),
      lineHeight: lh(17),
      fontFamily: fontFamily.regular,
    },
    footer: { alignItems: "stretch" },
  });
}

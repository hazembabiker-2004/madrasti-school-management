import { router } from "expo-router";
import { useMemo, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { DaftarMascot, type DaftarPose } from "@/components/madrasti/mosaic-welcome";
import {
  Btn,
  Card,
  fontFamily,
  rtl,
  Screen,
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
  privacy: "stamp",
  developer: "wave",
};

export type PublicSection = { headingKey: MessageKey; bodyKeys: MessageKey[] };

/**
 * Index-tab links to the public pages. Callers wrap them: a stacked
 * card on "more" and inside each public page, a wrapping row under
 * the login form. `current` hides the page already open.
 */
export function PublicPageLinks({ locale, current }: { locale: Locale; current?: PublicPageId }) {
  return (
    <>
      {PUBLIC_PAGES.filter((page) => page.id !== current).map((page) => (
        <Btn
          key={page.id}
          label={t(locale, page.labelKey)}
          tone="ghost"
          onPress={() => router.push(page.route)}
        />
      ))}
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
      <Card>
        <View style={local.tabRow}>
          <Text style={local.tab}>{t(locale, titleKey)}</Text>
        </View>
        <View style={local.introRow}>
          <DaftarMascot size={72} pose={PAGE_POSE[current]} />
          <Text style={[local.intro, dir.align]}>{t(locale, introKey)}</Text>
        </View>
        {children}
        <View style={local.doubleRule} />
        {sections.map((section, index) => (
          <View key={section.headingKey} style={local.entry}>
            <View style={local.entryHead}>
              <Text style={local.entryNumber}>{index + 1}</Text>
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
      borderTopStartRadius: 10,
      borderTopEndRadius: 10,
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
    doubleRule: {
      borderTopWidth: 3,
      borderTopColor: colors.brass,
      marginTop: 6,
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
      borderRadius: 6,
      paddingHorizontal: 8,
      paddingVertical: 2,
      fontSize: fs(15),
      lineHeight: lh(15),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      overflow: "hidden",
      transform: [{ rotate: "-2deg" }],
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

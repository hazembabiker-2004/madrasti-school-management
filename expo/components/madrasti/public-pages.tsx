import { router } from "expo-router";
import { useMemo, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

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
// "more" tab. Every page is a register sheet in the «دفتر المدرسة»
// identity — an intro card, one card per section, then ghost links to
// the sibling pages and a back button in the header.
export type PublicPageId = "download" | "about" | "privacy" | "developer";

export const PUBLIC_PAGES: { id: PublicPageId; route: `/${PublicPageId}`; labelKey: MessageKey }[] =
  [
    { id: "download", route: "/download", labelKey: "publicDownload" },
    { id: "about", route: "/about", labelKey: "publicAbout" },
    { id: "privacy", route: "/privacy", labelKey: "publicPrivacy" },
    { id: "developer", route: "/developer", labelKey: "publicDeveloper" },
  ];

export type PublicSection = { headingKey: MessageKey; bodyKeys: MessageKey[] };

/**
 * Ghost links to the public pages. Callers wrap them: a stacked card
 * on "more" and inside each public page, a wrapping row under the
 * login form. `current` hides the page already open.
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
        <Text style={[local.intro, dir.align]}>{t(locale, introKey)}</Text>
        {children}
      </Card>
      {sections.map((section) => (
        <Card key={section.headingKey}>
          <Text style={[styles.strong, dir.align]} accessibilityRole="header">
            {t(locale, section.headingKey)}
          </Text>
          {section.bodyKeys.map((bodyKey) => (
            <Text key={bodyKey} style={[local.body, dir.align]}>
              {t(locale, bodyKey)}
            </Text>
          ))}
        </Card>
      ))}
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
    intro: {
      color: colors.text,
      fontSize: fs(16),
      lineHeight: lh(16),
      fontFamily: fontFamily.regular,
    },
    body: {
      color: colors.muted,
      fontSize: fs(15),
      lineHeight: lh(15),
      fontFamily: fontFamily.regular,
    },
    footer: { alignItems: "stretch" },
  });
}

import { useState } from "react";
import { Linking, Text, View } from "react-native";

import { DownloadSheet } from "@/components/madrasti/download-progress";
import { PublicPageScreen } from "@/components/madrasti/public-pages";
import {
  Btn,
  Card,
  IconBadge,
  rtl,
  Stamp,
  StatusChip,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import {
  DOWNLOAD_ROWS,
  DOWNLOAD_ROWS_LITE,
  downloadProgressView,
  type DownloadPhase,
} from "@/lib/madrasti/download-progress";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";
import { isLite } from "@/lib/variant";

// The website's download page is the one place the Android APK is
// handed out; the app only opens it, it never bundles a binary or a
// store link. Apple has no link at all until its app exists.
const DOWNLOAD_PAGE_URL = "https://madrasti-azure.vercel.app/download";

export default function DownloadScreen() {
  const { locale } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const [failed, setFailed] = useState(false);
  const [phase, setPhase] = useState<DownloadPhase>("idle");

  async function openDownloadPage() {
    if (phase === "downloading") return;
    setFailed(false);
    setPhase("downloading");
    try {
      await Linking.openURL(DOWNLOAD_PAGE_URL);
      // The stamp means the page really opened — nothing more.
      setPhase("done");
    } catch {
      setPhase("error");
      setFailed(true);
    }
  }

  return (
    <PublicPageScreen
      locale={locale}
      current="download"
      titleKey="publicDownload"
      introKey="publicDownloadIntro"
      sections={[
        { headingKey: "publicDownloadAndroidTitle", bodyKeys: ["publicDownloadAndroidBody"] },
        { headingKey: "publicDownloadPwaTitle", bodyKeys: ["publicDownloadPwaBody"] },
        { headingKey: "publicDownloadAppleTitle", bodyKeys: ["publicDownloadAppleBody"] },
        { headingKey: "publicDownloadInviteTitle", bodyKeys: ["publicDownloadInviteBody"] },
      ]}
    >
      {/* Lite / Modern sheets of the download image; both open the one
          official download page (the app never bundles a binary). */}
      <Card>
        <View style={[dir.row, { justifyContent: "space-between", alignItems: "center" }]}>
          <IconBadge kind="download" tone="green" size={52} />
          <Stamp label={t(locale, "badgeLightest")} rect />
        </View>
        <Text style={[styles.strong, dir.align]}>Lite</Text>
        <StatusChip label="Android 8+" tone="green" icon="check" />
        <Text style={[styles.muted, dir.align]}>{t(locale, "publicDownloadAndroidBody")}</Text>
        <Btn
          label={t(locale, "publicDownloadOpenPage")}
          busy={phase === "downloading"}
          onPress={() => void openDownloadPage()}
        />
      </Card>
      <Card>
        <View style={[dir.row, { justifyContent: "space-between", alignItems: "center" }]}>
          <IconBadge kind="download" tone="blue" size={52} />
          <Stamp label={t(locale, "badgeNewest")} rect />
        </View>
        <Text style={[styles.strong, dir.align]}>Modern</Text>
        <StatusChip label="Android 11+" tone="blue" icon="check" />
        <Btn
          label={t(locale, "publicDownloadOpenPage")}
          tone="navy"
          busy={phase === "downloading"}
          onPress={() => void openDownloadPage()}
        />
      </Card>
      <StatusChip label={t(locale, "worksOffline")} tone="green" icon="check" />
      <StatusChip label={t(locale, "publicDownloadAppleTitle")} tone="sand" icon="clock" />
      <Stamp label={t(locale, "stampSudan")} />
      {phase !== "idle" ? (
        <DownloadSheet
          locale={locale}
          name={t(locale, "publicDownload")}
          headlineOverride={phase === "downloading" ? t(locale, "downloadOpeningPage") : undefined}
          view={downloadProgressView(phase, 0, null, isLite ? DOWNLOAD_ROWS_LITE : DOWNLOAD_ROWS)}
        />
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" style={[styles.muted, dir.align]}>
          {t(locale, "publicDownloadOpenFailed")}
        </Text>
      ) : null}
    </PublicPageScreen>
  );
}

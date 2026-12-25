import { useState } from "react";
import { Linking, Text } from "react-native";

import { PublicPageScreen } from "@/components/madrasti/public-pages";
import { Btn, rtl, useMadrastiStyles } from "@/components/madrasti/ui";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";

// The website's download page is the one place the Android APK is
// handed out; the app only opens it, it never bundles a binary or a
// store link. Apple has no link at all until its app exists.
const DOWNLOAD_PAGE_URL = "https://madrasti-azure.vercel.app/download";

export default function DownloadScreen() {
  const { locale } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const [failed, setFailed] = useState(false);

  async function openDownloadPage() {
    setFailed(false);
    try {
      await Linking.openURL(DOWNLOAD_PAGE_URL);
    } catch {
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
      <Btn label={t(locale, "publicDownloadOpenPage")} onPress={() => void openDownloadPage()} />
      {failed ? (
        <Text accessibilityRole="alert" style={[styles.muted, dir.align]}>
          {t(locale, "publicDownloadOpenFailed")}
        </Text>
      ) : null}
    </PublicPageScreen>
  );
}

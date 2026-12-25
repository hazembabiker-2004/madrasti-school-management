import { PublicPageScreen } from "@/components/madrasti/public-pages";
import { useSession } from "@/lib/madrasti/session";

export default function AboutScreen() {
  const { locale } = useSession();
  return (
    <PublicPageScreen
      locale={locale}
      current="about"
      titleKey="publicAbout"
      introKey="publicAboutIntro"
      sections={[
        { headingKey: "publicAboutSystemTitle", bodyKeys: ["publicAboutSystemBody"] },
        { headingKey: "publicAboutDailyTitle", bodyKeys: ["publicAboutDailyBody"] },
        { headingKey: "publicAboutLanguagesTitle", bodyKeys: ["publicAboutLanguagesBody"] },
        { headingKey: "publicAboutDevicesTitle", bodyKeys: ["publicAboutDevicesBody"] },
      ]}
    />
  );
}

import { PublicPageScreen } from "@/components/madrasti/public-pages";
import { useSession } from "@/lib/madrasti/session";

// The developer page names the person and the place only: no email,
// no personal contact details, nothing secret.
export default function DeveloperScreen() {
  const { locale } = useSession();
  return (
    <PublicPageScreen
      locale={locale}
      current="developer"
      titleKey="publicDeveloper"
      introKey="publicDeveloperIntro"
      sections={[
        { headingKey: "publicDeveloperWhoTitle", bodyKeys: ["publicDeveloperWhoBody"] },
        { headingKey: "publicDeveloperWhyTitle", bodyKeys: ["publicDeveloperWhyBody"] },
        {
          headingKey: "publicDeveloperIdentityTitle",
          bodyKeys: ["publicDeveloperIdentityBody"],
        },
      ]}
    />
  );
}

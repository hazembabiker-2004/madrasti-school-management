import { PublicPageScreen } from "@/components/madrasti/public-pages";
import { useSession } from "@/lib/madrasti/session";

export default function PrivacyScreen() {
  const { locale } = useSession();
  return (
    <PublicPageScreen
      locale={locale}
      current="privacy"
      titleKey="publicPrivacy"
      introKey="publicPrivacyIntro"
      sections={[
        { headingKey: "publicPrivacyIsolationTitle", bodyKeys: ["publicPrivacyIsolationBody"] },
        { headingKey: "publicPrivacyRolesTitle", bodyKeys: ["publicPrivacyRolesBody"] },
        { headingKey: "publicPrivacyInvitesTitle", bodyKeys: ["publicPrivacyInvitesBody"] },
        { headingKey: "publicPrivacyAuditTitle", bodyKeys: ["publicPrivacyAuditBody"] },
        { headingKey: "publicPrivacyNoSaleTitle", bodyKeys: ["publicPrivacyNoSaleBody"] },
        { headingKey: "publicPrivacySessionsTitle", bodyKeys: ["publicPrivacySessionsBody"] },
        { headingKey: "publicPrivacyStudentsTitle", bodyKeys: ["publicPrivacyStudentsBody"] },
      ]}
    />
  );
}

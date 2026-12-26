import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { NotebookSection, PublicPage } from "@/components/app/PublicPage";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "الخصوصية والحماية | مدرستي" },
      {
        name: "description",
        content:
          "كيف يحمي مدرستي بيانات المؤسسات والطلاب: عزل المؤسسات، صلاحيات الأدوار، الدعوات فقط، وسجل التدقيق.",
      },
    ],
  }),
  component: PrivacyPage,
});

const ITEMS = [
  "isolation",
  "roles",
  "invite",
  "audit",
  "sessions",
  "offline",
  "captcha",
  "noSale",
  "students",
] as const;

/**
 * Public privacy page. Every statement mirrors how the system actually
 * behaves — RLS organization isolation, role/branch scopes, invite-only
 * accounts, the audit log, the unencrypted 7-day web offline copies and
 * the third-party captcha widget — with no invented legal promises and
 * no claimed certifications.
 */
function PrivacyPage() {
  const { t } = useTranslation();

  return (
    <PublicPage
      current="privacy"
      title={t("public.privacy.title")}
      intro={t("public.privacy.intro")}
    >
      {ITEMS.map((item) => (
        <NotebookSection key={item} title={t(`public.privacy.${item}Title`)}>
          <p>{t(`public.privacy.${item}Body`)}</p>
        </NotebookSection>
      ))}
      <p className="px-1 leading-8 text-muted-foreground">{t("public.privacy.closing")}</p>
    </PublicPage>
  );
}

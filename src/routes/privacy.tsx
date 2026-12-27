import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { PublicPage, StampBadge } from "@/components/app/PublicPage";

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
 * Public privacy page as one long ledger sheet: numbered entries on
 * ruled rows behind the fixed red margin, دفتر stamping the page —
 * a different page of the register from about's contents index.
 * Every statement mirrors how the system actually behaves, technical
 * terms explained in human words before any abbreviation, with no
 * invented legal promises and no claimed certifications.
 */
function PrivacyPage() {
  const { t } = useTranslation();

  return (
    <PublicPage
      current="privacy"
      pose="stamp"
      title={t("public.privacy.title")}
      intro={t("public.privacy.intro")}
    >
      <section className="notebook-surface ruled-paper ledger-margin relative px-5 py-7 sm:px-8">
        <span className="index-tab absolute -top-4 start-6 bg-stamp/15 px-3 py-1 text-sm font-bold">
          {t("public.nav.privacy")}
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <DaftarMascot pose="stamp" className="size-16 shrink-0" />
          <StampBadge>{t("public.nav.privacy")}</StampBadge>
        </div>
        <ol className="mt-4 divide-y divide-border/70">
          {ITEMS.map((item, index) => (
            <li key={item} className="flex items-start gap-4 py-5">
              <span
                aria-hidden="true"
                className="stamp-outline mt-1 shrink-0 -rotate-2 px-2 py-0.5 text-base font-bold text-stamp"
              >
                {index + 1}
              </span>
              <div className="min-w-0">
                <h2 className="text-xl font-bold leading-snug">
                  {t(`public.privacy.${item}Title`)}
                </h2>
                <p className="mt-1 text-base leading-8 text-foreground/85">
                  {t(`public.privacy.${item}Body`)}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <p className="double-rule mt-2 pt-5 text-base leading-8 text-foreground/85">
          {t("public.privacy.closing")}
        </p>
      </section>
    </PublicPage>
  );
}

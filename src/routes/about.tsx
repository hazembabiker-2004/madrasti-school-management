import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { NotebookSection, PublicPage } from "@/components/app/PublicPage";

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { title: "عن مدرستي | مدرستي" },
      {
        name: "description",
        content:
          "مدرستي نظام عربي لإدارة المدارس والمؤسسات التعليمية: حضور ودرجات وجدول ورسوم وإشعارات وتقارير، على الويب والهاتف.",
      },
    ],
  }),
  component: AboutPage,
});

const FEATURES = ["orgs", "attendance", "grades", "timetable", "fees", "reports"] as const;

/** Public about page: what the system and the app manage, signed out. */
function AboutPage() {
  const { t } = useTranslation();

  return (
    <PublicPage current="about" title={t("public.about.title")} intro={t("public.about.intro")}>
      <section aria-label={t("public.about.featuresTitle")}>
        <h2 className="double-rule pb-2 text-xl font-bold">{t("public.about.featuresTitle")}</h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <article key={feature} className="notebook-surface ledger-margin p-5">
              <h3 className="text-lg font-bold leading-snug">
                {t(`public.about.${feature}Title`)}
              </h3>
              <p className="mt-2 leading-8 text-muted-foreground">
                {t(`public.about.${feature}Body`)}
              </p>
            </article>
          ))}
        </div>
      </section>

      <NotebookSection title={t("public.about.languagesTitle")}>
        <p>{t("public.about.languagesBody")}</p>
      </NotebookSection>

      <NotebookSection title={t("public.about.devicesTitle")}>
        <p>{t("public.about.devicesBody")}</p>
      </NotebookSection>
    </PublicPage>
  );
}

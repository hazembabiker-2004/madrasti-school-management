import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { DaftarMascot, type DaftarPose } from "@/components/app/MosaicWelcome";
import { NotebookSection, PublicPage, Sticker } from "@/components/app/PublicPage";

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

const FEATURES: { key: string; pose: DaftarPose }[] = [
  { key: "orgs", pose: "wave" },
  { key: "attendance", pose: "point" },
  { key: "grades", pose: "stamp" },
  { key: "timetable", pose: "carry" },
  { key: "fees", pose: "point" },
  { key: "reports", pose: "stamp" },
];

/**
 * Public about page as the register's contents page: a numbered
 * index on ruled rows — not a grid of identical SaaS cards. دفتر
 * points, stamps and carries beside the entries; language and
 * devices sit as tilted margin notes with stickers.
 */
function AboutPage() {
  const { t } = useTranslation();

  return (
    <PublicPage
      current="about"
      pose="point"
      title={t("public.about.title")}
      intro={t("public.about.intro")}
    >
      <section
        aria-label={t("public.about.featuresTitle")}
        className="notebook-surface ruled-paper ledger-margin relative p-5 pt-7 sm:p-7 sm:pt-8"
      >
        <span className="index-tab absolute -top-4 start-6 bg-brass/20 px-3 py-1 text-sm font-bold">
          {t("public.nav.about")}
        </span>
        <h2 className="double-rule pb-2 text-2xl font-bold">{t("public.about.featuresTitle")}</h2>
        <p className="mt-2 text-base leading-8 text-foreground/80">
          {t("public.about.contentsNote")}
        </p>
        <ol className="mt-4 divide-y divide-border/70">
          {FEATURES.map((feature, index) => (
            <li key={feature.key} className="flex items-start gap-4 py-4">
              <span
                aria-hidden="true"
                className="stamp-outline mt-1 shrink-0 px-2 py-0.5 text-base font-bold text-brass"
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-xl font-bold leading-snug">
                  {t(`public.about.${feature.key}Title`)}
                </h3>
                <p className="mt-1 text-base leading-8 text-foreground/85">
                  {t(`public.about.${feature.key}Body`)}
                </p>
              </div>
              <DaftarMascot pose={feature.pose} className="hidden size-14 shrink-0 sm:block" />
            </li>
          ))}
        </ol>
      </section>

      <NotebookSection
        title={t("public.about.languagesTitle")}
        variant="margin-note"
        pose="wave"
        tab={t("public.about.languagesStamp")}
      >
        <p>{t("public.about.languagesBody")}</p>
        <Sticker>{t("public.about.languagesStamp")}</Sticker>
      </NotebookSection>

      <NotebookSection
        title={t("public.about.devicesTitle")}
        variant="ticket"
        pose="carry"
        tab={t("public.about.devicesStamp")}
      >
        <p>{t("public.about.devicesBody")}</p>
        <Sticker>{t("public.about.devicesStamp")}</Sticker>
      </NotebookSection>
    </PublicPage>
  );
}

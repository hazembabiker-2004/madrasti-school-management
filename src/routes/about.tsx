import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import {
  BellRing,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
  School,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { DaftarMascot, type DaftarPose } from "@/components/app/MosaicWelcome";
import { PastelIcon, StampCircle, SudanFlag } from "@/components/app/notebook";
import { type PastelTone } from "@/components/app/notebook-pastel";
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

const FEATURES: { key: string; pose: DaftarPose; icon: LucideIcon; tone: PastelTone }[] = [
  { key: "attendance", pose: "point", icon: ClipboardCheck, tone: "green" },
  { key: "grades", pose: "stamp", icon: GraduationCap, tone: "amber" },
  { key: "timetable", pose: "carry", icon: CalendarDays, tone: "blue" },
  { key: "fees", pose: "point", icon: Wallet, tone: "rose" },
  { key: "reports", pose: "stamp", icon: BellRing, tone: "lavender" },
  { key: "orgs", pose: "wave", icon: School, tone: "sand" },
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
        <ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <li key={feature.key} className="notebook-surface flex items-start gap-3 p-4">
              <PastelIcon icon={feature.icon} tone={feature.tone} />
              <span className="sr-only">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <h3 className="text-xl font-bold leading-snug">
                  {t(`public.about.${feature.key}Title`)}
                </h3>
                <p className="mt-1 text-base leading-8 text-foreground/85">
                  {t(`public.about.${feature.key}Body`)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-wrap items-center gap-4 rounded-[22px] bg-primary-deep p-6 text-white shadow-[var(--shadow-card)] sm:p-8">
        <DaftarMascot pose="wave" className="size-20 shrink-0" />
        <div className="min-w-56 flex-1">
          <h2 className="flex items-center gap-3 text-2xl font-extrabold text-white">
            <SudanFlag />
            {t("public.about.madeForSudan")}
          </h2>
          <p className="mt-2 text-lg leading-8 text-white/90">
            {t("public.about.madeForSudanBody")}
          </p>
        </div>
        <StampCircle className="border-white text-white">{t("common.sudanStamp")}</StampCircle>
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

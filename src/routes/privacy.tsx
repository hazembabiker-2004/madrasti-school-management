import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Link } from "@tanstack/react-router";
import {
  Building2,
  Check,
  KeyRound,
  Lock,
  ScrollText,
  ShieldCheck,
  Smartphone,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { PastelIcon, SpeechBubble, StampCircle, SudanFlag } from "@/components/app/notebook";
import { type PastelTone } from "@/components/app/notebook-pastel";
import { PublicPage } from "@/components/app/PublicPage";
import { Button } from "@/components/ui/button";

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

const ITEMS: { key: string; icon: LucideIcon; tone: PastelTone }[] = [
  { key: "isolation", icon: Building2, tone: "green" },
  { key: "invite", icon: UserCheck, tone: "blue" },
  { key: "offline", icon: Lock, tone: "lavender" },
  { key: "noSale", icon: ShieldCheck, tone: "rose" },
  { key: "sessions", icon: Smartphone, tone: "amber" },
  { key: "roles", icon: KeyRound, tone: "sand" },
  { key: "audit", icon: ScrollText, tone: "blue" },
  { key: "captcha", icon: UserCheck, tone: "green" },
  { key: "students", icon: Users, tone: "orange" },
];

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
      <section className="relative flex flex-wrap items-center gap-4 rounded-[22px] bg-primary-deep p-6 text-white shadow-[var(--shadow-card)] sm:p-8">
        <div className="relative">
          <DaftarMascot pose="shield" className="size-24 shrink-0" />
          <SpeechBubble className="absolute -top-3 start-full ms-1 whitespace-nowrap">
            {t("public.privacy.bannerBubble")}
          </SpeechBubble>
        </div>
        <div className="min-w-56 flex-1">
          <h2 className="text-2xl font-extrabold text-white">{t("public.privacy.title")}</h2>
          <p className="mt-2 text-lg leading-8 text-white/90">{t("public.privacy.intro")}</p>
        </div>
        <ShieldCheck className="size-16 shrink-0 text-chip-green" aria-hidden />
      </section>
      <section className="notebook-surface ruled-paper ledger-margin relative px-5 py-7 sm:px-8">
        <ol className="mt-4 divide-y divide-border/70">
          {ITEMS.map((item) => (
            <li key={item.key} className="flex items-start gap-4 py-5">
              <PastelIcon icon={item.icon} tone={item.tone} className="rounded-full" />
              <span
                aria-hidden
                className="mt-3 grid size-6 shrink-0 place-items-center rounded-full bg-chip-green text-primary"
              >
                <Check className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="text-xl font-bold leading-snug">
                  {t(`public.privacy.${item.key}Title`)}
                </h2>
                <p className="mt-1 text-base leading-8 text-foreground/85">
                  {t(`public.privacy.${item.key}Body`)}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <p className="min-w-56 flex-1 text-base leading-8 text-foreground/85">
            {t("public.privacy.closing")}
          </p>
          <StampCircle tone="red">{t("public.privacy.protectedStamp")}</StampCircle>
        </div>
        <Button asChild size="lg" className="mt-6 min-h-[54px] w-full text-[17px]">
          <Link to="/login">{t("public.privacy.understood")}</Link>
        </Button>
        <p className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <SudanFlag className="h-4 w-6" />
          {t("common.madeInSudan")}
        </p>
      </section>
    </PublicPage>
  );
}

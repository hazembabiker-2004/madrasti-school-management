import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Link } from "@tanstack/react-router";
import { Code2, Info, MessageCircle } from "lucide-react";

import { BrandMark } from "@/components/app/Brand";
import { SpeechBubble, StampCircle, StatusChip, SudanFlag } from "@/components/app/notebook";
import { Button } from "@/components/ui/button";
import { ANDROID_DOWNLOADS } from "@/lib/downloads";
import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { PublicPage, StampBadge, Sticker } from "@/components/app/PublicPage";

export const Route = createFileRoute("/developer")({
  head: () => ({
    meta: [
      { title: "عن المطوّر | مدرستي" },
      {
        name: "description",
        content: "حازم بابكر، مطوّر نظام مدرستي لإدارة المدارس والمؤسسات التعليمية، من السودان.",
      },
    ],
  }),
  component: DeveloperPage,
});

/**
 * Public developer page as the register's cover: دفتر carries the
 * sheet in, stickers in the margin, a signature line at the foot.
 * Name and country only — no email, no secret, no personal link.
 */
function DeveloperPage() {
  const { t } = useTranslation();

  return (
    <PublicPage
      current="developer"
      pose="code"
      title={t("public.developer.title")}
      intro={t("public.developer.role")}
    >
      <section className="notebook-surface ruled-paper ledger-margin relative px-6 py-8 sm:px-10">
        <span className="index-tab absolute -top-4 start-6 bg-accent px-3 py-1 text-sm font-bold">
          {t("public.developer.coverNote")}
        </span>
        <div className="relative mb-6 flex items-center gap-4">
          <DaftarMascot pose="code" className="size-24 shrink-0 sm:size-28" />
          <SpeechBubble>{t("common.daftarName")}</SpeechBubble>
          <Code2 className="size-8 text-primary" aria-hidden />
        </div>
        <div className="notebook-surface flex flex-wrap items-center gap-5 p-5">
          <span
            aria-hidden
            className="grid size-20 shrink-0 place-items-center rounded-full bg-primary font-display text-2xl font-extrabold text-white"
          >
            {t("public.developer.initials")}
          </span>
          <div className="min-w-56 flex-1">
            <h2 className="text-3xl font-extrabold leading-tight">{t("public.developer.name")}</h2>
            <p className="mt-2">
              <StatusChip icon={Code2}>{t("public.developer.chip")}</StatusChip>
            </p>
            <p className="mt-2 text-lg leading-8 text-foreground/85">
              {t("public.developer.role")}
            </p>
          </div>
          <BrandMark className="size-14" />
          <StampBadge>{t("public.developer.stamp")}</StampBadge>
        </div>
        <p className="mt-6 text-center font-display text-xl font-bold leading-9 text-ink-navy">
          {t("public.developer.message")}
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <div className="notebook-surface flex items-center gap-3 p-4">
            <SudanFlag className="h-9 w-14" />
            <p className="font-bold">{t("common.madeInSudan")}</p>
          </div>
          <div className="notebook-surface flex items-center gap-3 p-4">
            <span className="grid size-11 place-items-center rounded-full bg-chip-blue text-chip-blue-foreground">
              <Info className="size-5" aria-hidden />
            </span>
            <p>
              <span className="block text-sm text-muted-foreground">
                {t("public.developer.versionLabel")}
              </span>
              <span className="font-display text-xl font-extrabold tabular-nums text-ink-navy">
                {ANDROID_DOWNLOADS[0]?.version ?? "—"}
              </span>
            </p>
          </div>
        </div>
        <Button asChild size="lg" className="mt-6 min-h-[54px] w-full text-[17px]">
          <Link to="/about">
            <MessageCircle className="size-5" aria-hidden />
            {t("public.developer.contact")}
          </Link>
        </Button>

        <div className="mt-6 flex flex-wrap gap-2">
          <Sticker>{t("public.developer.factSudan")}</Sticker>
          <Sticker className="rotate-1">{t("public.developer.factArabic")}</Sticker>
          <Sticker>{t("public.developer.factRegister")}</Sticker>
        </div>

        <div className="double-rule mt-7" aria-hidden="true" />
        <p className="mt-6 text-lg leading-9 text-foreground/85">{t("public.developer.body1")}</p>
        <p className="mt-3 text-lg leading-9 text-foreground/85">{t("public.developer.body2")}</p>

        <div className="mt-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xl font-bold">{t("public.developer.name")}</p>
            <p className="sign-line mt-6 text-base text-foreground/75">
              {t("public.developer.signatureLabel")}
            </p>
          </div>
          <StampCircle>{t("common.sudanStamp")}</StampCircle>
        </div>
      </section>
    </PublicPage>
  );
}

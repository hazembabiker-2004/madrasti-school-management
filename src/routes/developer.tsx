import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { BrandMark } from "@/components/app/Brand";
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
      pose="carry"
      title={t("public.developer.title")}
      intro={t("public.developer.role")}
    >
      <section className="notebook-surface ruled-paper ledger-margin relative px-6 py-8 sm:px-10">
        <span className="index-tab absolute -top-4 start-6 bg-accent px-3 py-1 text-sm font-bold">
          {t("public.developer.coverNote")}
        </span>
        <div className="flex flex-wrap items-center gap-5">
          <DaftarMascot pose="carry" className="size-24 shrink-0 sm:size-28" />
          <BrandMark className="size-16" />
          <div className="min-w-56 flex-1">
            <h2 className="text-3xl font-bold leading-tight">{t("public.developer.name")}</h2>
            <p className="mt-1 text-lg leading-8 text-foreground/85">
              {t("public.developer.role")}
            </p>
          </div>
          <StampBadge>{t("public.developer.stamp")}</StampBadge>
        </div>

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
          <DaftarMascot pose="wave" className="size-16" />
        </div>
      </section>
    </PublicPage>
  );
}

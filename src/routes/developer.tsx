import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { BrandMark } from "@/components/app/Brand";
import { PublicPage, StampBadge } from "@/components/app/PublicPage";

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
 * Public developer page: who built Madrasti. Name and country only —
 * no email, no secret, no personal account link.
 */
function DeveloperPage() {
  const { t } = useTranslation();

  return (
    <PublicPage
      current="developer"
      title={t("public.developer.title")}
      intro={t("public.developer.role")}
    >
      <section className="notebook-surface ledger-margin p-6 sm:p-8">
        <div className="flex flex-wrap items-center gap-4">
          <BrandMark className="size-16" />
          <div>
            <h2 className="text-2xl font-bold leading-tight">{t("public.developer.name")}</h2>
            <p className="mt-1 text-muted-foreground">{t("public.developer.role")}</p>
          </div>
          <div className="ms-auto">
            <StampBadge>{t("public.developer.stamp")}</StampBadge>
          </div>
        </div>
        <div className="double-rule mt-6" aria-hidden="true" />
        <p className="mt-6 text-base leading-8 text-muted-foreground">
          {t("public.developer.body1")}
        </p>
        <p className="mt-3 text-base leading-8 text-muted-foreground">
          {t("public.developer.body2")}
        </p>
      </section>
    </PublicPage>
  );
}

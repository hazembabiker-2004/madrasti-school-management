import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { NotebookSection, PublicPage, StampBadge } from "@/components/app/PublicPage";
import { Button } from "@/components/ui/button";
import { APK_DOWNLOAD_URL } from "@/lib/downloads";
import { useInstallPrompt } from "@/lib/pwa";

export const Route = createFileRoute("/download")({
  head: () => ({
    meta: [
      { title: "تنزيل مدرستي | مدرستي" },
      {
        name: "description",
        content: "تنزيل تطبيق مدرستي لأندرويد أو تثبيته من المتصفح على الشاشة الرئيسية.",
      },
    ],
  }),
  component: DownloadPage,
});

const PWA_STEPS = ["pwaStep1", "pwaStep2", "pwaStep3", "pwaStep4"] as const;

/**
 * Public download page, no sign-in required. The Android button exists
 * only when a verified APK URL is configured (src/lib/downloads.ts);
 * until then the honest state is "in preparation", never a fake link.
 * Apple has no package link at all — it is announced as coming soon.
 */
function DownloadPage() {
  const { t } = useTranslation();
  const { canInstall, promptInstall } = useInstallPrompt();

  return (
    <PublicPage
      current="download"
      title={t("public.download.title")}
      intro={t("public.download.intro")}
    >
      <NotebookSection title={t("public.download.androidTitle")}>
        <p>{t("public.download.androidBody")}</p>
        {APK_DOWNLOAD_URL ? (
          <Button asChild>
            <a href={APK_DOWNLOAD_URL} download>
              {t("public.download.androidButton")}
            </a>
          </Button>
        ) : (
          <>
            <p>
              <StampBadge>{t("public.download.androidPreparing")}</StampBadge>
            </p>
            <p>{t("public.download.androidPreparingHint")}</p>
          </>
        )}
      </NotebookSection>

      <NotebookSection title={t("public.download.pwaTitle")}>
        <p>{t("public.download.pwaBody")}</p>
        {canInstall ? (
          <Button type="button" onClick={() => void promptInstall()}>
            {t("public.download.pwaInstall")}
          </Button>
        ) : null}
        <ol className="space-y-2">
          {PWA_STEPS.map((step, index) => (
            <li key={step} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="stamp-outline mt-1 shrink-0 px-1.5 text-sm font-bold leading-6 text-brass"
              >
                {index + 1}
              </span>
              <span>{t(`public.download.${step}`)}</span>
            </li>
          ))}
        </ol>
      </NotebookSection>

      <NotebookSection
        title={t("public.download.appleTitle")}
        stamp={t("public.download.appleSoon")}
      >
        <p>{t("public.download.appleBody")}</p>
      </NotebookSection>

      <NotebookSection title={t("public.download.inviteTitle")}>
        <p>{t("public.download.inviteBody")}</p>
      </NotebookSection>
    </PublicPage>
  );
}

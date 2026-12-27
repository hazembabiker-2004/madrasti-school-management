import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ApkDownloadButton } from "@/components/app/DownloadProgress";
import { NotebookSection, PublicPage, StampBadge } from "@/components/app/PublicPage";
import { Button } from "@/components/ui/button";
import { ANDROID_DOWNLOADS, areDownloadsPublishable, isPublishedDownload } from "@/lib/downloads";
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
const INSTALL_STEPS = ["installStep1", "installStep2", "installStep3", "installStep4"] as const;

/**
 * Public download page, no sign-in required. The Android variants
 * (lite/modern) show size, version, both SHA-256 fingerprints (file
 * and signing certificate) and download buttons only when both
 * verified builds are published together in src/lib/downloads.ts
 * (areDownloadsPublishable fails closed on partial publication);
 * until then the honest state is "in preparation", never a fake link.
 * Apple has no package link at all — it is announced as coming soon.
 */
function DownloadPage() {
  const { t } = useTranslation();
  const { canInstall, promptInstall } = useInstallPrompt();
  const publishable = areDownloadsPublishable(ANDROID_DOWNLOADS);
  const anyPublished = publishable && ANDROID_DOWNLOADS.some(isPublishedDownload);

  return (
    <PublicPage
      current="download"
      title={t("public.download.title")}
      intro={t("public.download.intro")}
    >
      <NotebookSection title={t("public.download.androidTitle")}>
        <p>{t("public.download.androidBody")}</p>
        <p>{t("public.download.fakeLinkWarning")}</p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-start">
            <thead>
              <tr>
                <th scope="col" className="border-b border-border p-2 text-start">
                  <span className="sr-only">{t("public.download.variantComparison")}</span>
                </th>
                {ANDROID_DOWNLOADS.map((download) => (
                  <th
                    key={download.variant}
                    scope="col"
                    className="border-b border-border p-2 text-start"
                  >
                    {t(
                      download.variant === "lite"
                        ? "public.download.variantLiteName"
                        : "public.download.variantModernName",
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" className="border-b border-border p-2 text-start">
                  {t("public.download.variantSystem")}
                </th>
                {ANDROID_DOWNLOADS.map((download) => (
                  <td key={download.variant} className="border-b border-border p-2">
                    {t("public.download.variantSystemFrom", { version: download.minAndroid })}
                    {download.variant === "lite"
                      ? ` — ${t("public.download.variantLiteSystemHint")}`
                      : ""}
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row" className="border-b border-border p-2 text-start">
                  {t("public.download.variantFeatures")}
                </th>
                {ANDROID_DOWNLOADS.map((download) => (
                  <td key={download.variant} className="border-b border-border p-2">
                    {t(
                      download.variant === "lite"
                        ? "public.download.variantLiteFeatures"
                        : "public.download.variantModernFeatures",
                    )}
                  </td>
                ))}
              </tr>
              {anyPublished ? (
                <>
                  <tr>
                    <th scope="row" className="border-b border-border p-2 text-start">
                      {t("public.download.variantSize")}
                    </th>
                    {ANDROID_DOWNLOADS.map((download) => (
                      <td key={download.variant} className="border-b border-border p-2">
                        {anyPublished && isPublishedDownload(download) && download.sizeMiB !== null
                          ? `${download.sizeMiB.toFixed(1)} ${t("public.download.variantSizeUnit")}`
                          : t("public.download.androidPreparing")}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="border-b border-border p-2 text-start">
                      {t("public.download.variantVersion")}
                    </th>
                    {ANDROID_DOWNLOADS.map((download) => (
                      <td key={download.variant} className="border-b border-border p-2">
                        {anyPublished && isPublishedDownload(download)
                          ? download.version
                          : t("public.download.androidPreparing")}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="border-b border-border p-2 text-start">
                      {t("public.download.variantSha256")}
                    </th>
                    {ANDROID_DOWNLOADS.map((download) => (
                      <td
                        key={download.variant}
                        className="border-b border-border p-2 [overflow-wrap:anywhere]"
                      >
                        <code dir="ltr">
                          {isPublishedDownload(download)
                            ? download.sha256
                            : t("public.download.androidPreparing")}
                        </code>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row" className="border-b border-border p-2 text-start">
                      {t("public.download.variantCertSha256")}
                    </th>
                    {ANDROID_DOWNLOADS.map((download) => (
                      <td
                        key={download.variant}
                        className="border-b border-border p-2 [overflow-wrap:anywhere]"
                      >
                        <code dir="ltr">
                          {anyPublished && isPublishedDownload(download)
                            ? download.signingCertSha256
                            : t("public.download.androidPreparing")}
                        </code>
                      </td>
                    ))}
                  </tr>
                </>
              ) : null}
              <tr>
                <th scope="row" className="p-2 text-start">
                  <span className="sr-only">{t("public.download.androidButton")}</span>
                </th>
                {ANDROID_DOWNLOADS.map((download) => (
                  <td key={download.variant} className="p-2">
                    {anyPublished && isPublishedDownload(download) && download.url ? (
                      <ApkDownloadButton
                        url={download.url}
                        name={t(
                          download.variant === "lite"
                            ? "public.download.variantLiteName"
                            : "public.download.variantModernName",
                        )}
                        label={t("public.download.androidButton")}
                      />
                    ) : (
                      <StampBadge>{t("public.download.androidPreparing")}</StampBadge>
                    )}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p>{t("public.download.variantChooseHint")}</p>
        <p>{t("public.download.variantLargerNote")}</p>
        {anyPublished ? null : <p>{t("public.download.androidPreparingHint")}</p>}
      </NotebookSection>

      <NotebookSection title={t("public.download.installTitle")}>
        <p>{t("public.download.installIntro")}</p>
        <ol className="space-y-2">
          {INSTALL_STEPS.map((step, index) => (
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

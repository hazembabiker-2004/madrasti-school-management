import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ApkDownloadButton } from "@/components/app/DownloadProgress";
import { DaftarMascot, type DaftarPose } from "@/components/app/MosaicWelcome";
import { NotebookSection, PublicPage, StampBadge, Sticker } from "@/components/app/PublicPage";
import { StampCircle, TiltBadge } from "@/components/app/notebook";
import { Check, CloudOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ANDROID_DOWNLOADS,
  areDownloadsPublishable,
  isPublishedDownload,
  type AndroidDownload,
} from "@/lib/downloads";
import { useInstallPrompt } from "@/lib/pwa";
import { cn } from "@/lib/utils";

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
 * One choice ticket per phone kind. The question comes first — old
 * or modern? — and each answer is a differently named button, so
 * nobody has to decode a comparison table. Fingerprints live inside
 * a folded «verify» slip for whoever wants them. Buttons render
 * only when both verified builds are published together
 * (areDownloadsPublishable fails closed on partial publication).
 */
function ChoiceTicket({ download, published }: { download: AndroidDownload; published: boolean }) {
  const { t } = useTranslation();
  const lite = download.variant === "lite";
  const pose: DaftarPose = lite ? "carry" : "wave";
  return (
    <article
      data-variant={download.variant}
      className={cn(
        "notebook-surface ruled-paper ledger-margin relative flex flex-col p-5 pt-7 sm:p-6 sm:pt-8",
        lite ? "rotate-[-0.4deg]" : "rotate-[0.4deg]",
      )}
    >
      <span className="absolute -top-3 end-5">
        <TiltBadge>
          {t(lite ? "public.download.liteBadge" : "public.download.modernBadge")}
        </TiltBadge>
      </span>
      <span className="sr-only">
        {t(lite ? "public.download.liteChoiceTitle" : "public.download.modernChoiceTitle")}
      </span>
      <div className="flex items-center gap-3">
        <DaftarMascot pose={pose} className="size-16 shrink-0" />
        <h3 className="font-display text-xl font-extrabold leading-snug text-ink-navy">
          {t(lite ? "public.download.variantLiteName" : "public.download.variantModernName")}
        </h3>
      </div>
      <p className="mt-3 text-base leading-8 text-foreground/85">
        {t("public.download.variantSystemFrom", { version: download.minAndroid })}
        {lite ? ` — ${t("public.download.variantLiteSystemHint")}` : ""}
      </p>
      <p className="text-base leading-8 text-foreground/85">
        {t(lite ? "public.download.variantLiteFeatures" : "public.download.variantModernFeatures")}
      </p>
      {published && isPublishedDownload(download) && download.sizeMiB !== null ? (
        <p className="mt-1">
          <Sticker>
            {t("public.download.sizeVersion", {
              size: download.sizeMiB.toFixed(1),
              version: download.version,
            })}
          </Sticker>
        </p>
      ) : null}

      <div className="mt-5">
        {published && isPublishedDownload(download) && download.url ? (
          <ApkDownloadButton
            tone={lite ? "green" : "navy"}
            url={download.url}
            name={t(lite ? "public.download.variantLiteName" : "public.download.variantModernName")}
            label={t(lite ? "public.download.liteButton" : "public.download.modernButton")}
          />
        ) : (
          <StampBadge>{t("public.download.androidPreparing")}</StampBadge>
        )}
      </div>

      {published && isPublishedDownload(download) ? (
        <details className="group mt-5 border-t border-dashed border-border pt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center text-base font-semibold text-primary underline decoration-brass decoration-2 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {t("public.download.verifyTitle")}
          </summary>
          <div className="mt-2 space-y-3 text-base leading-8 text-foreground/85">
            <p>{t("public.download.verifyBody")}</p>
            <p>
              <span className="font-semibold">{t("public.download.variantSha256")}:</span>{" "}
              <code dir="ltr" className="break-all text-sm">
                {download.sha256}
              </code>
            </p>
            <p>
              <span className="font-semibold">{t("public.download.variantCertSha256")}:</span>{" "}
              <code dir="ltr" className="break-all text-sm">
                {download.signingCertSha256}
              </code>
            </p>
          </div>
        </details>
      ) : null}
    </article>
  );
}

/**
 * Public download page, no sign-in required. One human question,
 * two clearly named answers, then install steps, browser install,
 * Apple coming soon, and the invitation note. No fake links, ever.
 */
function DownloadPage() {
  const { t } = useTranslation();
  const { canInstall, promptInstall } = useInstallPrompt();
  const publishable = areDownloadsPublishable(ANDROID_DOWNLOADS);
  const anyPublished = publishable && ANDROID_DOWNLOADS.some(isPublishedDownload);

  return (
    <PublicPage
      current="download"
      pose="carry"
      title={t("public.download.title")}
      intro={t("public.download.intro")}
    >
      <section
        aria-label={t("public.download.androidTitle")}
        className="notebook-surface ruled-paper ledger-margin relative p-5 pt-7 sm:p-7 sm:pt-8"
      >
        <span className="index-tab absolute -top-4 start-6 bg-primary/15 px-3 py-1 text-sm font-bold">
          {t("public.download.androidTitle")}
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <DaftarMascot pose="point" className="size-20 shrink-0" />
          <div className="min-w-64 flex-1">
            <h2 className="text-3xl font-bold leading-tight">{t("public.download.question")}</h2>
            <p className="mt-2 text-lg leading-9 text-foreground/85">
              {t("public.download.questionHint")}
            </p>
          </div>
        </div>
        <p className="mt-4 text-base leading-8 text-foreground/85">
          {t("public.download.androidBody")}
        </p>
        <p className="mt-2 text-base font-medium leading-8 text-stamp">
          {t("public.download.fakeLinkWarning")}
        </p>

        <div className="mt-8 grid gap-6 md:grid-cols-2">
          {ANDROID_DOWNLOADS.map((download) => (
            <ChoiceTicket key={download.variant} download={download} published={anyPublished} />
          ))}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-border-green bg-chip-green px-4 py-3">
          <span className="grid size-11 place-items-center rounded-full bg-card text-primary">
            <CloudOff className="size-5" aria-hidden />
          </span>
          <p className="min-w-48 flex-1">
            <span className="block font-bold text-primary-deep">
              {t("public.download.offlineStrip")}
            </span>
            <span className="text-sm text-foreground/80">
              {t("public.download.offlineStripBody")}
            </span>
          </p>
          <Check className="size-5 text-primary" aria-hidden />
          <StampCircle className="size-16">{t("common.sudanStamp")}</StampCircle>
        </div>
        <div className="mt-6 space-y-2 text-base leading-8 text-foreground/85">
          <p>{t("public.download.variantChooseHint")}</p>
          <p>{t("public.download.variantLargerNote")}</p>
          {anyPublished ? null : <p>{t("public.download.androidPreparingHint")}</p>}
        </div>
      </section>

      <NotebookSection title={t("public.download.installTitle")} variant="ledger" pose="point">
        <p className="pt-3">{t("public.download.installIntro")}</p>
        <ol className="space-y-3 pb-1">
          {INSTALL_STEPS.map((step, index) => (
            <li key={step} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="stamp-outline mt-1 shrink-0 px-2 py-0.5 text-base font-bold text-brass"
              >
                {index + 1}
              </span>
              <span>{t(`public.download.${step}`)}</span>
            </li>
          ))}
        </ol>
      </NotebookSection>

      <NotebookSection title={t("public.download.pwaTitle")} variant="ticket" pose="carry">
        <p>{t("public.download.pwaBody")}</p>
        {canInstall ? (
          <Button
            type="button"
            size="lg"
            className="min-h-12 text-base"
            onClick={() => void promptInstall()}
          >
            {t("public.download.pwaInstall")}
          </Button>
        ) : null}
        <ol className="space-y-3">
          {PWA_STEPS.map((step, index) => (
            <li key={step} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="stamp-outline mt-1 shrink-0 px-2 py-0.5 text-base font-bold text-brass"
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
        variant="margin-note"
        pose="wave"
      >
        <p>{t("public.download.appleBody")}</p>
      </NotebookSection>

      <NotebookSection title={t("public.download.inviteTitle")} variant="cover" pose="stamp">
        <p>{t("public.download.inviteBody")}</p>
      </NotebookSection>
    </PublicPage>
  );
}

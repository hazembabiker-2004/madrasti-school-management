import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { Button } from "@/components/ui/button";
import {
  downloadFileName,
  downloadProgressView,
  formatMiB,
  saveBlob,
  shouldPaintProgress,
  streamDownload,
  type DownloadPhase,
  type DownloadProgressView,
} from "@/lib/download-progress";
import { cn } from "@/lib/utils";

/**
 * The دفتر download sheet: دفتر carries the day's sheet while its
 * ruled rows check off one by one — but only as real bytes land.
 * Each row is a true tenth of the file when the total is known;
 * without a total the rows breathe in turn (indeterminate) and the
 * sheet names the MiB received instead of inventing a percent.
 * The «تم» stamp lands only after the file is really saved.
 * Transform/opacity only, ten rows at most, and every motion stills
 * under prefers-reduced-motion — a weak phone just paints text.
 */
export function DownloadSheet({
  view,
  name,
  kind = "download",
  onCancel,
  onRetry,
  directUrl,
  className,
}: {
  view: DownloadProgressView;
  /** What is arriving, named for the person (variant, report, file). */
  name: string;
  kind?: "download" | "export";
  onCancel?: () => void;
  onRetry?: () => void;
  /** Native browser download fallback, always offered beside streaming. */
  directUrl?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { phase, percent } = view;
  const headline =
    phase === "done"
      ? t(kind === "export" ? "downloadSheet.exportDone" : "downloadSheet.done")
      : phase === "error"
        ? t("downloadSheet.failed")
        : phase === "cancelled"
          ? t("downloadSheet.cancelled")
          : percent === null && view.receivedBytes === 0
            ? t("downloadSheet.preparing", { name })
            : t("downloadSheet.receiving", { name });
  const detail =
    phase === "done"
      ? t(kind === "export" ? "downloadSheet.exportDoneHint" : "downloadSheet.doneHint")
      : phase === "error"
        ? t("downloadSheet.failedHint")
        : phase === "downloading"
          ? view.totalBytes !== null
            ? t("downloadSheet.receivedOf", {
                received: formatMiB(view.receivedBytes),
                total: formatMiB(view.totalBytes),
              })
            : view.receivedBytes > 0
              ? t("downloadSheet.receivedOnly", { received: formatMiB(view.receivedBytes) })
              : null
          : null;
  const activeRow = Math.min(view.rows - 1, view.checkedRows);

  return (
    <div
      className={cn("notebook-surface ledger-margin relative px-4 py-3 print:hidden", className)}
      data-testid="download-sheet"
      data-phase={phase}
    >
      <div className="flex items-start gap-3">
        <DaftarMascot
          pose={phase === "done" ? "stamp" : "carry"}
          className={cn(
            "size-14",
            phase === "downloading" && "download-daftar-carry motion-reduce:animate-none",
          )}
        />
        <div className="min-w-0 flex-1">
          <p role="status" className="font-bold leading-snug">
            {headline}
          </p>
          {detail ? <p className="mt-0.5 text-sm text-muted-foreground">{detail}</p> : null}
          {phase === "downloading" && kind === "download" ? (
            <p className="mt-0.5 text-sm text-muted-foreground">{t("downloadSheet.keepOpen")}</p>
          ) : null}
        </div>
        {percent !== null && phase === "downloading" ? (
          <span
            aria-hidden="true"
            className="stamp-outline shrink-0 px-2 py-0.5 text-lg font-bold tabular-nums text-primary"
          >
            {t("downloadSheet.percent", { percent })}
          </span>
        ) : null}
        {phase === "done" ? (
          <span className="stamp-in stamp-outline inline-flex shrink-0 -rotate-2 items-center gap-1 px-2 py-0.5 font-bold text-primary motion-reduce:animate-none">
            <Check className="size-4" aria-hidden />
            {t("common.actionSuccess")}
          </span>
        ) : null}
      </div>

      <div
        role="progressbar"
        aria-label={headline}
        {...(percent === null
          ? {}
          : {
              "aria-valuemin": 0,
              "aria-valuemax": 100,
              "aria-valuenow": percent,
              ...(detail ? { "aria-valuetext": detail } : {}),
            })}
        className="mt-3 space-y-1"
      >
        {Array.from({ length: view.rows }, (_, row) => {
          const checked = row < view.checkedRows;
          const active = phase === "downloading" && row === activeRow && !checked;
          const waiting = phase === "downloading" && percent === null;
          return (
            <div key={row} aria-hidden="true" className="flex items-center gap-2">
              <span
                className={cn(
                  "grid size-4 shrink-0 place-items-center rounded-[3px] border text-[10px] font-bold",
                  checked
                    ? "download-row-stamp border-primary bg-primary text-primary-foreground motion-reduce:animate-none"
                    : "border-border text-transparent",
                )}
              >
                <Check className="size-3" aria-hidden />
              </span>
              <span
                className={cn(
                  "relative h-2 flex-1 overflow-hidden rounded-[2px] border-b border-border",
                  checked ? "bg-primary/25" : "bg-muted/60",
                  waiting && "download-row-waiting motion-reduce:animate-none",
                  active && !waiting && "download-row-active motion-reduce:animate-none",
                )}
                style={waiting ? { animationDelay: `${row * 110}ms` } : undefined}
              />
            </div>
          );
        })}
      </div>

      {phase === "downloading" && onCancel ? (
        <div className="mt-3">
          <Button type="button" variant="outline" className="min-h-11 text-base" onClick={onCancel}>
            {t("downloadSheet.cancel")}
          </Button>
        </div>
      ) : null}
      {(phase === "error" || phase === "cancelled") && (onRetry || directUrl) ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {onRetry ? (
            <Button type="button" className="min-h-11 text-base" onClick={onRetry}>
              {t("downloadSheet.retry")}
            </Button>
          ) : null}
          {directUrl ? (
            <Button asChild variant="outline" className="min-h-11 text-base">
              <a href={directUrl} download>
                {t("downloadSheet.directLink")}
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * APK download with دفتر: streams the published file counting real
 * bytes, then saves it. The native direct link stays beside it —
 * the browser's own download manager (background, resumable) is the
 * right tool on a weak phone or a flaky connection, and the honest
 * fallback if streaming is refused (CSP/CORS on another host).
 * Only URLs the download page already gated as publishable reach
 * this button; it fetches exactly that URL and nothing else.
 */
export function ApkDownloadButton({
  url,
  name,
  label,
  tone = "green",
}: {
  url: string;
  name: string;
  label: string;
  /** Lite is chalkboard green; Modern is ink navy, as pictured. */
  tone?: "green" | "navy";
}) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<DownloadPhase>("idle");
  const [received, setReceived] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const paintedRef = useRef({ at: 0, bytes: 0 });

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const start = async () => {
    if (phase === "downloading" || abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    paintedRef.current = { at: 0, bytes: 0 };
    setReceived(0);
    setTotal(null);
    setPhase("downloading");
    try {
      const blob = await streamDownload(url, {
        signal: controller.signal,
        onProgress: (bytes, totalBytes) => {
          const now = Date.now();
          if (
            shouldPaintProgress(
              paintedRef.current.at,
              paintedRef.current.bytes,
              now,
              bytes,
              totalBytes,
            )
          ) {
            paintedRef.current = { at: now, bytes };
            setReceived(bytes);
            setTotal(totalBytes);
          }
        },
      });
      saveBlob(blob, downloadFileName(url, "madrasti.apk"));
      setReceived(blob.size);
      setTotal((current) => current ?? blob.size);
      setPhase("done");
    } catch {
      setPhase(controller.signal.aborted ? "cancelled" : "error");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const view = downloadProgressView(phase, received, total);

  const percent = view.percent;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="lg"
          disabled={phase === "downloading"}
          aria-busy={phase === "downloading" || undefined}
          onClick={() => void start()}
          className={
            tone === "navy"
              ? "relative min-h-[54px] w-full overflow-hidden bg-ink-navy bg-none text-base text-white hover:bg-ink-navy/90 sm:w-auto sm:min-w-64"
              : "relative min-h-[54px] w-full overflow-hidden text-base sm:w-auto sm:min-w-64"
          }
        >
          {/* Progress lives inside the button: ruled rows fill as
              real bytes land; no invented percent without a total. */}
          {phase === "downloading" ? (
            <span aria-hidden="true" className="absolute inset-0 overflow-hidden">
              {percent !== null ? (
                <span
                  className="absolute inset-y-0 start-0 bg-primary-foreground/30 transition-[width] duration-300 motion-reduce:transition-none"
                  style={{ width: `${percent}%` }}
                />
              ) : (
                <span className="download-row-waiting absolute inset-y-0 start-0 w-1/3 bg-primary-foreground/30 motion-reduce:animate-none" />
              )}
            </span>
          ) : null}
          <span className="relative">
            {phase === "downloading"
              ? percent !== null
                ? `${label} — ${t("downloadSheet.percent", { percent })}`
                : t("downloadSheet.preparing", { name })
              : label}
          </span>
        </Button>
        <a
          href={url}
          download
          className="inline-flex min-h-11 items-center px-2 text-base font-semibold text-primary underline decoration-brass decoration-2 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("downloadSheet.directLink")}
        </a>
      </div>
      {phase !== "idle" ? (
        <DownloadSheet
          view={view}
          name={name}
          directUrl={url}
          {...(phase === "downloading"
            ? { onCancel: () => abortRef.current?.abort() }
            : phase === "error" || phase === "cancelled"
              ? { onRetry: () => void start() }
              : {})}
        />
      ) : null}
    </div>
  );
}

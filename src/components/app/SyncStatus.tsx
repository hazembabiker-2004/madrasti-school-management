import { Check, CloudOff, RefreshCw, TriangleAlert, Wifi } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { ActionButton } from "@/components/app/ActionButton";
import { MosaicProgress } from "@/components/app/MosaicWelcome";
import { Button } from "@/components/ui/button";
import { syncProgress } from "@/lib/mosaic";
import {
  discardParkedEntries,
  discardQuarantinedQueue,
  exportQuarantinedQueue,
  getOfflineSnapshot,
  retryParkedEntries,
  subscribeOffline,
  type OfflineSnapshot,
} from "@/lib/offline";
import { flushOfflineQueue } from "@/lib/offline-sync";
import { fmtDate, usePrefs } from "@/lib/prefs";
import { syncQueueView, type SyncSlipState } from "@/lib/sync-queue-view";
import { cn } from "@/lib/utils";

function useOfflineSnapshot(): OfflineSnapshot {
  return useSyncExternalStore(subscribeOffline, getOfflineSnapshot, getOfflineSnapshot);
}

/**
 * Compact connection/sync indicator for the shell header: online,
 * offline, syncing, or waiting entries. Always visible so a teacher
 * in the field can tell at a glance whether marks reached the server.
 */
export function SyncPill() {
  const { t } = useTranslation();
  const snapshot = useOfflineSnapshot();
  const parked = snapshot.queue.failed + snapshot.queue.conflict;
  const label = !snapshot.online
    ? t("offline.offline")
    : snapshot.syncing
      ? t("offline.syncing")
      : parked > 0
        ? t("offline.conflict", { count: parked })
        : snapshot.queue.pending > 0
          ? t("offline.pending", { count: snapshot.queue.pending })
          : t("offline.online");
  const Icon = !snapshot.online ? CloudOff : parked > 0 ? TriangleAlert : Wifi;
  return (
    <span
      role="status"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold",
        !snapshot.online || parked > 0
          ? "bg-chip-amber text-chip-amber-foreground"
          : snapshot.queue.pending > 0 || snapshot.syncing
            ? "bg-chip-amber text-chip-amber-foreground"
            : "bg-chip-green text-chip-green-foreground",
      )}
    >
      <span
        aria-hidden
        className={
          !snapshot.online || parked > 0
            ? "size-2 shrink-0 rounded-full bg-brass"
            : "size-2 shrink-0 rounded-full bg-primary-bright"
        }
      />
      <Icon className="size-4" aria-hidden />
      <span className="max-w-24 truncate sm:max-w-40">{label}</span>
      {snapshot.queue.total > 0 ? (
        <span className="tabular-nums sm:hidden">{snapshot.queue.total}</span>
      ) : null}
    </span>
  );
}

const SLIP_INK: Record<SyncSlipState, string> = {
  sending: "border-primary text-primary",
  waiting: "border-brass/70 text-brass",
  failed: "border-destructive text-destructive",
  conflict: "border-destructive text-destructive",
};

/**
 * Attendance slips advancing toward the stamp: each drawn slip is a
 * real queued entry (at most five drawn, the rest stated as +N),
 * the sending slip leans in while a flush actually runs, and the
 * notebook stamp carries the honest done/total of this run. The
 * whole stack is one status for assistive tech, not five noises.
 */
function SyncSlips({ snapshot, peak }: { snapshot: OfflineSnapshot; peak: number }) {
  const { t } = useTranslation();
  const view = syncQueueView(snapshot, peak);
  if (view.total === 0 && !view.stamp) return null;
  const label = view.stamp
    ? t("offline.queueStamped", { done: view.stamp.done, total: view.stamp.total })
    : t("offline.queueLabel");
  return (
    <span className="inline-flex flex-wrap items-center gap-2" role="status" aria-label={label}>
      <span className="inline-flex items-center gap-1" aria-hidden>
        {view.slips.map((slip, index) => (
          <span
            key={`${slip.key}-${view.total}`}
            style={{ animationDelay: `${index * 70}ms` }}
            className={cn(
              "sync-slip ledger-margin grid h-7 w-5 place-items-center rounded-[3px] border bg-card text-[10px] font-bold tabular-nums",
              SLIP_INK[slip.state],
              slip.state === "sending" && "sync-slip-active",
            )}
          >
            {index + 1}
          </span>
        ))}
        {view.overflow > 0 ? (
          <span className="text-xs font-semibold text-muted-foreground tabular-nums">
            {t("offline.queueMore", { count: view.overflow })}
          </span>
        ) : null}
      </span>
      {view.stamp ? (
        <span
          key={view.stamp.done}
          className="stamp-in stamp-outline inline-flex items-center gap-1 px-1.5 py-0.5 text-xs font-bold text-primary tabular-nums"
          aria-hidden
        >
          <Check className="size-3.5" aria-hidden />
          {label}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Attention banner under the shell header, shown only when there is
 * something to know: offline with saved data on screen, entries
 * waiting to send, or parked entries that need an explicit retry or
 * discard (they are never deleted automatically).
 */
export function SyncBanner() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const snapshot = useOfflineSnapshot();
  const parked = snapshot.queue.failed + snapshot.queue.conflict;
  // Honest sync progress: the queue reports only what remains, so the
  // denominator is the peak pending count observed in this sync run.
  const peakRef = useRef(0);
  const [peak, setPeak] = useState(0);
  useEffect(() => {
    if (snapshot.syncing || snapshot.queue.pending > 0) {
      if (snapshot.queue.pending > peakRef.current) {
        peakRef.current = snapshot.queue.pending;
        setPeak(peakRef.current);
      }
    } else if (peakRef.current !== 0) {
      peakRef.current = 0;
      setPeak(0);
    }
  }, [snapshot.syncing, snapshot.queue.pending]);
  const [quarantineExported, setQuarantineExported] = useState(false);
  useEffect(() => {
    if (!quarantineExported) return;
    const timer = setTimeout(() => setQuarantineExported(false), 5000);
    return () => clearTimeout(timer);
  }, [quarantineExported]);

  const progress = snapshot.syncing ? syncProgress(peak, snapshot.queue.pending) : null;
  const showStale = snapshot.staleSince !== null;
  const showPending = snapshot.queue.pending > 0;
  const showCorrupt = snapshot.quarantined > 0;
  if (
    snapshot.online &&
    !snapshot.syncing &&
    !showStale &&
    !showPending &&
    parked === 0 &&
    !showCorrupt &&
    !snapshot.persistFailed
  )
    return null;

  const exportCorrupt = () => {
    const payload = exportQuarantinedQueue();
    if (!payload) return;
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "madrasti-offline-quarantine.json";
    link.click();
    URL.revokeObjectURL(url);
    // دفتر stamps the export only after the file was handed to the
    // browser; this local export is instant, so no progress is shown.
    setQuarantineExported(true);
  };

  return (
    <div
      role="status"
      className={cn(
        "border-b px-3 py-2 text-sm sm:px-6 print:hidden",
        parked > 0 || !snapshot.online || showCorrupt || snapshot.persistFailed
          ? "border-destructive/40 bg-destructive/5"
          : "border-brass/50 bg-brass/5",
      )}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
        {!snapshot.online ? (
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <CloudOff className="size-4" aria-hidden />
            {t("offline.offline")}
          </span>
        ) : null}
        {showStale && snapshot.staleSince !== null ? (
          <span>
            <span className="font-semibold">
              {t("offline.savedData", {
                time: fmtDate(new Date(snapshot.staleSince).toISOString(), lang, true),
              })}
            </span>{" "}
            <span className="text-muted-foreground">{t("offline.savedDataHint")}</span>
          </span>
        ) : null}
        {showPending ? (
          <span>
            <span className="font-semibold">
              {t("offline.pending", { count: snapshot.queue.pending })}
            </span>{" "}
            <span className="text-muted-foreground">{t("offline.pendingHint")}</span>
          </span>
        ) : null}
        <SyncSlips snapshot={snapshot} peak={peak} />
        {snapshot.syncing ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            <MosaicProgress
              label={
                progress
                  ? `${t("offline.syncing")} ${progress.done}/${progress.total}`
                  : t("offline.syncing")
              }
              {...(progress ? { percent: progress.percent } : {})}
            />
            <span className="font-semibold tabular-nums">
              {progress
                ? `${t("offline.syncing")} ${progress.done}/${progress.total}`
                : t("offline.syncing")}
            </span>
          </span>
        ) : null}
        {snapshot.queue.failed > 0 ? (
          <span className="font-semibold text-destructive">
            {t("offline.failed", { count: snapshot.queue.failed })}
          </span>
        ) : null}
        {snapshot.queue.conflict > 0 ? (
          <span className="font-semibold text-destructive">
            {t("offline.conflict", { count: snapshot.queue.conflict })}
          </span>
        ) : null}
        {parked > 0 ? (
          <>
            <span className="text-muted-foreground">{t("offline.parkedHint")}</span>
            <span className="ms-auto flex gap-2">
              <ActionButton
                size="sm"
                variant="outline"
                className="min-h-11"
                disabled={snapshot.syncing}
                phase={snapshot.syncing ? "working" : undefined}
                workingLabel={t("offline.syncing")}
                onAction={async () => {
                  retryParkedEntries();
                  await flushOfflineQueue();
                }}
              >
                <RefreshCw className="size-4" aria-hidden />
                {t("offline.retry")}
              </ActionButton>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-11"
                disabled={snapshot.syncing}
                onClick={() => {
                  if (!snapshot.syncing) discardParkedEntries();
                }}
              >
                {t("offline.discard")}
              </Button>
            </span>
          </>
        ) : null}
        {snapshot.persistFailed ? (
          <span className="font-semibold text-destructive">{t("offline.storageFailed")}</span>
        ) : null}
        {showCorrupt ? (
          <>
            <span className="font-semibold text-destructive">
              {t("offline.corrupt", { count: snapshot.quarantined })}
            </span>
            <span className="text-muted-foreground">{t("offline.corruptHint")}</span>
            <span className="ms-auto flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-11"
                onClick={exportCorrupt}
              >
                {t("offline.exportCorrupt")}
              </Button>
              {quarantineExported ? (
                <span
                  role="status"
                  className="stamp-in stamp-outline inline-flex -rotate-2 items-center gap-1 self-center px-2 py-0.5 text-xs font-bold text-primary motion-reduce:animate-none"
                >
                  <Check className="size-3.5" aria-hidden />
                  {t("downloadSheet.exportDone")}
                </span>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-11"
                onClick={() => discardQuarantinedQueue()}
              >
                {t("offline.deleteCorrupt")}
              </Button>
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}

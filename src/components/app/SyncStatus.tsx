import { CloudOff, RefreshCw, TriangleAlert, Wifi } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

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
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium",
        !snapshot.online || parked > 0
          ? "border-destructive/50 text-destructive"
          : snapshot.queue.pending > 0 || snapshot.syncing
            ? "border-brass/60 text-foreground"
            : "border-border text-muted-foreground",
      )}
    >
      <Icon className="size-4" aria-hidden />
      <span className="max-w-24 truncate sm:max-w-40">{label}</span>
      {snapshot.queue.total > 0 ? (
        <span className="tabular-nums sm:hidden">{snapshot.queue.total}</span>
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
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-11"
                disabled={snapshot.syncing}
                aria-busy={snapshot.syncing || undefined}
                onClick={() => {
                  if (snapshot.syncing) return;
                  retryParkedEntries();
                  void flushOfflineQueue();
                }}
              >
                <RefreshCw className="size-4" aria-hidden />
                {t("offline.retry")}
              </Button>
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

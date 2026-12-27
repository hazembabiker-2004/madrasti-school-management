import { syncProgress, type SyncProgress } from "@/lib/mosaic";
import type { OfflineSnapshot } from "@/lib/offline";

/**
 * Honest view model for the sync queue animation.
 *
 * The queue is drawn as attendance slips advancing toward the school
 * stamp: at most five slips are drawn, the rest are a truthful
 * "+N waiting their turn" — never five slips pretending to be the
 * whole queue. The stamp count (done/total) exists only against
 * the peak observed in this sync run (syncProgress); with no peak
 * there is no invented percentage, only the real remaining count.
 * Failed/conflict slips keep their own state and colour; a slip is
 * "sending" only while a flush is actually running.
 */

export type SyncSlipState = "sending" | "waiting" | "failed" | "conflict";

export type SyncQueueView = {
  slips: { key: string; state: SyncSlipState }[];
  /** Waiting slips not drawn, stated honestly beside the stack. */
  overflow: number;
  /** Stamp count for this run, or null when no peak was observed. */
  stamp: SyncProgress | null;
  total: number;
};

export const MAX_DRAWN_SLIPS = 5;

export function syncQueueView(
  snapshot: Pick<OfflineSnapshot, "queue" | "syncing">,
  peak: number,
): SyncQueueView {
  const { pending, failed, conflict, total } = snapshot.queue;
  const slips: SyncQueueView["slips"] = [];
  for (let i = 0; i < pending && slips.length < MAX_DRAWN_SLIPS; i += 1) {
    slips.push({
      key: `pending-${i}`,
      state: snapshot.syncing && i === 0 ? "sending" : "waiting",
    });
  }
  for (let i = 0; i < failed && slips.length < MAX_DRAWN_SLIPS; i += 1) {
    slips.push({ key: `failed-${i}`, state: "failed" });
  }
  for (let i = 0; i < conflict && slips.length < MAX_DRAWN_SLIPS; i += 1) {
    slips.push({ key: `conflict-${i}`, state: "conflict" });
  }
  return {
    slips,
    overflow: Math.max(0, total - slips.length),
    stamp: snapshot.syncing ? syncProgress(peak, pending) : null,
    total,
  };
}

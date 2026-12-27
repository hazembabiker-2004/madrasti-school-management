// Pure rules for the "live" app mirror: instant cached paint, the
// sync-queue cards دفتر stamps, live action buttons and the live
// skeleton. Kept free of React Native so every count and phase is
// unit-testable; components stay thin renderers.
//
// Honesty rules baked in here:
// - A queue count is always a real queue count. Cards are capped for
//   weak phones, but the text beside them carries the full number and
//   the overflow is named, never hidden.
// - "Sending" is at most one operation: the flush replays FIFO, one
//   at a time, so claiming more would be inventing parallelism.
// - "Done" is only what actually left the queue (peak minus pending
//   during a sync, or the last flush's sent count after it).
// - "Review" is failed + conflict + corrupt: work a person must look
//   at, kept visible until it resolves.

export type SyncPhase = "idle" | "waiting" | "sending" | "done" | "review";

export type SyncQueueView = {
  phase: SyncPhase;
  /** Pending operations not yet being sent. */
  waiting: number;
  /** 0 or 1: the operation the flush is sending right now. */
  sending: number;
  /** Operations confirmed sent in this sync / last flush. */
  done: number;
  /** Failed + conflict + corrupt operations needing a person. */
  review: number;
  /** Total the current sync is working through (peak), 0 when none. */
  total: number;
  /** Cards to draw (capped); the text still shows the real counts. */
  cards: number;
  /** Waiting operations beyond the drawn cards. */
  overflow: number;
  /** Whether cards may advance (never offline, never reduced motion). */
  animate: boolean;
};

/** Cards drawn at most, by build: lite phones get fewer moving parts. */
export const SYNC_CARD_CAP = { lite: 3, modern: 5 } as const;
/** How long the «تم» stamp stays after a flush that sent something. */
export const SYNC_DONE_STAMP_MS = 8_000;

function count(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function syncQueueView(args: {
  pending: number;
  failed: number;
  corrupt: number;
  syncing: boolean;
  connectivity: "online" | "offline" | "unknown";
  /** Largest pending count seen since this sync began. */
  peak: number;
  /** Sent by the most recent finished flush (this session/scope). */
  lastFlushSent: number;
  lastFlushAt: number | null;
  now: number;
  lite: boolean;
  reduceMotion: boolean;
}): SyncQueueView {
  const pending = count(args.pending);
  const review = count(args.failed) + count(args.corrupt);
  const peak = Math.max(count(args.peak), pending);
  const sending = args.syncing && pending > 0 ? 1 : 0;
  const waiting = pending - sending;
  const doneDuring = args.syncing ? peak - pending : 0;
  const doneStamp =
    !args.syncing &&
    pending === 0 &&
    review === 0 &&
    count(args.lastFlushSent) > 0 &&
    args.lastFlushAt !== null &&
    args.now - args.lastFlushAt < SYNC_DONE_STAMP_MS;
  const done = args.syncing ? doneDuring : doneStamp ? count(args.lastFlushSent) : 0;
  const phase: SyncPhase = args.syncing
    ? "sending"
    : review > 0
      ? "review"
      : pending > 0
        ? "waiting"
        : doneStamp
          ? "done"
          : "idle";
  const cap = args.lite ? SYNC_CARD_CAP.lite : SYNC_CARD_CAP.modern;
  const cards = Math.min(pending, cap);
  return {
    phase,
    waiting,
    sending,
    done,
    review,
    total: args.syncing ? peak : doneStamp ? done : pending,
    cards,
    overflow: pending - cards,
    // Cards advance only while a send is really in flight and the
    // connection is not known-dead; offline they rest, still visible.
    animate: args.syncing && pending > 0 && args.connectivity !== "offline" && !args.reduceMotion,
  };
}

// ---------------------------------------------------------------------
// Live action buttons: idle -> busy -> success | error -> idle.
// A resolved `false` is a handled failure (the screen already showed
// its notice); a throw is an unhandled one. Both land on "error" so
// the button never stamps success over a failure.

export type ActionPhase = "idle" | "busy" | "success" | "error";

/** How long success/error stays stamped before the button rests. */
export const ACTION_PHASE_HOLD_MS = 1_400;

export function actionPhaseAfter(result: unknown): "success" | "error" {
  return result === false ? "error" : "success";
}

/** Duplicate taps are refused while busy and while success is stamped. */
export function actionAcceptsTap(phase: ActionPhase): boolean {
  return phase === "idle" || phase === "error";
}

// ---------------------------------------------------------------------
// Live skeleton: register-sheet rows that breathe while data loads.
// Fewer rows on lite; still (no pulse) under reduced motion. The
// skeleton never claims a shape the data does not have — plain ruled
// lines under a margin rule, like an empty كشف page.

export const SKELETON_ROWS = { lite: 2, modern: 3 } as const;

export function skeletonRows(lite: boolean): number {
  return lite ? SKELETON_ROWS.lite : SKELETON_ROWS.modern;
}

/** Line widths (percent) per skeleton row, varied like handwriting. */
export function skeletonLineWidths(row: number): readonly [number, number] {
  const widths: readonly (readonly [number, number])[] = [
    [62, 38],
    [78, 46],
    [54, 66],
  ];
  return widths[Math.abs(Math.floor(row)) % widths.length] as readonly [number, number];
}

// ---------------------------------------------------------------------
// Instant paint composition: a screen built from several cached reads
// paints only when every piece it needs is in hand, composed exactly
// as the fresh result is. Half-known screens (sections without the
// timetable, rows without names) are never painted.

export function instantParts<Parts extends Record<string, unknown>, T>(
  emit: (value: T) => void,
  compose: (parts: Partial<Parts>) => T | null,
): <K extends keyof Parts>(key: K) => (value: Parts[K]) => void {
  const parts: Partial<Parts> = {};
  return (key) => (value) => {
    parts[key] = value;
    const composed = compose(parts);
    if (composed !== null) emit(composed);
  };
}

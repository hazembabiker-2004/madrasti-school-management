/**
 * Undo instead of confirm (audit item 10): pure, testable logic.
 *
 * Reversible actions (archive, soft-delete, mark read…) should happen
 * immediately and offer «تراجع» for a short window, instead of
 * interrupting with a confirmation dialog. Grave/irreversible actions
 * keep their existing `ConfirmAction`; this module is only for the
 * reversible kind.
 *
 * Model: one pending action at a time (the toast pattern). Offering a
 * new action commits the previous one. The window is enforced by both
 * a timer and the clock, so a background tab whose timers were
 * throttled still cannot undo after the deadline — the attempt commits
 * the action and reports false.
 *
 * `commit` is for deferred effects (e.g. the server delete is sent
 * only when the window closes); omit it when the effect already
 * happened and `undo` alone reverses it. Exactly one of `undo` /
 * `commit` runs per offered action, exactly once — except when `undo`
 * itself throws: then neither is retried and `onError` reports it,
 * because the state is unknown and the caller must reconcile.
 *
 * Integration (a later, separate change): keep one manager per shell,
 * render `getSnapshot()`/`subscribe` in a toast with a visible button
 * labelled `actionLabel` (default «تراجع», never icon-only), a
 * progress bar from `progress`, and `role="status"` so screen readers
 * announce «تمت الأرشفة — تراجع». Keyboard: the button must be
 * reachable and focusable while the window is open.
 */

export const UNDO_DEFAULT_WINDOW_MS = 8_000;
export const UNDO_MIN_WINDOW_MS = 3_000;
export const UNDO_MAX_WINDOW_MS = 30_000;
export const UNDO_DEFAULT_ACTION_LABEL = "تراجع";

export type UndoOffer = {
  /** What happened, in the user's words: «تمت أرشفة الطالب». */
  label: string;
  /** Button text. Default «تراجع»; always rendered as visible text. */
  actionLabel?: string;
  /** Reverse the action. May be async. */
  undo: () => void | Promise<void>;
  /** Finalise a deferred effect when the window closes un-undone. */
  commit?: () => void | Promise<void>;
  /** Window override for this action, clamped to [3s, 30s]. */
  windowMs?: number;
};

export type UndoSnapshot =
  | { status: "idle" }
  | {
      status: "pending";
      id: number;
      label: string;
      actionLabel: string;
      createdAt: number;
      expiresAt: number;
      remainingMs: number;
      /** 1 at offer time, draining to 0 at expiry (progress bar). */
      progress: number;
    };

export type UndoManager = {
  /** Offer an action for undo; commits any action already pending. */
  offer(offer: UndoOffer): number;
  /** Undo the pending action if still inside its window. */
  undo(): Promise<boolean>;
  /** Close the window now, committing the pending action. */
  dismiss(): Promise<boolean>;
  getSnapshot(): UndoSnapshot;
  subscribe(listener: (snapshot: UndoSnapshot) => void): () => void;
  /**
   * Stop timers/listeners. Commits a pending action by default so a
   * deferred effect is never silently dropped on unmount.
   */
  dispose(options?: { commit?: boolean }): Promise<void>;
};

export type UndoManagerOptions = {
  windowMs?: number;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  onExpire?: (label: string) => void;
  onError?: (error: unknown, phase: "undo" | "commit") => void;
};

function clampWindow(ms: number | undefined, fallback: number): number {
  const value = ms === undefined || !Number.isFinite(ms) ? fallback : ms;
  return Math.min(UNDO_MAX_WINDOW_MS, Math.max(UNDO_MIN_WINDOW_MS, Math.floor(value)));
}

export function createUndoManager(options: UndoManagerOptions = {}): UndoManager {
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  const defaultWindow = clampWindow(options.windowMs, UNDO_DEFAULT_WINDOW_MS);

  type Pending = {
    id: number;
    label: string;
    actionLabel: string;
    createdAt: number;
    expiresAt: number;
    windowMs: number;
    undo: UndoOffer["undo"];
    commit: UndoOffer["commit"];
    timer: ReturnType<typeof setTimeout> | null;
  };

  let pending: Pending | null = null;
  let nextId = 1;
  let disposed = false;
  const listeners = new Set<(snapshot: UndoSnapshot) => void>();

  const snapshot = (): UndoSnapshot => {
    if (pending === null) return { status: "idle" };
    const remainingMs = Math.max(0, pending.expiresAt - now());
    return {
      status: "pending",
      id: pending.id,
      label: pending.label,
      actionLabel: pending.actionLabel,
      createdAt: pending.createdAt,
      expiresAt: pending.expiresAt,
      remainingMs,
      progress: pending.windowMs === 0 ? 0 : remainingMs / pending.windowMs,
    };
  };

  const emit = () => {
    const current = snapshot();
    for (const listener of listeners) listener(current);
  };

  /** Detach the pending action (timer cleared) and return it, once. */
  const take = (): Pending | null => {
    const taken = pending;
    pending = null;
    if (taken?.timer !== null && taken?.timer !== undefined) clearTimer(taken.timer);
    return taken;
  };

  const runCommit = async (action: Pending, expired: boolean): Promise<void> => {
    if (expired) options.onExpire?.(action.label);
    if (!action.commit) return;
    try {
      await action.commit();
    } catch (error) {
      options.onError?.(error, "commit");
    }
  };

  const expire = (id: number) => {
    if (pending === null || pending.id !== id) return;
    const action = take();
    emit();
    if (action) void runCommit(action, true);
  };

  return {
    offer(offer) {
      const previous = take();
      if (previous) void runCommit(previous, false);
      const createdAt = now();
      const windowMs = clampWindow(offer.windowMs, defaultWindow);
      const id = nextId;
      nextId += 1;
      pending = {
        id,
        label: offer.label,
        actionLabel: offer.actionLabel ?? UNDO_DEFAULT_ACTION_LABEL,
        createdAt,
        expiresAt: createdAt + windowMs,
        windowMs,
        undo: offer.undo,
        commit: offer.commit,
        timer: disposed ? null : setTimer(() => expire(id), windowMs),
      };
      emit();
      return id;
    },

    async undo() {
      if (pending === null) return false;
      if (now() >= pending.expiresAt) {
        // Timer was throttled (background tab): the window is still
        // closed. Commit and refuse, exactly as if it had fired.
        const action = take();
        emit();
        if (action) await runCommit(action, true);
        return false;
      }
      const action = take();
      emit();
      if (action === null) return false;
      try {
        await action.undo();
        return true;
      } catch (error) {
        options.onError?.(error, "undo");
        return false;
      }
    },

    async dismiss() {
      const action = take();
      if (action === null) return false;
      emit();
      await runCommit(action, false);
      return true;
    },

    getSnapshot: snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async dispose(disposeOptions = {}) {
      disposed = true;
      const action = take();
      listeners.clear();
      if (action && disposeOptions.commit !== false) await runCommit(action, false);
    },
  };
}

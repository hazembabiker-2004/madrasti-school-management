import { createUndoManager, type UndoManager, type UndoOffer } from "@/lib/ux/undo";

/**
 * Shell undo store: one manager for the whole shell, module-level so
 * any screen inside the shell can offer a reversible action without
 * prop drilling. Offering a new action commits the previous one (the
 * manager's contract). A failed undo is broadcast to the toast, which
 * announces it with the next step instead of swallowing it.
 */

export type UndoFailure = { label: string; at: number };

let manager: UndoManager | null = null;
export const undoFailureListeners = new Set<(failure: UndoFailure) => void>();

export function undoManager(): UndoManager {
  manager ??= createUndoManager({
    onError: () => {
      const failure = { label: "", at: Date.now() };
      for (const listener of undoFailureListeners) listener(failure);
    },
  });
  return manager;
}

/** Offer a reversible action for undo in the shell toast. */
export function offerUndo(offer: UndoOffer): void {
  undoManager().offer(offer);
}

/**
 * Run a reversible action now and offer its undo: the archive/delete
 * call itself, then — only after it succeeds — the toast whose button
 * runs the exact reverse call. `onDone` refreshes the caller's list
 * after either direction lands.
 */
export async function runWithUndo(args: {
  label: string;
  actionLabel: string;
  run: () => Promise<void>;
  reverse: () => Promise<void>;
  onDone?: () => void | Promise<void>;
}): Promise<void> {
  await args.run();
  await args.onDone?.();
  offerUndo({
    label: args.label,
    actionLabel: args.actionLabel,
    undo: async () => {
      await args.reverse();
      await args.onDone?.();
    },
  });
}

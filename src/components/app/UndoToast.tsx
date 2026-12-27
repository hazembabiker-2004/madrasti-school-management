import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { undoFailureListeners, undoManager, type UndoFailure } from "@/components/app/undo-store";
import { Button } from "@/components/ui/button";

/**
 * Shell-level undo toast (UX wave 2026-12-27): reversible actions
 * (archive, soft-delete) happen immediately and offer a named text
 * «تراجع» button for eight seconds, announced with role="status",
 * instead of interrupting with a confirmation dialog. Grave or
 * irreversible actions keep their ConfirmAction; callers must only
 * offer this when the reverse call really exists server-side.
 */

export function UndoToast() {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState(() => undoManager().getSnapshot());
  const [failure, setFailure] = useState<UndoFailure | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => undoManager().subscribe(setSnapshot), []);
  useEffect(() => {
    const listener = (next: UndoFailure) => setFailure(next);
    undoFailureListeners.add(listener);
    return () => {
      undoFailureListeners.delete(listener);
    };
  }, []);
  // Tick while pending so the draining bar and the remaining window
  // stay honest; the manager's clock still decides expiry.
  useEffect(() => {
    if (snapshot.status !== "pending") return;
    const timer = window.setInterval(() => setSnapshot(undoManager().getSnapshot()), 250);
    return () => window.clearInterval(timer);
  }, [snapshot.status]);

  if (snapshot.status !== "pending" && !failure) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4 md:bottom-6 print:hidden">
      <div
        role="status"
        aria-live="polite"
        className="notebook-surface pointer-events-auto w-full max-w-md px-4 py-3 shadow-lg"
      >
        {snapshot.status === "pending" ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-sm font-semibold leading-6">{snapshot.label}</p>
              <Button
                type="button"
                size="sm"
                className="min-h-11"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setFailure(null);
                  void undoManager()
                    .undo()
                    .finally(() => setBusy(false));
                }}
              >
                {snapshot.actionLabel}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-11"
                disabled={busy}
                aria-label={t("ux.undo.dismiss")}
                onClick={() => void undoManager().dismiss()}
              >
                {t("common.close")}
              </Button>
            </div>
            <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-[width] duration-200 motion-reduce:transition-none"
                style={{ width: `${Math.round(snapshot.progress * 100)}%` }}
              />
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p
              role="alert"
              className="min-w-0 flex-1 text-sm font-semibold leading-6 text-destructive"
            >
              {t("ux.undo.failed")}
            </p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="min-h-11"
              onClick={() => setFailure(null)}
            >
              {t("common.close")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

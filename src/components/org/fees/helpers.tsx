import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmAction } from "@/components/org/shared";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/finance";
import { fmtPercent } from "@/lib/prefs";

export type Ctx = {
  orgId: string;
  /** Signed-in user, for on-device draft isolation. */
  userId: string;
  orgName: string;
  yearName: string;
  issuedBy?: string | undefined;
  currency: string;
  locale: string;
  today: string;
  studentName: Map<string, string>;
  branchName: Map<string, string>;
  canManage: boolean;
  canInvoice: boolean;
  canCollect: boolean;
  canCorrect: boolean;
  invalidate: () => void;
};

export function money(ctx: Ctx, amount: number): string {
  return formatMoney(amount, ctx.currency, ctx.locale);
}

export function percent(ctx: Ctx, value: number): string {
  return fmtPercent(value, ctx.locale === "ar" ? "ar" : "en", 1);
}

export function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "paid" || status === "completed" || status === "active") return "default";
  if (status === "overdue" || status === "cancelled" || status === "voided") return "destructive";
  if (status === "partially_paid" || status === "partial" || status === "issued")
    return "secondary";
  return "outline";
}

/**
 * Dirty guard for finance dialogs (phase-09/10 pattern): closing with
 * unsaved edits asks first, beforeunload warns, and a pending save
 * blocks closing entirely.
 */
export function useDirtyGuard(
  dirty: boolean,
  pending: boolean,
  onClose: () => void,
  onDiscard?: () => void,
) {
  const { t } = useTranslation();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const requestClose = () => {
    if (pending) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };
  const discardConfirm = (
    <ConfirmAction
      open={confirmDiscard}
      onOpenChange={setConfirmDiscard}
      title={t("finance.discardTitle")}
      body={t("finance.discardConfirm")}
      confirmLabel={t("finance.discardTitle")}
      onConfirm={() => {
        setConfirmDiscard(false);
        onDiscard?.();
        onClose();
      }}
    />
  );
  const unsavedBadge = dirty ? (
    <Badge variant="outline">{t("finance.unsavedChanges")}</Badge>
  ) : null;
  return { requestClose, discardConfirm, unsavedBadge };
}

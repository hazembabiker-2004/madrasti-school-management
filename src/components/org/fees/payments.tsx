import { useMutation } from "@tanstack/react-query";
import { Ban, Printer, Receipt } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState } from "@/components/app/states";
import { SelectField, TableCard, TextField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorKey } from "@/lib/errors";
import {
  isFinanceDraftDirty,
  PAYMENT_METHODS,
  validatePayment,
  type StudentInvoice,
  type StudentPayment,
} from "@/lib/finance";
import { paymentReceiptNumber, recordPayment, voidPayment } from "@/lib/finance-api";
import { fmtDate } from "@/lib/prefs";
import { type Ctx, money, statusVariant, useDirtyGuard } from "@/components/org/fees/helpers";
import { FinancePrintIsolation } from "@/components/org/fees/print-isolation";

export function CollectDialog({
  ctx,
  invoice,
  onClose,
}: {
  ctx: Ctx;
  invoice: StudentInvoice;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(String(invoice.balance));
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [receivedOn, setReceivedOn] = useState(ctx.today);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);
  // Stable for this dialog: retrying after a network failure returns
  // the first receipt instead of collecting twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const errors = validatePayment({
    amount,
    balance: invoice.balance,
    method,
    receivedOn,
    today: ctx.today,
    reference,
    issuedOn: invoice.issued_on,
  });
  const dirty =
    receipt === null &&
    isFinanceDraftDirty(
      { amount, method, reference, receivedOn },
      { amount: String(invoice.balance), method: "cash", reference: "", receivedOn: ctx.today },
    );
  const save = useMutation({
    mutationFn: () =>
      recordPayment(invoice.id, { amount, method, reference, receivedOn, idempotencyKey }),
    onSuccess: async (paymentId) => {
      ctx.invalidate();
      // Show the issued receipt instead of closing silently; a
      // retried submit returns the same payment and receipt.
      setReceipt((await paymentReceiptNumber(paymentId)) ?? "");
    },
    onError: (e) => setError(t(errorKey(e))),
  });
  const guard = useDirtyGuard(dirty, save.isPending, onClose);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("finance.collect")} · {invoice.invoice_number}
            </DialogTitle>
            <DialogDescription>
              {ctx.studentName.get(invoice.student_id) ?? ""} · {t("finance.columns.balance")}:{" "}
              {money(ctx, invoice.balance)}
            </DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending || receipt !== null} className="space-y-4">
            {receipt !== null ? (
              <Alert>
                <AlertDescription>
                  {receipt ? t("finance.receiptIssued", { receipt }) : t("finance.paymentSaved")}
                </AlertDescription>
              </Alert>
            ) : null}
            <TextField
              id="pay-amount"
              label={t("finance.columns.amount")}
              type="number"
              value={amount}
              onChange={setAmount}
              error={
                errors["amount"]
                  ? t(
                      `finance.validation.${errors["amount"] === "exceeds" ? "exceeds" : "invalid"}`,
                    )
                  : undefined
              }
            />
            <SelectField
              id="pay-method"
              label={t("finance.columns.method")}
              value={method}
              onChange={setMethod}
              options={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`finance.method.${m}`) }))}
            />
            <TextField
              id="pay-ref"
              label={t("finance.reference")}
              value={reference}
              onChange={setReference}
              error={
                errors["reference"] ? t(`finance.validation.${errors["reference"]}`) : undefined
              }
            />
            <TextField
              id="pay-date"
              label={t("finance.receivedOn")}
              type="date"
              value={receivedOn}
              onChange={setReceivedOn}
              error={
                errors["receivedOn"]
                  ? t(
                      errors["receivedOn"] === "beforeIssue"
                        ? "finance.validation.beforeIssue"
                        : "finance.validation.futureDate",
                    )
                  : undefined
              }
            />
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </fieldset>
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            {receipt === null ? (
              <Button
                disabled={save.isPending || Object.keys(errors).length > 0}
                onClick={() => save.mutate()}
              >
                <Receipt className="me-2 size-4" />
                {t("finance.savePayment")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

export function ReasonDialog({
  title,
  body,
  onClose,
  onConfirm,
}: {
  title: string;
  body: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const guard = useDirtyGuard(reason.trim().length > 0, pending, onClose);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{body}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={pending}>
            <TextField
              id="reason"
              label={t("finance.columns.reason")}
              value={reason}
              onChange={setReason}
              error={reason.trim() ? undefined : t("finance.validation.reasonRequired")}
            />
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </fieldset>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            <Button
              variant="destructive"
              disabled={pending || !reason.trim()}
              onClick={() => {
                setPending(true);
                onConfirm(reason)
                  .then(onClose)
                  .catch((e: unknown) => setError(t(errorKey(e))))
                  .finally(() => setPending(false));
              }}
            >
              <Ban className="me-2 size-4" />
              {t("finance.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

export function PaymentsTab({
  ctx,
  payments,
  invoices,
}: {
  ctx: Ctx;
  payments: StudentPayment[];
  invoices: StudentInvoice[];
}) {
  const { t } = useTranslation();
  const [voiding, setVoiding] = useState<StudentPayment | null>(null);
  const [receipt, setReceipt] = useState<StudentPayment | null>(null);
  const invoiceNumber = new Map(invoices.map((i) => [i.id, i.invoice_number]));
  if (payments.length === 0) return <EmptyState title={t("finance.noPayments")} />;
  return (
    <div className="space-y-4">
      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("finance.columns.receipt")}</TableHead>
              <TableHead>{t("finance.columns.student")}</TableHead>
              <TableHead>{t("finance.columns.number")}</TableHead>
              <TableHead>{t("finance.columns.amount")}</TableHead>
              <TableHead>{t("finance.columns.method")}</TableHead>
              <TableHead>{t("finance.columns.date")}</TableHead>
              <TableHead>{t("finance.columns.status")}</TableHead>
              <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {payments.map((payment) => (
              <TableRow key={payment.id}>
                <TableCell className="font-medium">{payment.receipt_number}</TableCell>
                <TableCell>{ctx.studentName.get(payment.student_id) ?? ""}</TableCell>
                <TableCell>{invoiceNumber.get(payment.invoice_id) ?? ""}</TableCell>
                <TableCell className="tabular-nums">{money(ctx, payment.amount)}</TableCell>
                <TableCell>{t(`finance.method.${payment.method}`)}</TableCell>
                <TableCell>{payment.received_on}</TableCell>
                <TableCell>
                  <Badge variant={statusVariant(payment.status)}>
                    {t(`finance.paymentStatus.${payment.status}`)}
                  </Badge>
                </TableCell>
                <TableCell className="print:hidden">
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" onClick={() => setReceipt(payment)}>
                      {t("finance.receiptTitle")}
                    </Button>
                    {ctx.canCorrect && payment.status === "completed" ? (
                      <Button size="sm" variant="destructive" onClick={() => setVoiding(payment)}>
                        {t("finance.void")}
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
      {voiding ? (
        <ReasonDialog
          title={t("finance.void")}
          body={t("finance.voidConfirm")}
          onClose={() => setVoiding(null)}
          onConfirm={async (reason) => {
            await voidPayment(voiding.id, reason);
            ctx.invalidate();
          }}
        />
      ) : null}
      {receipt ? (
        <Dialog open onOpenChange={(open) => !open && setReceipt(null)}>
          <DialogContent className="finance-print-area sm:max-w-md">
            <FinancePrintIsolation />
            <DialogHeader className="print:hidden">
              <DialogTitle>
                {t("finance.receiptTitle")} · {receipt.receipt_number}
              </DialogTitle>
              <DialogDescription>{ctx.studentName.get(receipt.student_id) ?? ""}</DialogDescription>
            </DialogHeader>
            <PrintHeader
              title={`${t("finance.receiptTitle")} · ${receipt.receipt_number}`}
              organization={ctx.orgName}
              branch={ctx.branchName.get(receipt.branch_id) ?? ""}
              scope={`${ctx.studentName.get(receipt.student_id) ?? ""} · ${ctx.yearName}`}
              issuedBy={ctx.issuedBy}
            />
            <div className="receipt-slip space-y-2 p-4 text-sm">
              {receipt.status === "voided" ? (
                <p className="pb-1 text-center">
                  <span className="stamp-outline inline-block -rotate-6 px-4 py-1 text-base font-bold text-destructive">
                    {t("finance.paymentStatus.voided")}
                  </span>
                </p>
              ) : null}
              <p className="flex justify-between">
                <span>{t("finance.columns.student")}</span>
                <span>{ctx.studentName.get(receipt.student_id) ?? ""}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.status")}</span>
                <Badge variant={statusVariant(receipt.status)}>
                  {t(`finance.paymentStatus.${receipt.status}`)}
                </Badge>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.amount")}</span>
                <strong className="tabular-nums">{money(ctx, receipt.amount)}</strong>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.method")}</span>
                <span>{t(`finance.method.${receipt.method}`)}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.date")}</span>
                <span>{fmtDate(receipt.received_on, ctx.locale === "ar" ? "ar" : "en")}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.number")}</span>
                <span>{invoiceNumber.get(receipt.invoice_id) ?? ""}</span>
              </p>
              {receipt.reference ? (
                <p className="flex justify-between">
                  <span>{t("finance.reference")}</span>
                  <span>{receipt.reference}</span>
                </p>
              ) : null}
              {receipt.status === "voided" && receipt.void_reason ? (
                <p className="flex justify-between gap-4">
                  <span>{t("finance.columns.reason")}</span>
                  <span className="text-end font-medium text-destructive">
                    {receipt.void_reason}
                  </span>
                </p>
              ) : null}
              <p className="sign-line mt-8 text-xs text-muted-foreground">
                {t("common.receivedBy")} · {t("common.signature")}
              </p>
            </div>
            <PrintFooter issuedBy={ctx.issuedBy} />
            <DialogFooter className="print:hidden">
              <Button variant="outline" onClick={() => setReceipt(null)}>
                {t("finance.close")}
              </Button>
              <Button onClick={() => window.print()}>
                <Printer className="me-2 size-4" />
                {t("finance.print")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { TableCard } from "@/components/school/shared";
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
import {
  statementBalance,
  studentBalances,
  type InvoiceInstallment,
  type StudentInvoice,
  type StudentPayment,
} from "@/lib/finance";
import { invoiceLinesOptions } from "@/lib/finance-api";
import { fmtDate } from "@/lib/prefs";
import { type Ctx, money, statusVariant } from "@/components/org/fees/helpers";
import { FinancePrintIsolation } from "@/components/org/fees/print-isolation";

export function ArrearsTab({
  ctx,
  invoices,
  installments,
  payments,
}: {
  ctx: Ctx;
  invoices: StudentInvoice[];
  installments: InvoiceInstallment[];
  payments: StudentPayment[];
}) {
  const { t } = useTranslation();
  const [statementStudent, setStatementStudent] = useState<string | null>(null);
  const rows = studentBalances(invoices, installments, ctx.today).filter((r) => r.balance > 0);
  if (rows.length === 0) return <EmptyState title={t("finance.noArrears")} />;
  return (
    <div className="space-y-4">
      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("finance.columns.student")}</TableHead>
              <TableHead>{t("finance.columns.invoiced")}</TableHead>
              <TableHead>{t("finance.columns.paid")}</TableHead>
              <TableHead>{t("finance.columns.balance")}</TableHead>
              <TableHead>{t("finance.columns.overdue")}</TableHead>
              <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.studentId}>
                <TableCell className="font-medium">
                  {ctx.studentName.get(row.studentId) ?? ""}
                </TableCell>
                <TableCell className="tabular-nums">{money(ctx, row.invoiced)}</TableCell>
                <TableCell className="tabular-nums">{money(ctx, row.paid)}</TableCell>
                <TableCell className="font-semibold tabular-nums">
                  {money(ctx, row.balance)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {row.overdue > 0 ? (
                    <Badge variant="destructive">{money(ctx, row.overdue)}</Badge>
                  ) : (
                    money(ctx, 0)
                  )}
                </TableCell>
                <TableCell className="print:hidden">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setStatementStudent(row.studentId)}
                  >
                    {t("finance.statement")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
      {statementStudent ? (
        <StatementDialog
          ctx={ctx}
          studentId={statementStudent}
          invoices={invoices.filter((i) => i.student_id === statementStudent)}
          installments={installments}
          payments={payments.filter((p) => p.student_id === statementStudent)}
          onClose={() => setStatementStudent(null)}
        />
      ) : null}
    </div>
  );
}

export function StatementDialog({
  ctx,
  studentId,
  invoices,
  installments,
  payments,
  onClose,
}: {
  ctx: Ctx;
  studentId: string;
  invoices: StudentInvoice[];
  installments: InvoiceInstallment[];
  payments: StudentPayment[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(
    invoices.find((i) => i.status !== "draft" && i.status !== "cancelled")?.id ??
      invoices[0]?.id ??
      "",
  );
  const lines = useQuery(invoiceLinesOptions(ctx.orgId, selected));
  // Same figure as the arrears board: studentBalances via
  // statementBalance (drafts/cancelled excluded, cent-rounded).
  const totalBalance = statementBalance(invoices, installments, ctx.today, studentId);
  const studentName = ctx.studentName.get(studentId) ?? "";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="finance-print-area max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <FinancePrintIsolation />
        <DialogHeader className="print:hidden">
          <DialogTitle>
            {t("finance.statementTitle")} · {studentName}
          </DialogTitle>
          <DialogDescription>
            {t("finance.columns.balance")}: {money(ctx, totalBalance)}
          </DialogDescription>
        </DialogHeader>
        <PrintHeader
          title={t("finance.statementTitle")}
          organization={ctx.orgName}
          branch={
            [...new Set(invoices.map((i) => ctx.branchName.get(i.branch_id) ?? ""))]
              .filter(Boolean)
              .join(" · ") || t("finance.allBranches")
          }
          scope={`${studentName} · ${ctx.yearName}`}
          issuedBy={ctx.issuedBy}
        />
        <div className="space-y-5">
          <p className="flex items-center justify-between rounded-lg border p-3 text-sm">
            <span>
              {t("finance.columns.student")}: <strong>{studentName}</strong>
            </span>
            <span>
              {t("finance.columns.balance")}:{" "}
              <strong className="tabular-nums">{money(ctx, totalBalance)}</strong>
            </span>
          </p>
          <div>
            <h3 className="mb-2 font-semibold">{t("finance.statementInvoices")}</h3>
            {invoices.length === 0 ? (
              <EmptyState title={t("finance.noInvoices")} />
            ) : (
              <div className="space-y-2">
                {invoices.map((invoice) => (
                  <button
                    key={invoice.id}
                    type="button"
                    onClick={() => setSelected(invoice.id)}
                    aria-pressed={selected === invoice.id}
                    className={`flex w-full items-center justify-between rounded-lg border p-3 text-start text-sm print:hidden ${selected === invoice.id ? "border-primary bg-primary/5" : ""}`}
                  >
                    <span className="flex items-center gap-2">
                      {invoice.invoice_number}
                      <Badge variant={statusVariant(invoice.status)}>
                        {t(`finance.invoiceStatus.${invoice.status}`)}
                      </Badge>
                    </span>
                    <span className="tabular-nums">
                      {money(ctx, invoice.paid_total)} / {money(ctx, invoice.total)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {selected ? (
              <p className="mt-3 hidden text-sm font-semibold print:block">
                {t("finance.lines")} ·{" "}
                {invoices.find((i) => i.id === selected)?.invoice_number ?? ""}
              </p>
            ) : null}
            {selected && lines.isPending ? (
              <LoadingState variant="list" rows={3} className="mt-3" />
            ) : selected && lines.isError ? (
              <ErrorState
                title={t("finance.lines")}
                className="mt-3"
                onRetry={() => void lines.refetch()}
              />
            ) : lines.data && lines.data.length > 0 ? (
              <div className="mt-3 space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
                {lines.data.map((line) => (
                  <p key={line.id} className="flex justify-between">
                    <span>
                      {line.description} × {line.quantity}
                    </span>
                    <span className="tabular-nums">{money(ctx, line.amount)}</span>
                  </p>
                ))}
              </div>
            ) : selected ? (
              <EmptyState title={t("finance.noData")} className="mt-3" />
            ) : null}
          </div>
          <div>
            <h3 className="mb-2 font-semibold">{t("finance.statementPayments")}</h3>
            <div className="space-y-2">
              {payments.map((payment) => {
                const voided = payment.status === "voided";
                return (
                  <div
                    key={payment.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                  >
                    <span className="space-y-1">
                      <span className="flex flex-wrap items-center gap-2">
                        {payment.receipt_number} ·{" "}
                        {fmtDate(payment.received_on, ctx.locale === "ar" ? "ar" : "en")} ·{" "}
                        {t(`finance.method.${payment.method}`)}
                        <Badge variant={statusVariant(payment.status)}>
                          {t(`finance.paymentStatus.${payment.status}`)}
                        </Badge>
                      </span>
                      {voided && payment.void_reason ? (
                        <span className="block text-xs font-medium text-destructive">
                          {t("finance.columns.reason")}: {payment.void_reason}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${voided ? "text-muted-foreground line-through" : ""}`}
                    >
                      {money(ctx, payment.amount)}
                    </span>
                  </div>
                );
              })}
              {payments.length === 0 ? <EmptyState title={t("finance.noPayments")} /> : null}
            </div>
          </div>
        </div>
        <PrintFooter issuedBy={ctx.issuedBy} />
        <DialogFooter className="print:hidden">
          <Button variant="outline" onClick={onClose}>
            {t("finance.close")}
          </Button>
          <Button
            // Product decision (g31-01, documented in teamA report):
            // an official zero-balance statement IS printable -- a
            // guardian may need proof of no dues. The sheet is
            // explicit, not blank: letterhead, student, zero balance,
            // and the printed "no invoices" / "no payments" states.
            // Only unresolved invoice lines still block printing.
            disabled={Boolean(selected) && (lines.isPending || lines.isError)}
            onClick={() => window.print()}
          >
            <Printer className="me-2 size-4" />
            {t("finance.print")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

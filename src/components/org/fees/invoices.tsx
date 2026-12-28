import { useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/app/states";
import { DraftRestoreBanner, DraftSavedNote } from "@/components/app/DraftBanner";
import { useFormDraft } from "@/components/app/use-form-draft";
import {
  FilterSelect,
  SearchBox,
  SelectField,
  TableCard,
  TextField,
} from "@/components/school/shared";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
  discountTotal,
  invoiceDisplayStatus,
  isFinanceDraftDirty,
  linesSubtotal,
  splitInstallments,
  validateInvoiceDraft,
  type FeeItem,
  type InvoiceInstallment,
  type InvoiceLineDraft,
  type StudentDiscount,
  type StudentInvoice,
  type StudentPayment,
} from "@/lib/finance";
import { cancelInvoice, createInvoice, issueInvoice } from "@/lib/finance-api";
import { StatementDialog } from "@/components/org/fees/arrears";
import { type Ctx, money, statusVariant, useDirtyGuard } from "@/components/org/fees/helpers";
import { CollectDialog, ReasonDialog } from "@/components/org/fees/payments";
import { searchArabic } from "@/lib/ux/arabic-search";

export function InvoicesTab({
  ctx,
  yearId,
  invoices,
  installments,
  payments,
  feeItems,
  discounts,
  students,
  terms,
}: {
  ctx: Ctx;
  yearId: string;
  invoices: StudentInvoice[];
  installments: InvoiceInstallment[];
  payments: StudentPayment[];
  feeItems: FeeItem[];
  discounts: StudentDiscount[];
  students: { id: string; branch_id: string }[];
  terms: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [creating, setCreating] = useState(false);
  const [collecting, setCollecting] = useState<StudentInvoice | null>(null);
  const [cancelling, setCancelling] = useState<StudentInvoice | null>(null);
  const [statementStudent, setStatementStudent] = useState<string | null>(null);
  const [error, setError] = useState("");

  const statusRows = invoices
    .map((invoice) => ({
      invoice,
      display: invoiceDisplayStatus(
        invoice,
        installments.filter((i) => i.invoice_id === invoice.id),
        ctx.today,
      ),
    }))
    .filter(({ display }) => status === "all" || display === status);
  // Forgiving Arabic search over the loaded list (احمد finds أحمد),
  // ranked with the student name above the invoice number.
  const rows = searchArabic(
    statusRows,
    search,
    ({ invoice }) => [
      { text: ctx.studentName.get(invoice.student_id) ?? "", weight: 2 },
      invoice.invoice_number,
    ],
    { emptyQuery: "all" },
  ).map((result) => result.item);

  const issue = useMutation({
    mutationFn: (id: string) => issueInvoice(id),
    onSuccess: ctx.invalidate,
    onError: (e) => setError(t(errorKey(e))),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <SearchBox value={search} onChange={setSearch} label={t("finance.search")} />
        <FilterSelect
          value={status}
          onChange={setStatus}
          label={t("finance.statusFilter")}
          options={[
            { value: "all", label: t("finance.allStatuses") },
            ...["draft", "issued", "partially_paid", "paid", "overdue", "cancelled"].map((s) => ({
              value: s,
              label: t(`finance.invoiceStatus.${s}`),
            })),
          ]}
        />
        {ctx.canInvoice ? (
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Plus className="me-2 size-4" />
            {t("finance.newInvoice")}
          </Button>
        ) : null}
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title={t("finance.noInvoices")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("finance.columns.number")}</TableHead>
                <TableHead>{t("finance.columns.student")}</TableHead>
                <TableHead>{t("finance.columns.branch")}</TableHead>
                <TableHead>{t("finance.columns.total")}</TableHead>
                <TableHead>{t("finance.columns.paid")}</TableHead>
                <TableHead>{t("finance.columns.balance")}</TableHead>
                <TableHead>{t("finance.columns.due")}</TableHead>
                <TableHead>{t("finance.columns.status")}</TableHead>
                <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ invoice, display }) => (
                <TableRow key={invoice.id}>
                  <TableCell className="font-medium">{invoice.invoice_number}</TableCell>
                  <TableCell>{ctx.studentName.get(invoice.student_id) ?? ""}</TableCell>
                  <TableCell>{ctx.branchName.get(invoice.branch_id) ?? ""}</TableCell>
                  <TableCell className="tabular-nums">{money(ctx, invoice.total)}</TableCell>
                  <TableCell className="tabular-nums">{money(ctx, invoice.paid_total)}</TableCell>
                  <TableCell className="font-semibold tabular-nums">
                    {money(ctx, invoice.balance)}
                  </TableCell>
                  <TableCell>{invoice.due_date ?? "—"}</TableCell>
                  <TableCell>
                    <Badge
                      variant={statusVariant(display)}
                      className={
                        display === "paid" || display === "overdue"
                          ? "-rotate-6 border-[1.5px] border-dashed border-current bg-card"
                          : undefined
                      }
                    >
                      {t(`finance.invoiceStatus.${display}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="print:hidden">
                    <div className="flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setStatementStudent(invoice.student_id)}
                      >
                        {t("finance.statement")}
                      </Button>
                      {ctx.canInvoice && invoice.status === "draft" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={issue.isPending}
                          onClick={() => issue.mutate(invoice.id)}
                        >
                          {t("finance.issue")}
                        </Button>
                      ) : null}
                      {ctx.canCollect &&
                      invoice.balance > 0 &&
                      invoice.status !== "draft" &&
                      invoice.status !== "cancelled" ? (
                        <Button size="sm" onClick={() => setCollecting(invoice)}>
                          {t("finance.collect")}
                        </Button>
                      ) : null}
                      {ctx.canCorrect &&
                      invoice.status !== "cancelled" &&
                      invoice.paid_total === 0 ? (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => setCancelling(invoice)}
                        >
                          {t("finance.cancel")}
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {creating ? (
        <InvoiceDialog
          ctx={ctx}
          yearId={yearId}
          students={students}
          terms={terms}
          feeItems={feeItems.filter((i) => i.status === "active")}
          discounts={discounts}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {collecting ? (
        <CollectDialog ctx={ctx} invoice={collecting} onClose={() => setCollecting(null)} />
      ) : null}
      {cancelling ? (
        <ReasonDialog
          title={t("finance.cancel")}
          body={t("finance.cancelConfirm")}
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            await cancelInvoice(cancelling.id, reason);
            ctx.invalidate();
          }}
        />
      ) : null}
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

type InvoiceDraftData = {
  studentId: string;
  termId: string;
  lines: InvoiceLineDraft[];
  installments: string;
  firstDue: string;
  interval: string;
  issueNow: boolean;
  notes: string;
  idempotencyKey: string;
};

/** A restored invoice draft must still match the dialog's field shape. */
function isInvoiceDraftData(data: unknown): data is InvoiceDraftData {
  if (typeof data !== "object" || data === null) return false;
  const draft = data as Partial<InvoiceDraftData>;
  return (
    typeof draft.studentId === "string" &&
    typeof draft.termId === "string" &&
    Array.isArray(draft.lines) &&
    draft.lines.every(
      (line) =>
        typeof line === "object" &&
        line !== null &&
        typeof line.feeItemId === "string" &&
        typeof line.description === "string" &&
        typeof line.quantity === "string" &&
        typeof line.unitAmount === "string",
    ) &&
    typeof draft.installments === "string" &&
    typeof draft.firstDue === "string" &&
    typeof draft.interval === "string" &&
    typeof draft.issueNow === "boolean" &&
    typeof draft.notes === "string" &&
    typeof draft.idempotencyKey === "string"
  );
}

export function InvoiceDialog({
  ctx,
  yearId,
  students,
  terms,
  feeItems,
  discounts,
  onClose,
}: {
  ctx: Ctx;
  yearId: string;
  students: { id: string; branch_id: string }[];
  terms: { id: string; name: string }[];
  feeItems: FeeItem[];
  discounts: StudentDiscount[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [studentId, setStudentId] = useState("");
  const [termId, setTermId] = useState("");
  const [lines, setLines] = useState<InvoiceLineDraft[]>([
    { feeItemId: "", description: "", quantity: "1", unitAmount: "" },
  ]);
  const [installments, setInstallments] = useState("1");
  const [firstDue, setFirstDue] = useState(ctx.today);
  const [interval, setIntervalMonths] = useState("1");
  const [issueNow, setIssueNow] = useState(true);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  // Stable for this dialog: retrying after a network failure returns
  // the invoice the first attempt created instead of a duplicate.
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());

  const subtotal = linesSubtotal(lines);
  const studentDiscounts = discounts.filter(
    (d) =>
      d.student_id === studentId && (d.academic_year_id === null || d.academic_year_id === yearId),
  );
  const discount = discountTotal(subtotal, studentDiscounts);
  const total = subtotal - discount;
  const draftErrors = validateInvoiceDraft({
    lines,
    installments,
    intervalMonths: interval,
    firstDue,
    notes,
  });
  const count =
    Number.isInteger(Number(installments)) &&
    Number(installments) >= 1 &&
    Number(installments) <= 60
      ? Number(installments)
      : 1;
  const preview = splitInstallments(total, count);
  const studentBranch = students.find((st) => st.id === studentId)?.branch_id;
  // Only fee items the RPC would accept for this student/year:
  // active, org-wide or this branch, any year or this year.
  const eligibleFeeItems = feeItems.filter(
    (item) =>
      item.status === "active" &&
      (item.branch_id === null || item.branch_id === studentBranch) &&
      (item.academic_year_id === null || item.academic_year_id === yearId),
  );

  const dirty = isFinanceDraftDirty(
    { studentId, termId, lines, installments, firstDue, interval, issueNow, notes },
    {
      studentId: "",
      termId: "",
      lines: [{ feeItemId: "", description: "", quantity: "1", unitAmount: "" }],
      installments: "1",
      firstDue: ctx.today,
      interval: "1",
      issueNow: true,
      notes: "",
    },
  );
  // On-device draft (UX wave): autosaved while writing, offered back
  // through the announced restore banner, deleted only after the
  // invoice is created or the form is explicitly discarded. The
  // idempotency key rides along so a restored retry after a lost
  // response returns the first invoice instead of duplicating it.
  const formDraft = useFormDraft<InvoiceDraftData>({
    identity: ctx.userId ? { userId: ctx.userId, orgId: ctx.orgId } : null,
    scope: `fees:invoice:${yearId}`,
    value: {
      studentId,
      termId,
      lines,
      installments,
      firstDue,
      interval,
      issueNow,
      notes,
      idempotencyKey,
    },
    dirty,
    validate: isInvoiceDraftData,
    onRestore: (data) => {
      setStudentId(data.studentId);
      setTermId(data.termId);
      setLines(data.lines);
      setInstallments(data.installments);
      setFirstDue(data.firstDue);
      setIntervalMonths(data.interval);
      setIssueNow(data.issueNow);
      setNotes(data.notes);
      setIdempotencyKey(data.idempotencyKey);
    },
  });
  const save = useMutation({
    mutationFn: () =>
      createInvoice(ctx.orgId, {
        studentId,
        yearId,
        termId,
        lines,
        installments: count,
        firstDue,
        intervalMonths: Number(interval),
        issue: issueNow,
        notes,
        idempotencyKey,
      }),
    onSuccess: () => {
      formDraft.clearDraft();
      ctx.invalidate();
      onClose();
    },
    onError: (e) => setError(t(errorKey(e))),
  });

  const setLine = (index: number, patch: Partial<InvoiceLineDraft>) =>
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const guard = useDirtyGuard(dirty, save.isPending, onClose, formDraft.clearDraft);

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("finance.newInvoice")}</DialogTitle>
            <DialogDescription>{t("finance.subtitle")}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending} className="space-y-4">
            <DraftRestoreBanner draft={formDraft} />
            <DraftSavedNote draft={formDraft} />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                id="inv-student"
                label={t("finance.student")}
                value={studentId}
                onChange={setStudentId}
                options={students.map((s) => ({
                  value: s.id,
                  label: ctx.studentName.get(s.id) ?? s.id,
                }))}
              />
              <SelectField
                id="inv-term"
                label={t("finance.term")}
                value={termId}
                onChange={setTermId}
                options={[
                  { value: "", label: t("finance.noTerm") },
                  ...terms.map((term) => ({ value: term.id, label: term.name })),
                ]}
              />
            </div>
            <div className="space-y-3">
              <Label>{t("finance.lines")}</Label>
              {lines.map((line, index) => (
                <div key={index} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-4">
                  <SelectField
                    id={`line-item-${index}`}
                    label={t("finance.feeItem")}
                    value={line.feeItemId}
                    onChange={(value) => {
                      const item = feeItems.find((i) => i.id === value);
                      setLine(index, {
                        feeItemId: value,
                        description: item?.name ?? line.description,
                        unitAmount: item ? String(item.amount) : line.unitAmount,
                      });
                    }}
                    options={[
                      { value: "", label: t("finance.customLine") },
                      ...eligibleFeeItems.map((i) => ({
                        value: i.id,
                        label: `${i.name} (${money(ctx, i.amount)})`,
                      })),
                    ]}
                  />
                  <TextField
                    id={`line-desc-${index}`}
                    label={t("finance.description")}
                    value={line.description}
                    onChange={(value) => setLine(index, { description: value })}
                  />
                  <TextField
                    id={`line-qty-${index}`}
                    label={t("finance.quantity")}
                    type="number"
                    value={line.quantity}
                    onChange={(value) => setLine(index, { quantity: value })}
                  />
                  <TextField
                    id={`line-unit-${index}`}
                    label={t("finance.unitAmount")}
                    type="number"
                    value={line.unitAmount}
                    onChange={(value) => setLine(index, { unitAmount: value })}
                  />
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                disabled={lines.length >= 50}
                onClick={() =>
                  setLines((prev) =>
                    prev.length >= 50
                      ? prev
                      : [
                          ...prev,
                          { feeItemId: "", description: "", quantity: "1", unitAmount: "" },
                        ],
                  )
                }
              >
                <Plus className="me-2 size-4" />
                {t("finance.addLine")}
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                id="inv-inst"
                label={t("finance.installments")}
                type="number"
                value={installments}
                onChange={setInstallments}
              />
              <TextField
                id="inv-due"
                label={t("finance.firstDue")}
                type="date"
                value={firstDue}
                onChange={setFirstDue}
              />
              <TextField
                id="inv-interval"
                label={t("finance.intervalMonths")}
                type="number"
                value={interval}
                onChange={setIntervalMonths}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label htmlFor="inv-issue">{t("finance.issueNow")}</Label>
              <Switch id="inv-issue" checked={issueNow} onCheckedChange={setIssueNow} />
            </div>
            <TextField
              id="inv-notes"
              label={t("finance.notes")}
              value={notes}
              onChange={setNotes}
            />
            <div className="space-y-1 rounded-lg bg-muted/50 p-4 text-sm">
              <p className="flex justify-between">
                <span>{t("finance.subtotal")}</span>
                <span className="tabular-nums">{money(ctx, subtotal)}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.discount")}</span>
                <span className="tabular-nums">−{money(ctx, discount)}</span>
              </p>
              <p className="flex justify-between font-bold">
                <span>{t("finance.columns.total")}</span>
                <span className="tabular-nums">{money(ctx, total)}</span>
              </p>
              <p className="pt-2 text-xs text-muted-foreground">
                {t("finance.installmentPreview")}:{" "}
                {preview.map((amount) => money(ctx, amount)).join(" · ")}
              </p>
            </div>
            {error || Object.keys(draftErrors).length > 0 ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {error || t(`finance.validation.${Object.values(draftErrors)[0] ?? "invalid"}`)}
                </AlertDescription>
              </Alert>
            ) : null}
          </fieldset>
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            <Button
              disabled={save.isPending || !studentId || Object.keys(draftErrors).length > 0}
              onClick={() => {
                const first = Object.values(draftErrors)[0];
                if (first) setError(t(`finance.validation.${first}`));
                else save.mutate();
              }}
            >
              {t("finance.saveInvoice")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

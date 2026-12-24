/** Phase 11 fees/finance: row shapes and pure money logic. */

export const FEE_CATEGORIES = [
  "tuition",
  "registration",
  "transport",
  "books",
  "exam",
  "activity",
  "other",
] as const;

export const PAYMENT_METHODS = ["cash", "bank_transfer", "card", "cheque", "other"] as const;

export type FeeItem = {
  id: string;
  organization_id: string;
  branch_id: string | null;
  grade_level_id: string | null;
  academic_year_id: string | null;
  name: string;
  code: string;
  category: string;
  amount: number;
  status: string;
  created_at: string;
};

export type StudentDiscount = {
  id: string;
  organization_id: string;
  branch_id: string;
  student_id: string;
  academic_year_id: string | null;
  kind: string;
  value: number;
  reason: string;
  status: string;
  created_at: string;
};

export type StudentInvoice = {
  id: string;
  organization_id: string;
  branch_id: string;
  student_id: string;
  academic_year_id: string;
  academic_term_id: string | null;
  invoice_number: string;
  status: string;
  currency_code: string;
  subtotal: number;
  discount_total: number;
  total: number;
  paid_total: number;
  balance: number;
  issued_on: string | null;
  due_date: string | null;
  notes: string | null;
  cancelled_reason: string | null;
  created_at: string;
};

export type InvoiceLine = {
  id: string;
  organization_id: string;
  invoice_id: string;
  fee_item_id: string | null;
  description: string;
  quantity: number;
  unit_amount: number;
  amount: number;
};

export type InvoiceInstallment = {
  id: string;
  organization_id: string;
  invoice_id: string;
  seq: number;
  due_date: string;
  amount: number;
  paid_amount: number;
  status: string;
};

export type StudentPayment = {
  id: string;
  organization_id: string;
  branch_id: string;
  student_id: string;
  invoice_id: string;
  receipt_number: string;
  amount: number;
  method: string;
  reference: string | null;
  received_on: string;
  status: string;
  void_reason: string | null;
  created_at: string;
};

export type FinanceSummary = {
  currency_code: string;
  invoiced_total: number;
  collected_total: number;
  outstanding_total: number;
  discount_total: number;
  invoice_count: number;
  paid_count: number;
  overdue_total: number;
  overdue_students: number;
};

export type InvoiceLineDraft = {
  feeItemId: string;
  description: string;
  quantity: string;
  unitAmount: string;
};

/** Round to 2 decimals the way numeric(14,2) does (half away from zero). */
/**
 * True when a typed amount carries more than two decimal places.
 * The server rejects sub-cent amounts (never rounds them silently),
 * so the client refuses them first with the same contract. String
 * based: Number("10.005") is not exactly representable.
 */
export function hasSubCentPrecision(raw: string): boolean {
  const decimals = /^[+-]?\d*\.(\d+)$/.exec(raw.trim())?.[1] ?? "";
  return decimals.length > 2 && /[1-9]/.test(decimals.slice(2));
}

export function roundMoney(value: number): number {
  return Math.round(value * 100 + 1e-6) / 100;
}

/** Subtotal of draft lines; invalid numbers count as zero. */
export function linesSubtotal(lines: readonly InvoiceLineDraft[]): number {
  return roundMoney(
    lines.reduce((sum, line) => {
      // Mirror create_student_invoice: quantity and unit price are
      // rounded to cents first, then the line amount is rounded.
      const qty = roundMoney(Number(line.quantity) || 0);
      const unit = roundMoney(Number(line.unitAmount) || 0);
      return sum + roundMoney(qty * unit);
    }, 0),
  );
}

/**
 * Discount total for a subtotal, mirroring create_student_invoice:
 * percent discounts on the subtotal plus fixed amounts, capped.
 * (Discounts for a different academic year are filtered by the
 * caller, as the RPC filters by year.)
 */
export function discountTotal(
  subtotal: number,
  discounts: readonly Pick<StudentDiscount, "kind" | "value" | "status">[],
): number {
  const raw = discounts
    .filter((d) => d.status === "active")
    .reduce(
      (sum, d) => sum + (d.kind === "percent" ? roundMoney((subtotal * d.value) / 100) : d.value),
      0,
    );
  return Math.min(roundMoney(raw), subtotal);
}

/**
 * Equal installments differing by at most one cent, remainder cents
 * on the earliest installments — mirroring create_student_invoice,
 * so a small total over many installments never goes negative.
 */
export function splitInstallments(total: number, count: number): number[] {
  if (count < 1) return [];
  const cents = Math.round(roundMoney(total) * 100);
  const base = Math.floor(cents / count);
  const remainder = cents % count;
  return Array.from({ length: count }, (_, i) => (base + (i < remainder ? 1 : 0)) / 100);
}

/** Derived display status: issued/partial invoices past due are overdue. */
export function invoiceDisplayStatus(
  invoice: Pick<StudentInvoice, "status" | "balance">,
  installments: readonly InvoiceInstallment[],
  today: string,
): string {
  if (invoice.status !== "issued" && invoice.status !== "partially_paid") return invoice.status;
  const overdue = installments.some(
    (i) =>
      i.status !== "paid" &&
      i.status !== "cancelled" &&
      i.due_date < today &&
      i.paid_amount < i.amount,
  );
  return overdue ? "overdue" : invoice.status;
}

/** Open arrears amount of one invoice as of a date. */
export function arrearsAmount(installments: readonly InvoiceInstallment[], today: string): number {
  return roundMoney(
    installments
      .filter((i) => i.status !== "cancelled" && i.due_date < today)
      .reduce((sum, i) => sum + Math.max(0, i.amount - i.paid_amount), 0),
  );
}

export type StudentBalance = {
  studentId: string;
  invoiced: number;
  paid: number;
  balance: number;
  overdue: number;
};

/** Per-student balances for the arrears board, largest balance first. */
export function studentBalances(
  invoices: readonly StudentInvoice[],
  installments: readonly InvoiceInstallment[],
  today: string,
): StudentBalance[] {
  const byInvoice = new Map<string, InvoiceInstallment[]>();
  for (const inst of installments) {
    const list = byInvoice.get(inst.invoice_id) ?? [];
    list.push(inst);
    byInvoice.set(inst.invoice_id, list);
  }
  const byStudent = new Map<string, StudentBalance>();
  for (const invoice of invoices) {
    if (invoice.status === "cancelled" || invoice.status === "draft") continue;
    const row = byStudent.get(invoice.student_id) ?? {
      studentId: invoice.student_id,
      invoiced: 0,
      paid: 0,
      balance: 0,
      overdue: 0,
    };
    row.invoiced = roundMoney(row.invoiced + invoice.total);
    row.paid = roundMoney(row.paid + invoice.paid_total);
    row.balance = roundMoney(row.balance + invoice.balance);
    row.overdue = roundMoney(row.overdue + arrearsAmount(byInvoice.get(invoice.id) ?? [], today));
    byStudent.set(invoice.student_id, row);
  }
  return [...byStudent.values()].sort((a, b) => b.balance - a.balance);
}

/**
 * Statement balance for one student: exactly the arrears-board figure
 * (studentBalances, so drafts and cancelled invoices never count),
 * cent-rounded; zero when the student has no countable invoice.
 */
export function statementBalance(
  invoices: readonly StudentInvoice[],
  installments: readonly InvoiceInstallment[],
  today: string,
  studentId: string,
): number {
  const row = studentBalances(invoices, installments, today).find((r) => r.studentId === studentId);
  return roundMoney(row?.balance ?? 0);
}

/** Collection rate 0..100, null when nothing was invoiced. */
export function collectionRate(
  summary: Pick<FinanceSummary, "invoiced_total" | "collected_total">,
): number | null {
  if (summary.invoiced_total <= 0) return null;
  return Math.round((summary.collected_total / summary.invoiced_total) * 1000) / 10;
}

export function validateFeeItem(input: {
  name: string;
  code: string;
  category: string;
  amount: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (input.name.trim().length < 1 || input.name.trim().length > 120) errors["name"] = "name";
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(input.code.trim())) errors["code"] = "code";
  if (!(FEE_CATEGORIES as readonly string[]).includes(input.category))
    errors["category"] = "category";
  const amount = Number(input.amount);
  if (
    !Number.isFinite(amount) ||
    hasSubCentPrecision(input.amount) ||
    roundMoney(amount) <= 0 ||
    roundMoney(amount) > 100_000_000
  )
    errors["amount"] = "amount";
  return errors;
}

export function validateDiscount(input: {
  kind: string;
  value: string;
  reason: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const value = Number(input.value);
  if (input.kind !== "percent" && input.kind !== "fixed") errors["kind"] = "kind";
  if (!Number.isFinite(value) || hasSubCentPrecision(input.value) || roundMoney(value) <= 0)
    errors["value"] = "value";
  if (input.kind === "percent" && roundMoney(value) > 100) errors["value"] = "value";
  if (input.kind === "fixed" && roundMoney(value) > 100_000_000) errors["value"] = "value";
  if (input.reason.trim().length < 1 || input.reason.trim().length > 300)
    errors["reason"] = "reason";
  return errors;
}

export function validatePayment(input: {
  amount: string;
  balance: number;
  method: string;
  receivedOn: string;
  today: string;
  reference?: string;
  issuedOn?: string | null;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const amount = Number(input.amount);
  if (
    !Number.isFinite(amount) ||
    hasSubCentPrecision(input.amount) ||
    roundMoney(amount) <= 0 ||
    roundMoney(amount) > 100_000_000
  )
    errors["amount"] = "amount";
  else if (roundMoney(amount) > input.balance) errors["amount"] = "exceeds";
  if (!(PAYMENT_METHODS as readonly string[]).includes(input.method)) errors["method"] = "method";
  if (!input.receivedOn || input.receivedOn > input.today) errors["receivedOn"] = "receivedOn";
  else if (input.issuedOn && input.receivedOn < input.issuedOn)
    errors["receivedOn"] = "beforeIssue";
  // A bank/card/cheque payment without its external reference cannot be
  // reconciled or deduplicated; cash/other stay reference-optional.
  const reference = (input.reference ?? "").trim();
  if (["bank_transfer", "card", "cheque"].includes(input.method) && !reference)
    errors["reference"] = "referenceRequired";
  if (reference.length > 120) errors["reference"] = "referenceTooLong";
  return errors;
}

/**
 * Invoice draft validation mirroring create_student_invoice exactly
 * (1..50 lines, description 1..200 unless a fee item supplies it,
 * quantity (0,10000], unit [0,1e8], installments 1..60, interval
 * 1..12, notes <=500) so the preview never promises what the RPC
 * will refuse, and out-of-range schedule inputs are refused instead
 * of silently clamped to a different schedule than typed.
 */
export function validateInvoiceDraft(input: {
  lines: readonly InvoiceLineDraft[];
  installments: string;
  intervalMonths: string;
  firstDue: string;
  notes: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (input.lines.length < 1 || input.lines.length > 50) errors["lines"] = "linesCount";
  for (const line of input.lines) {
    const qty = Number(line.quantity);
    const unit = Number(line.unitAmount);
    if (
      !line.feeItemId &&
      (line.description.trim().length < 1 || line.description.trim().length > 200)
    )
      errors["lines"] = "lineDescription";
    if (line.description.trim().length > 200) errors["lines"] = "lineDescription";
    if (
      !Number.isFinite(qty) ||
      hasSubCentPrecision(line.quantity) ||
      roundMoney(qty) <= 0 ||
      roundMoney(qty) > 10_000
    )
      errors["lines"] = "lineQuantity";
    if (
      !Number.isFinite(unit) ||
      hasSubCentPrecision(line.unitAmount) ||
      roundMoney(unit) < 0 ||
      roundMoney(unit) > 100_000_000
    )
      errors["lines"] = "lineAmount";
  }
  if (!errors["lines"] && linesSubtotal(input.lines) <= 0) errors["lines"] = "linesRequired";
  const installments = Number(input.installments);
  if (!Number.isInteger(installments) || installments < 1 || installments > 60)
    errors["installments"] = "installmentsRange";
  const interval = Number(input.intervalMonths);
  if (!Number.isInteger(interval) || interval < 1 || interval > 12)
    errors["intervalMonths"] = "intervalRange";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.firstDue) || Number.isNaN(Date.parse(input.firstDue)))
    errors["firstDue"] = "firstDueInvalid";
  else if (input.firstDue < "2000-01-01" || input.firstDue > "2100-12-31")
    errors["firstDue"] = "firstDueInvalid";
  if (input.notes.trim().length > 500) errors["notes"] = "notesTooLong";
  return errors;
}

/** Locale-aware money in the organization's currency. */
export function formatMoney(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency || "SDG",
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toLocaleString(locale)} ${currency}`;
  }
}

/** A finance dialog draft differs from the snapshot it opened with. */
export function isFinanceDraftDirty(
  current: Record<string, unknown>,
  initial: Record<string, unknown>,
): boolean {
  return JSON.stringify(current) !== JSON.stringify(initial);
}

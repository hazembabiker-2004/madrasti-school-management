import { queryOptions } from "@tanstack/react-query";

import { db } from "@/lib/phase-db";
import type {
  FeeItem,
  FinanceSummary,
  InvoiceInstallment,
  InvoiceLine,
  InvoiceLineDraft,
  StudentDiscount,
  StudentInvoice,
  StudentPayment,
} from "@/lib/finance";
import { fetchAllRows } from "@/lib/pagination";
import { unwrap } from "@/lib/session";

export function feeItemsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "finance", "feeItems"],
    queryFn: async () =>
      fetchAllRows<FeeItem>((from, to) =>
        db
          .from("fee_items")
          .select(
            "id,organization_id,branch_id,grade_level_id,academic_year_id,name,code,category,amount,status,created_at",
          )
          .eq("organization_id", orgId)
          .order("category")
          .order("name")
          .order("id")
          .range(from, to),
      ),
    staleTime: 30_000,
  });
}

export function discountsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "finance", "discounts"],
    queryFn: async () =>
      fetchAllRows<StudentDiscount>((from, to) =>
        db
          .from("student_discounts")
          .select(
            "id,organization_id,branch_id,student_id,academic_year_id,kind,value,reason,status,created_at",
          )
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
    staleTime: 30_000,
  });
}

export function invoicesOptions(orgId: string, yearId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "finance", "invoices", yearId],
    queryFn: async () =>
      fetchAllRows<StudentInvoice>((from, to) => {
        let query = db
          .from("student_invoices")
          .select(
            "id,organization_id,branch_id,student_id,academic_year_id,academic_term_id,invoice_number,status,currency_code,subtotal,discount_total,total,paid_total,balance,issued_on,due_date,notes,cancelled_reason,created_at",
          )
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false });
        if (yearId) query = query.eq("academic_year_id", yearId);
        return query.range(from, to);
      }),
    staleTime: 10_000,
  });
}

export function installmentsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "finance", "installments"],
    queryFn: async () =>
      fetchAllRows<InvoiceInstallment>((from, to) =>
        db
          .from("invoice_installments")
          .select("id,organization_id,invoice_id,seq,due_date,amount,paid_amount,status")
          .eq("organization_id", orgId)
          .order("due_date")
          .order("id")
          .range(from, to),
      ),
    staleTime: 10_000,
  });
}

export function paymentsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "finance", "payments"],
    queryFn: async () =>
      fetchAllRows<StudentPayment>((from, to) =>
        db
          .from("student_payments")
          .select(
            "id,organization_id,branch_id,student_id,invoice_id,receipt_number,amount,method,reference,received_on,status,void_reason,created_at",
          )
          .eq("organization_id", orgId)
          .order("received_on", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
    staleTime: 10_000,
  });
}

export function invoiceLinesOptions(orgId: string, invoiceId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "finance", "lines", invoiceId],
    queryFn: async () =>
      unwrap(
        await db
          .from("invoice_lines")
          .select(
            "id,organization_id,invoice_id,fee_item_id,description,quantity,unit_amount,amount",
          )
          .eq("organization_id", orgId)
          .eq("invoice_id", invoiceId)
          .limit(100),
      ) as InvoiceLine[],
    enabled: Boolean(invoiceId),
    staleTime: 30_000,
  });
}

export function financeSummaryOptions(orgId: string, yearId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "finance", "summary", yearId],
    queryFn: async () =>
      unwrap(
        await db.rpc("finance_summary", { _org: orgId, _year: yearId || null }),
      ) as FinanceSummary,
    staleTime: 10_000,
  });
}

export async function saveFeeItem(
  orgId: string,
  id: string | null,
  input: {
    branchId: string;
    gradeLevelId: string;
    yearId: string;
    name: string;
    code: string;
    category: string;
    amount: string;
  },
): Promise<string> {
  return unwrap(
    await db.rpc("save_fee_item", {
      _org: orgId,
      _id: id,
      _branch: input.branchId || null,
      _grade_level: input.gradeLevelId || null,
      _year: input.yearId || null,
      _name: input.name.trim(),
      _code: input.code.trim(),
      _category: input.category,
      _amount: Number(input.amount),
    }),
  ) as string;
}

export async function setFeeItemStatus(id: string, status: string): Promise<void> {
  unwrap(await db.rpc("set_fee_item_status", { _item: id, _status: status }));
}

export async function saveDiscount(
  orgId: string,
  id: string | null,
  input: { studentId: string; yearId: string; kind: string; value: string; reason: string },
): Promise<string> {
  return unwrap(
    await db.rpc("save_student_discount", {
      _org: orgId,
      _id: id,
      _student: input.studentId,
      _year: input.yearId || null,
      _kind: input.kind,
      _value: Number(input.value),
      _reason: input.reason.trim(),
    }),
  ) as string;
}

export async function setDiscountStatus(id: string, status: string): Promise<void> {
  unwrap(await db.rpc("set_discount_status", { _discount: id, _status: status }));
}

export async function createInvoice(
  orgId: string,
  input: {
    studentId: string;
    yearId: string;
    termId: string;
    lines: InvoiceLineDraft[];
    installments: number;
    firstDue: string;
    intervalMonths: number;
    issue: boolean;
    notes: string;
    /** One key per dialog attempt: a retried submit bills once. */
    idempotencyKey: string;
  },
): Promise<string> {
  return unwrap(
    await db.rpc("create_student_invoice", {
      _org: orgId,
      _student: input.studentId,
      _year: input.yearId,
      _term: input.termId || null,
      _lines: input.lines.map((line) => ({
        fee_item_id: line.feeItemId || null,
        description: line.description.trim() || null,
        quantity: Number(line.quantity) || 1,
        unit_amount: line.unitAmount.trim() ? Number(line.unitAmount) : null,
      })),
      _installments: input.installments,
      _first_due: input.firstDue,
      _interval_months: input.intervalMonths,
      _issue: input.issue,
      _notes: input.notes.trim() || null,
      _idempotency_key: input.idempotencyKey,
    }),
  ) as string;
}

export async function issueInvoice(id: string): Promise<void> {
  unwrap(await db.rpc("issue_student_invoice", { _invoice: id }));
}

export async function cancelInvoice(id: string, reason: string): Promise<void> {
  unwrap(await db.rpc("cancel_student_invoice", { _invoice: id, _reason: reason.trim() }));
}

export async function recordPayment(
  invoiceId: string,
  input: {
    amount: string;
    method: string;
    reference: string;
    receivedOn: string;
    /** One key per dialog attempt: a retried collect receipts once. */
    idempotencyKey: string;
  },
): Promise<string> {
  return unwrap(
    await db.rpc("record_student_payment", {
      _invoice: invoiceId,
      _amount: Number(input.amount),
      _method: input.method,
      _reference: input.reference.trim() || null,
      _received_on: input.receivedOn,
      _idempotency_key: input.idempotencyKey,
    }),
  ) as string;
}

/** Receipt number for a just-recorded payment, or null if unreadable. */
export async function paymentReceiptNumber(id: string): Promise<string | null> {
  const { data, error } = await db
    .from("student_payments")
    .select("receipt_number")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { receipt_number: string }).receipt_number;
}

export async function voidPayment(id: string, reason: string): Promise<void> {
  unwrap(await db.rpc("void_student_payment", { _payment: id, _reason: reason.trim() }));
}

import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import {
  arrearsAmount,
  collectionRate,
  discountTotal,
  invoiceDisplayStatus,
  isFinanceDraftDirty,
  linesSubtotal,
  splitInstallments,
  studentBalances,
  validateDiscount,
  validateFeeItem,
  validatePayment,
  type InvoiceInstallment,
  type StudentInvoice,
} from "@/lib/finance";

const round2 = (v: number) => Math.round(v * 100) / 100;

const installment = (patch: Partial<InvoiceInstallment>): InvoiceInstallment => ({
  id: "i1",
  organization_id: "org",
  invoice_id: "inv1",
  seq: 1,
  due_date: "2026-01-01",
  amount: 300,
  paid_amount: 0,
  status: "pending",
  ...patch,
});

const invoice = (patch: Partial<StudentInvoice>): StudentInvoice => ({
  id: "inv1",
  organization_id: "org",
  branch_id: "br1",
  student_id: "st1",
  academic_year_id: "yr1",
  academic_term_id: null,
  invoice_number: "INV-2026-00001",
  status: "issued",
  currency_code: "SDG",
  subtotal: 1000,
  discount_total: 100,
  total: 900,
  paid_total: 300,
  balance: 600,
  issued_on: "2026-01-01",
  due_date: "2026-01-01",
  notes: null,
  cancelled_reason: null,
  created_at: "2026-01-01T00:00:00Z",
  ...patch,
});

describe("phase 11 finance logic", () => {
  it("subtotals lines with quantities and rounding", () => {
    expect(
      linesSubtotal([
        { feeItemId: "a", description: "Tuition", quantity: "1", unitAmount: "1000" },
        { feeItemId: "", description: "Books", quantity: "2.5", unitAmount: "33.33" },
      ]),
    ).toBe(1083.33);
  });

  it("applies percent then fixed discounts capped at subtotal", () => {
    expect(
      discountTotal(1000, [
        { kind: "percent", value: 10, status: "active" },
        { kind: "fixed", value: 50, status: "active" },
        { kind: "fixed", value: 999, status: "inactive" },
      ]),
    ).toBe(150);
    expect(discountTotal(100, [{ kind: "fixed", value: 500, status: "active" }])).toBe(100);
  });

  it("splits installments within one cent, never negative", () => {
    expect(splitInstallments(900, 3)).toEqual([300, 300, 300]);
    expect(splitInstallments(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(splitInstallments(100, 0)).toEqual([]);
    // Regression: round(total/count) made the last installment -0.18.
    const many = splitInstallments(1, 60);
    expect(many).toHaveLength(60);
    expect(Math.min(...many)).toBeGreaterThanOrEqual(0);
    expect(round2(many.reduce((a, b) => a + b, 0))).toBe(1);
    const tiny = splitInstallments(0.03, 60);
    expect(tiny.filter((v) => v === 0.01)).toHaveLength(3);
    expect(round2(tiny.reduce((a, b) => a + b, 0))).toBe(0.03);
  });

  it("derives overdue display status and arrears", () => {
    const installments = [
      installment({ seq: 1, due_date: "2026-01-01", status: "paid", paid_amount: 300 }),
      installment({ id: "i2", seq: 2, due_date: "2026-02-01" }),
      installment({ id: "i3", seq: 3, due_date: "2027-03-01" }),
    ];
    expect(invoiceDisplayStatus(invoice({}), installments, "2026-02-15")).toBe("overdue");
    expect(
      invoiceDisplayStatus(invoice({ status: "paid", balance: 0 }), installments, "2026-02-15"),
    ).toBe("paid");
    expect(arrearsAmount(installments, "2026-02-15")).toBe(300);
  });

  it("aggregates student balances largest first, skipping drafts/cancelled", () => {
    const rows = studentBalances(
      [
        invoice({}),
        invoice({ id: "inv2", student_id: "st2", total: 200, paid_total: 0, balance: 200 }),
        invoice({ id: "inv3", status: "cancelled", balance: 5000 }),
        invoice({ id: "inv4", status: "draft", balance: 5000 }),
      ],
      [installment({ invoice_id: "inv2", due_date: "2026-01-01", amount: 200 })],
      "2026-02-01",
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.studentId).toBe("st1");
    expect(rows[0]?.balance).toBe(600);
    expect(rows[1]?.overdue).toBe(200);
  });

  it("computes collection rate", () => {
    expect(collectionRate({ invoiced_total: 900, collected_total: 300 })).toBe(33.3);
    expect(collectionRate({ invoiced_total: 0, collected_total: 0 })).toBeNull();
  });

  it("validates fee items, discounts and payments", () => {
    expect(
      validateFeeItem({ name: "Tuition", code: "TUI-1", category: "tuition", amount: "100" }),
    ).toEqual({});
    expect(
      validateFeeItem({ name: "", code: "bad code!", category: "x", amount: "-1" }),
    ).toHaveProperty("code");
    expect(validateDiscount({ kind: "percent", value: "101", reason: "x" })).toHaveProperty(
      "value",
    );
    expect(validateDiscount({ kind: "fixed", value: "50", reason: "Scholarship" })).toEqual({});
    expect(
      validatePayment({
        amount: "700",
        balance: 600,
        method: "cash",
        receivedOn: "2026-01-01",
        today: "2026-01-02",
      }),
    ).toEqual({ amount: "exceeds" });
    expect(
      validatePayment({
        amount: "10",
        balance: 600,
        method: "cash",
        receivedOn: "2027-01-01",
        today: "2026-01-02",
      }),
    ).toHaveProperty("receivedOn");
    // Sub-cent amounts round to zero in the database and are refused.
    expect(
      validateFeeItem({ name: "Tuition", code: "TUI-1", category: "tuition", amount: "0.001" }),
    ).toHaveProperty("amount");
    expect(validateDiscount({ kind: "percent", value: "0.001", reason: "x" })).toHaveProperty(
      "value",
    );
    expect(
      validatePayment({
        amount: "0.001",
        balance: 600,
        method: "cash",
        receivedOn: "2026-01-01",
        today: "2026-01-02",
      }),
    ).toHaveProperty("amount");
  });

  it("tracks finance dialog dirty state", () => {
    const initial = { amount: "600", method: "cash", reference: "" };
    expect(isFinanceDraftDirty(initial, initial)).toBe(false);
    expect(isFinanceDraftDirty({ ...initial, reference: "R1" }, initial)).toBe(true);
    expect(
      isFinanceDraftDirty(
        { lines: [{ feeItemId: "", description: "x", quantity: "1", unitAmount: "" }] },
        { lines: [{ feeItemId: "", description: "", quantity: "1", unitAmount: "" }] },
      ),
    ).toBe(true);
  });

  it("maps finance error codes to translation keys", () => {
    expect(errorKey(new Error("PAYMENT_EXCEEDS_BALANCE"))).toBe("errors.PAYMENT_EXCEEDS_BALANCE");
    expect(errorKey(new Error("INVOICE_HAS_PAYMENTS"))).toBe("errors.INVOICE_HAS_PAYMENTS");
    expect(errorKey(new Error("FEE_CODE_TAKEN"))).toBe("errors.FEE_CODE_TAKEN");
    expect(errorKey(new Error("FEATURE_NOT_ENABLED"))).toBe("errors.FEATURE_NOT_ENABLED");
    expect(errorKey(new Error("IDEMPOTENCY_KEY_REUSED"))).toBe("errors.IDEMPOTENCY_KEY_REUSED");
  });
});

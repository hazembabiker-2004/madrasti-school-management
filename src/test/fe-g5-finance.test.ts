import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { statementBalance, studentBalances, type StudentInvoice } from "@/lib/finance";

// Pages split for the file-size standard (docs/clean-code-standard.md)
// keep their container in the route and move tabs/dialogs to
// src/components/org/<page>/; source assertions read both together so
// they keep pinning the whole page surface, wherever a chunk now lives.
const SPLIT_PAGES = new Set([
  "academics",
  "attendance",
  "fees",
  "grades",
  "registration",
  "students",
  "timetable",
  "users",
]);
const readPageSource = (path: string): string => {
  const base = readFileSync(path, "utf8");
  const page = /^src\/routes\/org\/(\w+)\.tsx$/.exec(path)?.[1];
  if (!page || !SPLIT_PAGES.has(page)) return base;
  const dir = `src/components/org/${page}`;
  const parts = readdirSync(dir)
    .sort()
    .map((name) => readFileSync(`${dir}/${name}`, "utf8"));
  return [base, ...parts].join("\n");
};
const fees = readPageSource("src/routes/org/fees.tsx");

const invoice = (patch: Partial<StudentInvoice>): StudentInvoice => ({
  id: "inv1",
  organization_id: "org",
  branch_id: "br1",
  student_id: "st1",
  academic_year_id: "yr1",
  academic_term_id: null,
  invoice_number: "INV-1",
  status: "issued",
  currency_code: "SDG",
  subtotal: 1000,
  discount_total: 0,
  total: 1000,
  paid_total: 0,
  balance: 1000,
  issued_on: "2026-01-01",
  due_date: null,
  notes: null,
  cancelled_reason: null,
  created_at: "2026-01-01T00:00:00Z",
  ...patch,
});

describe("FE-G5 finance fixes", () => {
  it("statement balance excludes drafts/cancelled and matches studentBalances", () => {
    const invoices = [
      invoice({ balance: 600.005 }),
      invoice({ id: "inv2", status: "draft", balance: 5000 }),
      invoice({ id: "inv3", status: "cancelled", balance: 7000 }),
      invoice({ id: "inv4", student_id: "st2", balance: 10 }),
    ];
    const board = studentBalances(invoices, [], "2026-02-01").find((r) => r.studentId === "st1");
    expect(statementBalance(invoices, [], "2026-02-01", "st1")).toBe(board?.balance);
    expect(statementBalance(invoices, [], "2026-02-01", "st1")).toBe(600.01);
    expect(statementBalance(invoices, [], "2026-02-01", "nobody")).toBe(0);
    expect(statementBalance([invoice({ status: "draft" })], [], "2026-02-01", "st1")).toBe(0);
  });

  it("isolates receipt and statement printing from the page behind", () => {
    expect(fees).toContain("function FinancePrintIsolation()");
    // Radix portals content straight onto <body>, so the print area is
    // itself a body child: the guard must exclude it explicitly, or
    // :has() (descendants only) would hide the slip/statement itself.
    expect(fees).toContain("body > *:not(.finance-print-area):not(:has(.finance-print-area))");
    expect(fees).not.toContain("body > *:not(:has(.finance-print-area)) {");
    // The dialog close (X) button never reaches paper.
    expect(fees).toContain(".finance-print-area > button { display: none !important; }");
    // Both dialogs are print areas with letterhead/footer.
    expect(fees.match(/finance-print-area/g)?.length).toBeGreaterThanOrEqual(4);
    expect(fees.match(/<FinancePrintIsolation \/>/g)).toHaveLength(2);
    // main tab letterhead + receipt + statement, each attributed
    expect(fees.match(/<PrintHeader/g)).toHaveLength(3);
    expect(fees.match(/<PrintFooter issuedBy=/g)).toHaveLength(3);
  });

  it("stamps voided receipts with status and reason", () => {
    expect(fees).toContain('receipt.status === "voided"');
    expect(fees).toContain("stamp-outline");
    expect(fees).toContain("receipt.void_reason");
    expect(fees).toContain('t("finance.paymentStatus.voided")');
  });

  it("shows voided statement payments struck through with badge and reason", () => {
    expect(fees).toContain('const voided = payment.status === "voided"');
    expect(fees).toContain("payment.void_reason");
    expect(fees).toContain("line-through");
    expect(fees).toContain("statementBalance(invoices, installments, ctx.today, studentId)");
    expect(fees).not.toContain('filter((i) => i.status !== "cancelled")\n    .reduce');
  });

  it("statement dialog has loading, error and empty states", () => {
    const statement = fees.slice(fees.indexOf("function StatementDialog"));
    expect(statement).toContain("lines.isPending");
    expect(statement).toContain("<LoadingState");
    expect(statement).toContain("lines.isError");
    expect(statement).toContain("<ErrorState");
    expect(statement).toContain('t("finance.noInvoices")');
    expect(statement).toContain('t("finance.noPayments")');
  });

  it("discount edit fixes the student name and lists show the year scope", () => {
    expect(fees).toContain('id="disc-student-fixed"');
    expect(fees).toContain("ctx.studentName.get(discount.student_id)");
    // Year column in both item and discount tables, all-years fallback.
    expect(fees.match(/<TableHead>\{t\("finance\.year"\)\}<\/TableHead>/g)).toHaveLength(2);
    expect(fees).toContain("item.academic_year_id");
    expect(fees).toContain("discount.academic_year_id");
    expect(fees.match(/t\("finance\.allYears"\)/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

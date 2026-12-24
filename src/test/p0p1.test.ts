import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import { hasSubCentPrecision, validateInvoiceDraft, validatePayment } from "@/lib/finance";

describe("P0/P1: sub-cent amounts are refused, never rounded", () => {
  it("detects precision beyond two decimals, trailing zeros aside", () => {
    expect(hasSubCentPrecision("10.005")).toBe(true);
    expect(hasSubCentPrecision("0.001")).toBe(true);
    expect(hasSubCentPrecision("10.50")).toBe(false);
    expect(hasSubCentPrecision("10.500")).toBe(false);
    expect(hasSubCentPrecision("10")).toBe(false);
  });

  it("mirrors the server rejection in payment and invoice drafts", () => {
    expect(
      validatePayment({
        amount: "10.005",
        balance: 100,
        method: "cash",
        receivedOn: "2026-01-02",
        today: "2026-01-03",
      })["amount"],
    ).toBe("amount");
    const line = { feeItemId: "", description: "رسوم", quantity: "1", unitAmount: "10.005" };
    expect(
      validateInvoiceDraft({
        lines: [line],
        installments: "1",
        intervalMonths: "1",
        firstDue: "2027-01-01",
        notes: "",
      })["lines"],
    ).toBe("lineAmount");
    expect(
      validateInvoiceDraft({
        lines: [{ ...line, quantity: "1.005", unitAmount: "10" }],
        installments: "1",
        intervalMonths: "1",
        firstDue: "2027-01-01",
        notes: "",
      })["lines"],
    ).toBe("lineQuantity");
  });

  it("maps the announcement rate limit to a translated error", () => {
    expect(errorKey(new Error("NOTIFICATION_RATE_LIMITED"))).toBe(
      "errors.NOTIFICATION_RATE_LIMITED",
    );
  });
});

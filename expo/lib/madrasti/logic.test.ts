import { describe, expect, test } from "bun:test";

import {
  attendanceTotals,
  averagePercent,
  can,
  canCloseRegister,
  canIn,
  competitiveRanks,
  dayName,
  fetchAllPages,
  gradeBand,
  invoiceTotals,
  isOverdue,
  markError,
  markLetter,
  type Mark,
} from "./logic";

const mark = (status: Mark["status"], minutesLate = ""): Mark => ({
  studentId: Math.random().toString(),
  status,
  minutesLate,
});

describe("attendance", () => {
  test("totals exclude excused from the denominator", () => {
    const totals = attendanceTotals([
      mark("present"),
      mark("present"),
      mark("late", "10"),
      mark("absent"),
      mark("excused"),
      mark(null),
    ]);
    expect(totals).toMatchObject({ total: 6, marked: 5, present: 2, absent: 1, late: 1 });
    expect(totals.percent).toBe(75);
  });

  test("late needs whole minutes 1..600", () => {
    expect(markError(mark("late", ""))).toBe("minutes");
    expect(markError(mark("late", "0"))).toBe("minutes");
    expect(markError(mark("late", "601"))).toBe("minutes");
    expect(markError(mark("late", "15"))).toBeNull();
    expect(markError(mark("present"))).toBeNull();
  });

  test("register closes only when fully and validly marked", () => {
    expect(canCloseRegister([mark("present"), mark(null)])).toBe(false);
    expect(canCloseRegister([mark("present"), mark("late", "")])).toBe(false);
    expect(canCloseRegister([mark("present"), mark("excused")])).toBe(true);
    expect(canCloseRegister([])).toBe(false);
  });
});

describe("register mark letters", () => {
  test("paper كشف letters in both locales", () => {
    expect(markLetter("present", "ar")).toBe("ح");
    expect(markLetter("absent", "ar")).toBe("غ");
    expect(markLetter("late", "ar")).toBe("ت");
    expect(markLetter("excused", "ar")).toBe("ع");
    expect(markLetter("present", "en")).toBe("P");
    expect(markLetter("excused", "en")).toBe("E");
  });
});

describe("results", () => {
  test("bands follow the web thresholds", () => {
    expect(gradeBand(95)).toBe("excellent");
    expect(gradeBand(80)).toBe("veryGood");
    expect(gradeBand(70)).toBe("good");
    expect(gradeBand(60)).toBe("pass");
    expect(gradeBand(50)).toBe("weak");
    expect(gradeBand(49.9)).toBe("fail");
    expect(gradeBand(null)).toBeNull();
  });

  test("average ignores unpublished subjects", () => {
    expect(averagePercent([90, null, 80])).toBe(85);
    expect(averagePercent([null])).toBeNull();
  });

  test("average rounds to two decimals like the web", () => {
    expect(averagePercent([90.12, 80.34])).toBe(85.23);
    expect(averagePercent([33.333, 66.667])).toBe(50);
  });

  test("fetchAllPages pages past the PostgREST cap and refuses overflow", async () => {
    const all = Array.from({ length: 2500 }, (_, i) => i);
    const rows = await fetchAllPages<number>(async (from, to) => ({
      data: all.slice(from, to + 1),
      error: null,
    }));
    expect(rows).toHaveLength(2500);
    await expect(
      fetchAllPages<number>(
        async (from, to) => ({ data: all.slice(from, to + 1), error: null }),
        1000,
        1500,
      ),
    ).rejects.toThrow("safety ceiling");
  });

  test("competitive ranks share ties", () => {
    expect(competitiveRanks([90, 90, 80, null])).toEqual([1, 1, 3, null]);
  });
});

describe("invoices", () => {
  const invoice = (over: Partial<Parameters<typeof isOverdue>[0]>) => ({
    status: "issued",
    total: 1000,
    paid_total: 400,
    balance: 600,
    due_date: "2026-12-01",
    ...over,
  });

  test("overdue needs balance, past due date and a live status", () => {
    expect(isOverdue(invoice({}), "2026-12-24")).toBe(true);
    expect(isOverdue(invoice({ balance: 0 }), "2026-12-24")).toBe(false);
    expect(isOverdue(invoice({ status: "draft" }), "2026-12-24")).toBe(false);
    expect(isOverdue(invoice({ due_date: "2026-12-24" }), "2026-12-24")).toBe(false);
  });

  test("totals skip drafts and cancelled invoices", () => {
    const totals = invoiceTotals(
      [invoice({}), invoice({ status: "draft" }), invoice({ status: "cancelled" })],
      "2026-12-24",
    );
    expect(totals).toMatchObject({ count: 1, billed: 1000, collected: 400, outstanding: 600 });
    expect(totals.overdueCount).toBe(1);
  });
});

describe("permissions and days", () => {
  const rows = [
    { permission_key: "attendance.record", org_wide: false, branch_ids: ["b1"] },
    { permission_key: "finance.view", org_wide: true, branch_ids: [] },
  ];

  test("branch scope is honored", () => {
    expect(can(rows, "attendance.record")).toBe(true);
    expect(canIn(rows, "attendance.record", "b1")).toBe(true);
    expect(canIn(rows, "attendance.record", "b2")).toBe(false);
    expect(canIn(rows, "finance.view", "b2")).toBe(true);
    expect(can(rows, "grades.view")).toBe(false);
  });

  test("sunday-start week names", () => {
    expect(dayName(0, "ar")).toBe("الأحد");
    expect(dayName(6, "en")).toBe("Saturday");
  });
});

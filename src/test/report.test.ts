import { describe, expect, it } from "vitest";

import { distribution, toCsv } from "@/lib/report";

describe("report display helpers", () => {
  it("buckets percentages and ignores nulls", () => {
    const buckets = distribution([95, 90, 82, 70, 55, 20, null]);
    expect(buckets.map((bucket) => bucket.count)).toEqual([2, 1, 1, 1, 1]);
    expect(buckets[0]?.share).toBe(33);
  });

  it("escapes CSV cells and prefixes a BOM for Arabic spreadsheets", () => {
    expect(
      toCsv([
        ["الاسم", 'قال "مرحباً", ثم ذهب'],
        ["أحمد", null],
      ]),
    ).toBe('\uFEFFالاسم,"قال ""مرحباً"", ثم ذهب"\r\nأحمد,\r\n');
  });
});

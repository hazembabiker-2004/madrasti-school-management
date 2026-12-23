import { describe, expect, it } from "vitest";

import { csvFilename, distribution, toCsv } from "@/lib/report";

describe("report display helpers", () => {
  it("buckets percentages into honest bands and ignores nulls", () => {
    const buckets = distribution([95, 90, 89.5, 70, 55, 20, null]);
    expect(buckets.map((bucket) => bucket.label)).toEqual([
      "90–100",
      "80–<90",
      "65–<80",
      "50–<65",
      "0–<50",
    ]);
    expect(buckets.map((bucket) => bucket.count)).toEqual([2, 1, 1, 1, 1]);
    expect(buckets[0]?.share).toBe(33);
  });

  it("excludes NaN, infinite and out-of-range values from counts and shares", () => {
    const buckets = distribution([100, 0, Number.NaN, Number.POSITIVE_INFINITY, 101, -1, null]);
    expect(buckets.map((bucket) => bucket.count)).toEqual([1, 0, 0, 0, 1]);
    expect(buckets.map((bucket) => bucket.share)).toEqual([50, 0, 0, 0, 50]);
    expect(distribution([]).every((bucket) => bucket.count === 0 && bucket.share === 0)).toBe(true);
    expect(distribution([null, Number.NaN]).every((bucket) => bucket.share === 0)).toBe(true);
  });

  it("escapes CSV cells and prefixes a BOM for Arabic spreadsheets", () => {
    expect(
      toCsv([
        ["الاسم", 'قال "مرحباً", ثم ذهب'],
        ["أحمد", null],
      ]),
    ).toBe('\uFEFFالاسم,"قال ""مرحباً"", ثم ذهب"\r\nأحمد,\r\n');
  });

  it("neutralises spreadsheet formula injection with a safe apostrophe prefix", () => {
    const csv = toCsv([
      ["=2+2", "+2+2", "-2+2", "@SUM(A1:A9)", "|calc", "%calc"],
      ["  =cmd", "\t=cmd", "\r=cmd", '=HYPERLINK("http://evil.example")'],
      ["أحمد", -5, 90.5, Number.NaN],
    ]);
    expect(csv).toBe(
      "\uFEFF'=2+2,'+2+2,'-2+2,'@SUM(A1:A9),'|calc,'%calc\r\n" +
        '\'  =cmd,\'\t=cmd,"\'\r=cmd","\'=HYPERLINK(""http://evil.example"")"\r\n' +
        "أحمد,-5,90.5,\r\n",
    );
  });

  it("builds a contextual, filesystem-safe CSV filename", () => {
    expect(csvFilename(["madrasti-results", "الصف الأول · أ", "الفصل/الأول", "2026-12-24"])).toBe(
      "madrasti-results-الصف-الأول-·-أ-الفصل-الأول-2026-12-24.csv",
    );
    expect(csvFilename(["../..", null, ""])).toBe("madrasti-export.csv");
    expect(csvFilename(["a".repeat(200)]).length).toBeLessThanOrEqual(124);
  });
});

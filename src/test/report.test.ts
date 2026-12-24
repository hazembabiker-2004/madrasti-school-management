// Salvaged PR #20 distribution helpers: honest half-open bands, invalid
// values excluded from counts and shares, shares summing to exactly 100.
// (The PR's CSV helpers were superseded by phase 12 and are not salvaged.)
import { describe, expect, it } from "vitest";

import { distribution, isValidPercent } from "@/lib/report";

describe("report distribution", () => {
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

  it("puts band edges in the upper band and 100 in the closed top band", () => {
    const buckets = distribution([100, 90, 80, 65, 50, 49.9, 0]);
    expect(buckets.map((bucket) => bucket.count)).toEqual([2, 1, 1, 1, 2]);
  });

  it("excludes NaN, infinite and out-of-range values from counts and shares", () => {
    const buckets = distribution([100, 0, Number.NaN, Number.POSITIVE_INFINITY, 101, -1, null]);
    expect(buckets.map((bucket) => bucket.count)).toEqual([1, 0, 0, 0, 1]);
    expect(buckets.map((bucket) => bucket.share)).toEqual([50, 0, 0, 0, 50]);
    expect(distribution([]).every((bucket) => bucket.count === 0 && bucket.share === 0)).toBe(true);
    expect(distribution([null, Number.NaN]).every((bucket) => bucket.share === 0)).toBe(true);
  });

  it("shares always sum to exactly 100 (largest remainder, never 99/101)", () => {
    for (const values of [[95, 70, 20], [95, 85, 70, 55, 20, 30, 40], [91, 92, 93, 10], [100]]) {
      const shares = distribution(values).map((bucket) => bucket.share);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    }
    // Three equal bands: the spare point goes to the first largest fraction.
    expect(distribution([95, 70, 20]).map((bucket) => bucket.share)).toEqual([34, 0, 33, 0, 33]);
  });

  it("isValidPercent accepts only finite values inside 0–100", () => {
    expect(isValidPercent(0)).toBe(true);
    expect(isValidPercent(100)).toBe(true);
    expect(isValidPercent(null)).toBe(false);
    expect(isValidPercent(Number.NaN)).toBe(false);
    expect(isValidPercent(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isValidPercent(-0.1)).toBe(false);
    expect(isValidPercent(100.1)).toBe(false);
  });
});

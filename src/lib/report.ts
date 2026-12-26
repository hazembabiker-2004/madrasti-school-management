/**
 * Pure display helpers for report distribution charts (salvaged from the
 * old PR #20, narrowed to the part main still lacked: CSV export and print
 * were superseded by phase 12, so they are deliberately not reintroduced).
 */

import { isolateBidiText, stripBidiControls } from "@/lib/notifications";

/**
 * Bidi-safe print text (pentest3 #12): stored names/titles must render
 * on paper exactly as they read. Standalone lines are stripped of
 * directional controls; values concatenated into a surrounding line
 * (letterhead meta, issuer) are additionally isolate-wrapped so their
 * legitimate direction cannot reorder neighbours. Display-only.
 */
export function safePrintText(value: string): string {
  return stripBidiControls(value);
}

export function safePrintValue(value: string): string {
  return isolateBidiText(value);
}

export interface DistributionBucket {
  label: string;
  count: number;
  /** Integer share of the countable values; shares always sum to 100. */
  share: number;
}

/** A percentage is only countable when it is finite and inside 0–100. */
export function isValidPercent(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0 && value <= 100;
}

/**
 * Bucket percentages into honest half-open bands: 0–<50, 50–<65, 65–<80,
 * 80–<90 and the closed top band 90–100 (so 89.5 is never labelled "80–89").
 * Null, NaN, infinite and out-of-range values are excluded from both the
 * counts and the share denominator instead of silently skewing the chart.
 * Shares use the largest-remainder method (as in charts.tsx) so the five
 * printed shares always sum to exactly 100, never 99 or 101.
 */
export function distribution(values: Array<number | null>): DistributionBucket[] {
  const bands: Array<{ label: string; min: number; max: number }> = [
    { label: "90–100", min: 90, max: 100 },
    { label: "80–<90", min: 80, max: 90 },
    { label: "65–<80", min: 65, max: 80 },
    { label: "50–<65", min: 50, max: 65 },
    { label: "0–<50", min: 0, max: 50 },
  ];
  const present = values.filter(isValidPercent);
  const counts = bands.map(
    (band) =>
      present.filter(
        (value) => value >= band.min && (band.max === 100 ? value <= 100 : value < band.max),
      ).length,
  );
  const shares = largestRemainderShares(counts);
  return bands.map((band, i) => ({ label: band.label, count: counts[i]!, share: shares[i]! }));
}

function largestRemainderShares(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((count) => (count / total) * 100);
  const floors = exact.map((value) => Math.floor(value));
  let remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const byFraction = exact
    .map((value, i) => ({ i, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { i } of byFraction) {
    if (remainder <= 0) break;
    floors[i]! += 1;
    remainder -= 1;
  }
  return floors;
}

import * as React from "react";
import { ChartNoAxesColumn } from "lucide-react";

import { distribution, isValidPercent } from "@/lib/report";
import { cn } from "@/lib/utils";

/**
 * Report distribution kit (salvaged from the old PR #20, re-inked in the
 * «دفتر المدرسة» identity): an inline percentage bar for register rows and
 * a banded distribution sheet. CSV export and print from that PR were
 * superseded by phase 12 and are deliberately not reintroduced; the
 * generic KPI/donut/category charts already live in charts.tsx — what was
 * missing on main is exactly this: honest grade bands and a per-row bar.
 *
 * Rules baked in:
 * - Ink comes only from notebook tokens: success green, chalkboard green,
 *   sage, brass and stamp red, on the ivory sheet with its ledger margin
 *   and double rule — never bubble cards, tinted chips or a SaaS palette.
 * - Colour is never the only encoding: every band and bar repeats its
 *   count/share as real text, and the bars themselves are decorative.
 * - A missing percentage is shown as "—", never as an invented zero.
 * - RTL: bars grow from the inline-start edge; band ranges stay LTR.
 * - Animations respect reduced motion and print keeps the ink.
 */

/** Band ink, best band first: success, chalkboard, sage, brass, stamp. */
const BAND_INK = ["bg-success", "bg-primary", "bg-chart-4", "bg-brass", "bg-stamp"] as const;

function defaultFormatPercent(value: number): string {
  return `${value}%`;
}

/**
 * Accessible percentage bar for report tables and cards.
 * A finite in-range value is a real `progressbar` whose name (`label`, which
 * callers scope to the student/row) and value text match the visible
 * percentage. Null, NaN, infinite or out-of-range values render a
 * decorative empty track plus a screen-reader-only "label: —" instead of
 * an indeterminate progressbar announcing a value that does not exist.
 */
export const PercentBar = React.memo(function PercentBar({
  value,
  label,
  formatPercent = defaultFormatPercent,
  className,
}: {
  value: number | null;
  label: string;
  /** Locale formatter for the visible/announced percent (e.g. fmtPercent). */
  formatPercent?: (value: number) => string;
  className?: string;
}) {
  const valid = isValidPercent(value);
  const clamped = valid ? Math.min(100, Math.max(0, value)) : 0;
  const text = valid ? formatPercent(clamped) : "—";
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      {valid ? null : <span className="sr-only">{`${label}: —`}</span>}
      <span
        {...(valid
          ? {
              role: "progressbar",
              "aria-label": label,
              "aria-valuemin": 0,
              "aria-valuemax": 100,
              "aria-valuenow": Math.round(clamped),
              "aria-valuetext": text,
            }
          : { "aria-hidden": true })}
        className="h-2 min-w-8 flex-1 overflow-hidden rounded-[3px] border border-input/60 bg-muted/60 print:border-border"
      >
        <span
          aria-hidden
          className={cn(
            "block h-full transition-[width] duration-500 motion-reduce:transition-none [print-color-adjust:exact]",
            clamped >= 80 ? "bg-success" : clamped >= 50 ? "bg-primary" : "bg-stamp",
          )}
          style={{ width: `${clamped}%` }}
        />
      </span>
      <span aria-hidden className="shrink-0 font-semibold tabular-nums">
        {text}
      </span>
    </span>
  );
});

/**
 * Banded distribution sheet: how the countable percentages spread across
 * the five honest bands from lib/report. The bars are decorative; each
 * row's band, count and share are real text. With no countable values it
 * shows `emptyLabel` instead of five misleading all-zero bands.
 */
export const DistributionChart = React.memo(function DistributionChart({
  values,
  title,
  emptyLabel,
  formatPercent = defaultFormatPercent,
  className,
}: {
  values: Array<number | null>;
  title: string;
  emptyLabel: string;
  /** Locale formatter for each band's share. */
  formatPercent?: (value: number) => string;
  className?: string;
}) {
  const buckets = React.useMemo(() => distribution(values), [values]);
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  return (
    <section
      aria-label={title}
      className={cn("notebook-surface ledger-margin min-w-0 p-5", className)}
    >
      <div className="double-rule pb-2">
        <h3 className="font-bold">{title}</h3>
      </div>
      {total === 0 ? (
        <div
          className="mt-4 grid min-h-32 place-items-center rounded-md border border-dashed border-input/60 px-4 py-8 text-center"
          role="status"
        >
          <div className="space-y-2">
            <span className="stamp-outline mx-auto grid size-11 place-items-center text-brass">
              <ChartNoAxesColumn className="size-5" aria-hidden />
            </span>
            <p className="text-sm text-muted-foreground">{emptyLabel}</p>
          </div>
        </div>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {buckets.map((bucket, i) => (
            <li
              key={bucket.label}
              className="grid grid-cols-[4.25rem_minmax(0,1fr)_auto] items-center gap-2 text-sm sm:gap-3"
            >
              <span className="tabular-nums text-muted-foreground" dir="ltr">
                {bucket.label}
              </span>
              <span
                aria-hidden
                className="h-5 overflow-hidden rounded-[3px] border border-input/60 bg-muted/60 print:border-border"
              >
                <span
                  className={cn(
                    "block h-full transition-[width] duration-500 motion-reduce:transition-none [print-color-adjust:exact]",
                    BAND_INK[i],
                  )}
                  style={{ width: `${(bucket.count / max) * 100}%` }}
                />
              </span>
              <span className="tabular-nums">
                <span className="font-semibold">{bucket.count}</span>
                <span className="text-muted-foreground"> · {formatPercent(bucket.share)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});

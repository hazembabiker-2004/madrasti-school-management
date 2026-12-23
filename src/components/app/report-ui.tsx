import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { distribution, downloadCsv, isValidPercent } from "@/lib/report";
import { cn } from "@/lib/utils";

/**
 * Accessible percentage bar used in report tables and cards.
 * A finite value is a real `progressbar` whose name (`label`, which callers
 * scope to the student/row) and value text match the visible percentage.
 * Null, NaN, infinite or out-of-range values render a decorative empty bar
 * plus a screen-reader-only "label: —" instead of an indeterminate
 * progressbar that would announce a value that does not exist.
 */
export function PercentBar({
  value,
  label,
  className,
}: {
  value: number | null;
  label: string;
  className?: string;
}) {
  const valid = isValidPercent(value);
  const clamped = valid ? Math.min(100, Math.max(0, value)) : 0;
  const bar = (
    <span
      {...(valid
        ? {
            role: "progressbar",
            "aria-label": label,
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": Math.round(clamped),
            "aria-valuetext": `${clamped}%`,
          }
        : { "aria-hidden": true })}
      className="h-2 min-w-8 flex-1 overflow-hidden rounded-full bg-muted print:border print:border-border"
    >
      <span
        aria-hidden
        className={cn(
          "block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none",
          clamped >= 80 ? "bg-success" : clamped >= 50 ? "bg-primary" : "bg-destructive",
        )}
        style={{ width: `${clamped}%` }}
      />
    </span>
  );
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      {valid ? null : <span className="sr-only">{`${label}: —`}</span>}
      {bar}
      <span aria-hidden className="shrink-0 font-semibold tabular-nums">
        {valid ? `${clamped}%` : "—"}
      </span>
    </span>
  );
}

/**
 * Calm CSS distribution chart (OneSchool pattern, original implementation).
 * The bars are decorative; each row's band, count and share are real text.
 * With no countable values it shows `emptyLabel` instead of five misleading
 * all-zero bands.
 */
export function DistributionChart({
  values,
  title,
  emptyLabel,
}: {
  values: Array<number | null>;
  title: string;
  emptyLabel: string;
}) {
  const buckets = distribution(values);
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  return (
    <section
      aria-label={title}
      className="min-w-0 rounded-3xl border bg-card p-4 shadow-[var(--shadow-card)] print:shadow-none sm:p-5"
    >
      <h3 className="font-bold">{title}</h3>
      {total === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {buckets.map((bucket) => (
            <li
              key={bucket.label}
              className="grid grid-cols-[4.25rem_minmax(0,1fr)_auto] items-center gap-2 text-sm sm:gap-3"
            >
              <span className="tabular-nums text-muted-foreground" dir="ltr">
                {bucket.label}
              </span>
              <span aria-hidden className="h-5 overflow-hidden rounded-lg bg-muted">
                <span
                  className="block h-full rounded-lg bg-primary/85 transition-[width] duration-500 motion-reduce:transition-none"
                  style={{ width: `${(bucket.count / max) * 100}%` }}
                />
              </span>
              <span className="tabular-nums">
                {bucket.count} · {bucket.share}%
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ExportCsvButton({
  filename,
  rows,
  label,
  disabled,
}: {
  filename: string;
  rows: Array<Array<string | number | null>>;
  label: string;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      className="min-h-11 flex-1 whitespace-normal text-center leading-tight print:hidden sm:flex-none"
      onClick={() => downloadCsv(filename, rows)}
    >
      <Download className="size-4 shrink-0" aria-hidden />
      {label}
    </Button>
  );
}

import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { distribution, downloadCsv } from "@/lib/report";
import { cn } from "@/lib/utils";

/** Accessible percentage bar used in report tables and cards. */
export function PercentBar({
  value,
  label,
  className,
}: {
  value: number | null;
  label: string;
  className?: string;
}) {
  const clamped = value === null ? 0 : Math.min(100, Math.max(0, value));
  return (
    <span className={cn("flex min-w-24 items-center gap-2", className)}>
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value === null ? undefined : Math.round(clamped)}
        className="h-2 flex-1 overflow-hidden rounded-full bg-muted print:border print:border-border"
      >
        <span
          className={cn(
            "block h-full rounded-full transition-[width] duration-500",
            clamped >= 80 ? "bg-success" : clamped >= 50 ? "bg-primary" : "bg-destructive",
          )}
          style={{ width: `${clamped}%` }}
        />
      </span>
      <span className="w-12 shrink-0 font-semibold tabular-nums">
        {value === null ? "—" : `${value}%`}
      </span>
    </span>
  );
}

/** Calm CSS distribution chart (OneSchool pattern, original implementation). */
export function DistributionChart({
  values,
  title,
}: {
  values: Array<number | null>;
  title: string;
}) {
  const buckets = distribution(values);
  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  return (
    <section
      aria-label={title}
      className="rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)] print:shadow-none"
    >
      <h3 className="font-bold">{title}</h3>
      <ul className="mt-4 space-y-2.5">
        {buckets.map((bucket) => (
          <li key={bucket.label} className="flex items-center gap-3 text-sm">
            <span className="w-16 shrink-0 tabular-nums text-muted-foreground" dir="ltr">
              {bucket.label}
            </span>
            <span className="h-5 flex-1 overflow-hidden rounded-lg bg-muted">
              <span
                className="block h-full rounded-lg bg-primary/85 transition-[width] duration-500"
                style={{ width: `${(bucket.count / max) * 100}%` }}
              />
            </span>
            <span className="w-20 shrink-0 tabular-nums">
              {bucket.count} · {bucket.share}%
            </span>
          </li>
        ))}
      </ul>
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
      variant="outline"
      disabled={disabled}
      className="print:hidden"
      onClick={() => downloadCsv(filename, rows)}
    >
      <Download className="size-4" aria-hidden />
      {label}
    </Button>
  );
}

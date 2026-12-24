import * as React from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownRight, ArrowUpRight, ChartNoAxesColumn, Minus } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Progress, type ProgressTone } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

/**
 * Data-visualisation kit (design 14) — original patterns inspired by the
 * OneSchool/EduManage references: KPI cards with delta chips, sparklines,
 * donut share, category bars and semantic progress.
 *
 * Rules baked in:
 * - Colours come only from semantic design tokens (primary/success/warning/
 *   destructive/chart-3/muted); no ad-hoc palette, so themes stay coherent.
 * - Numbers are locale-formatted with tabular figures; callers pass a
 *   formatter for money/counts and a BCP-47 locale for percents.
 * - Every chart carries a text alternative: an aria-label summary on the
 *   figure plus a screen-reader-only data list, and a visible legend with
 *   values (colour is never the only encoding).
 * - Empty data renders an explicit empty state, never a blank axis.
 * - RTL: horizontal bars grow from the inline-start edge and the category
 *   axis sits on the right in Arabic; time series keep chronological order.
 * - Components are memoised and animations are disabled, so re-renders of a
 *   dashboard do not replay chart motion (and reduced-motion is respected).
 */

export type ChartTone = "primary" | "success" | "warning" | "destructive" | "info" | "muted";

export type ChartDatum = {
  label: string;
  value: number;
  tone?: ChartTone;
};

const TONE_COLOR: Record<ChartTone, string> = {
  primary: "var(--primary)",
  success: "var(--success)",
  warning: "var(--warning)",
  destructive: "var(--destructive)",
  info: "var(--chart-3)",
  muted: "var(--muted-foreground)",
};

const TONE_CHIP: Record<ChartTone, string> = {
  primary: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  warning: "bg-warning/15 text-warning-foreground dark:text-warning",
  destructive: "bg-destructive/10 text-destructive",
  info: "bg-accent text-accent-foreground",
  muted: "bg-muted text-muted-foreground",
};

const DEFAULT_TONES: ChartTone[] = [
  "primary",
  "success",
  "warning",
  "info",
  "destructive",
  "muted",
];

function toneAt(datum: ChartDatum, index: number): ChartTone {
  return datum.tone ?? DEFAULT_TONES[index % DEFAULT_TONES.length]!;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** Signed percent change; null when there is no meaningful baseline. */
function deltaPercent(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** Integer shares that always sum to exactly 100 (largest-remainder method). */
function sharePercents(values: readonly number[]): number[] {
  const total = values.reduce((sum, v) => sum + Math.max(0, v), 0);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((v) => (Math.max(0, v) / total) * 100);
  const floors = exact.map((v) => Math.floor(v));
  let remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const byFraction = exact
    .map((v, i) => ({ i, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { i } of byFraction) {
    if (remainder <= 0) break;
    floors[i]! += 1;
    remainder -= 1;
  }
  return floors;
}

function formatPercent(percent: number, locale: string, signed = false): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(percent / 100);
}

function useIsRtl(): boolean {
  const { i18n } = useTranslation();
  return i18n.dir() === "rtl";
}

function ChartEmpty({ label, className }: { label: string; className?: string | undefined }) {
  return (
    <div
      className={cn(
        "grid min-h-40 place-items-center rounded-2xl border border-dashed bg-muted/30 px-4 py-8 text-center",
        className,
      )}
      role="status"
    >
      <div className="space-y-2">
        <ChartNoAxesColumn className="mx-auto size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function SrDataList({
  data,
  formatValue,
  locale,
}: {
  data: readonly ChartDatum[];
  formatValue: (value: number) => string;
  locale: string;
}) {
  const shares = sharePercents(data.map((d) => d.value));
  return (
    <ul className="sr-only">
      {data.map((datum, i) => (
        <li key={datum.label}>
          {datum.label}: {formatValue(datum.value)} ({formatPercent(shares[i]!, locale)})
        </li>
      ))}
    </ul>
  );
}

/* ---------------------------------- KPI ---------------------------------- */

export type KpiDelta = {
  current: number;
  previous: number;
  /** Caption such as "vs last month"; supplied by the caller (i18n). */
  label: string;
  /** True when a decrease is good news (e.g. overdue amounts). */
  invert?: boolean;
};

export const KpiCard = React.memo(function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "primary",
  delta,
  sparkline,
  sparklineLabel,
  locale = "ar",
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  tone?: ChartTone;
  delta?: KpiDelta;
  sparkline?: readonly number[];
  sparklineLabel?: string;
  locale?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const change = delta ? deltaPercent(delta.current, delta.previous) : null;
  const good = change === null || change === 0 ? null : delta?.invert ? change < 0 : change > 0;
  const DeltaIcon =
    change === null || change === 0 ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <section
      className={cn("rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)]", className)}
      aria-label={label}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {Icon ? (
          <span
            className={cn("grid size-9 shrink-0 place-items-center rounded-xl", TONE_CHIP[tone])}
          >
            <Icon className="size-4.5" aria-hidden />
          </span>
        ) : null}
      </div>
      <p className="mt-2 truncate text-2xl font-bold tabular-nums" title={value}>
        {value}
      </p>
      <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
        {delta && change !== null ? (
          <>
            <span
              className={cn(
                "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                good === null ? TONE_CHIP.muted : good ? TONE_CHIP.success : TONE_CHIP.destructive,
              )}
            >
              <DeltaIcon className="size-3.5 rtl:-scale-x-100" aria-hidden />
              <span dir="ltr">{formatPercent(change, locale, true)}</span>
            </span>
            <span className="text-xs text-muted-foreground">
              <span className="sr-only">
                {change > 0
                  ? t("dataviz.increasedBy")
                  : change < 0
                    ? t("dataviz.decreasedBy")
                    : t("dataviz.unchanged")}{" "}
                {formatPercent(Math.abs(change), locale)}{" "}
              </span>
              {delta.label}
            </span>
          </>
        ) : null}
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      {sparkline && sparkline.length > 1 ? (
        <Sparkline
          values={sparkline}
          tone={tone}
          label={sparklineLabel ?? label}
          className="mt-3"
        />
      ) : null}
    </section>
  );
});

/* -------------------------------- Sparkline ------------------------------- */

export const Sparkline = React.memo(function Sparkline({
  values,
  tone = "primary",
  label,
  className,
}: {
  values: readonly number[];
  tone?: ChartTone;
  label: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const data = React.useMemo(() => values.map((value, i) => ({ i, value })), [values]);
  const config: ChartConfig = React.useMemo(
    () => ({ value: { label, color: TONE_COLOR[tone] } }),
    [label, tone],
  );
  if (values.length < 2) return <ChartEmpty label={t("dataviz.empty")} className={className} />;
  const first = values[0]!;
  const last = values[values.length - 1]!;
  return (
    <figure
      className={className}
      role="img"
      aria-label={`${label}: ${t("dataviz.fromTo", { from: first, to: last })}`}
    >
      <ChartContainer config={config} className="aspect-auto h-12 w-full" dir="ltr">
        <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <Area
            dataKey="value"
            type="monotone"
            stroke="var(--color-value)"
            strokeWidth={2}
            fill="var(--color-value)"
            fillOpacity={0.14}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    </figure>
  );
});

/* ---------------------------------- Donut --------------------------------- */

export const DonutChart = React.memo(function DonutChart({
  title,
  description,
  data,
  formatValue,
  centerLabel,
  centerValue,
  locale = "ar",
  className,
}: {
  title: string;
  description?: string;
  data: readonly ChartDatum[];
  formatValue: (value: number) => string;
  centerLabel?: string;
  centerValue?: string | undefined;
  locale?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const positive = React.useMemo(() => data.filter((d) => d.value > 0), [data]);
  const shares = sharePercents(data.map((d) => d.value));
  const config: ChartConfig = React.useMemo(
    () =>
      Object.fromEntries(
        data.map((d, i) => [d.label, { label: d.label, color: TONE_COLOR[toneAt(d, i)] }]),
      ),
    [data],
  );
  return (
    <section
      className={cn("rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)]", className)}
      aria-label={title}
    >
      <h3 className="font-bold">{title}</h3>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      {positive.length === 0 ? (
        <ChartEmpty label={t("dataviz.empty")} className="mt-4" />
      ) : (
        <>
          <figure role="img" aria-label={title} className="relative mx-auto mt-2 max-w-64">
            <ChartContainer config={config} className="aspect-square w-full">
              <PieChart>
                <ChartTooltip
                  content={<ChartTooltipContent hideLabel valueFormatter={formatValue} />}
                />
                <Pie
                  data={[...positive]}
                  dataKey="value"
                  nameKey="label"
                  innerRadius="64%"
                  outerRadius="92%"
                  paddingAngle={2}
                  cornerRadius={6}
                  stroke="var(--card)"
                  strokeWidth={2}
                  isAnimationActive={false}
                >
                  {positive.map((datum) => (
                    <Cell key={datum.label} fill={TONE_COLOR[toneAt(datum, data.indexOf(datum))]} />
                  ))}
                </Pie>
              </PieChart>
            </ChartContainer>
            {centerValue ? (
              <div className="pointer-events-none absolute inset-0 grid place-items-center">
                <div className="text-center">
                  <p className="text-lg font-bold tabular-nums">{centerValue}</p>
                  {centerLabel ? (
                    <p className="text-xs text-muted-foreground">{centerLabel}</p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </figure>
          <ul className="mt-3 space-y-2 text-sm">
            {data.map((datum, i) => (
              <li key={datum.label} className="flex items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-[3px]"
                  style={{ backgroundColor: TONE_COLOR[toneAt(datum, i)] }}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate">{datum.label}</span>
                <span className="font-semibold tabular-nums">{formatValue(datum.value)}</span>
                <span className="w-12 text-end text-muted-foreground tabular-nums">
                  {formatPercent(shares[i]!, locale)}
                </span>
              </li>
            ))}
          </ul>
          <SrDataList data={data} formatValue={formatValue} locale={locale} />
        </>
      )}
    </section>
  );
});

/* ------------------------------- Category bars ---------------------------- */

export const CategoryBars = React.memo(function CategoryBars({
  title,
  description,
  data,
  formatValue,
  locale = "ar",
  className,
}: {
  title: string;
  description?: string;
  data: readonly ChartDatum[];
  formatValue: (value: number) => string;
  locale?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const rtl = useIsRtl();
  const config: ChartConfig = React.useMemo(
    () => ({ value: { label: title, color: "var(--primary)" } }),
    [title],
  );
  const hasData = data.some((d) => d.value > 0);
  return (
    <section
      className={cn("rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)]", className)}
      aria-label={title}
    >
      <h3 className="font-bold">{title}</h3>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      {!hasData ? (
        <ChartEmpty label={t("dataviz.empty")} className="mt-4" />
      ) : (
        <>
          <figure role="img" aria-label={title} className="mt-2">
            <ChartContainer
              config={config}
              className="aspect-auto w-full"
              style={{ height: Math.max(160, data.length * 44) }}
            >
              <BarChart
                data={[...data]}
                layout="vertical"
                margin={{ top: 4, right: 8, bottom: 4, left: 8 }}
              >
                <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  reversed={rtl}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(value: number) => formatValue(value)}
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  orientation={rtl ? "right" : "left"}
                  tickLine={false}
                  axisLine={false}
                  width={96}
                />
                <ChartTooltip
                  cursor={{ fill: "var(--muted)", fillOpacity: 0.5 }}
                  content={<ChartTooltipContent hideLabel valueFormatter={formatValue} />}
                />
                <Bar dataKey="value" radius={6} barSize={18} isAnimationActive={false}>
                  {data.map((datum, i) => (
                    <Cell key={datum.label} fill={TONE_COLOR[toneAt(datum, i)]} />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </figure>
          <SrDataList data={data} formatValue={formatValue} locale={locale} />
        </>
      )}
    </section>
  );
});

/* ----------------------------- Semantic progress -------------------------- */

export const SemanticProgress = React.memo(function SemanticProgress({
  label,
  percent,
  valueText,
  tone,
  hint,
  className,
}: {
  label: string;
  /** 0..100; clamped. */
  percent: number;
  /** Visible value, e.g. a locale-formatted percent or "12 / 30". */
  valueText: string;
  /** Defaults to a threshold scale: <40 destructive, <75 warning, else success. */
  tone?: ProgressTone;
  hint?: string;
  className?: string;
}) {
  const clamped = clampPercent(percent);
  const resolvedTone: ProgressTone =
    tone ?? (clamped >= 75 ? "success" : clamped >= 40 ? "warning" : "destructive");
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="font-semibold tabular-nums">{valueText}</span>
      </div>
      <Progress value={clamped} tone={resolvedTone} size="lg" aria-label={label} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
});

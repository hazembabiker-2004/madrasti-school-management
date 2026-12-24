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
 * Data-visualisation kit (salvaged from PR #59 / design14, re-inked in the
 * «دفتر المدرسة» identity): KPI entries with a stamped delta and a ruled
 * sparkline, donut share, category bars and semantic progress — a register
 * sheet with its margin line and double rule, never bubble cards, tinted
 * icon chips or a SaaS palette.
 *
 * Rules baked in:
 * - Ink comes only from notebook tokens: chalkboard green, brass, stamp
 *   red, sage and muted ink (the --chart-* series). Warning is brass ink;
 *   the pale --warning ground is never used as a fill or text colour, and
 *   "info" is sage, not the stamp red that --chart-3 now carries. Dark is
 *   night ink and print forces the light tokens, so every surface follows.
 * - Numbers are locale-formatted with tabular figures and Latin digits in
 *   Arabic (ar-SD-u-nu-latn, like the rest of the register); callers pass a
 *   formatter for money/counts and a locale for percents.
 * - A delta is shown only against a real previous period supplied by the
 *   caller: no baseline (absent, zero or non-finite) renders no delta at
 *   all — never an invented comparison.
 * - Every chart carries a text alternative: the figure is labelled for
 *   screen readers and a visible legend/list repeats every value and share
 *   (colour is never the only encoding). Empty data renders an explicit
 *   empty state, never a blank axis.
 * - RTL: horizontal bars grow from the inline-start edge and the category
 *   axis sits on the right in Arabic; time series keep chronological order.
 * - Components are memoised and animations are disabled, so re-renders of a
 *   dashboard do not replay chart motion (reduced-motion is respected).
 */

export type ChartTone = "primary" | "success" | "warning" | "destructive" | "info" | "muted";

export type ChartDatum = {
  label: string;
  value: number;
  tone?: ChartTone;
};

/** Register ink series: green, success green, brass, stamp, sage, muted. */
const TONE_COLOR: Record<ChartTone, string> = {
  primary: "var(--chart-1)",
  success: "var(--success)",
  warning: "var(--chart-2)",
  destructive: "var(--chart-3)",
  info: "var(--chart-4)",
  muted: "var(--muted-foreground)",
};

/** The same inks as text (stamp outlines, delta stamps). */
const TONE_INK: Record<ChartTone, string> = {
  primary: "text-primary",
  success: "text-success",
  warning: "text-brass",
  destructive: "text-stamp",
  info: "text-chart-4",
  muted: "text-muted-foreground",
};

const DEFAULT_TONES: ChartTone[] = [
  "primary",
  "warning",
  "destructive",
  "info",
  "success",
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
  const resolved = locale === "ar" ? "ar-SD-u-nu-latn" : locale === "en" ? "en-GB" : locale;
  return new Intl.NumberFormat(resolved, {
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
        "grid min-h-40 place-items-center rounded-md border border-dashed border-input/60 px-4 py-8 text-center",
        className,
      )}
      role="status"
    >
      <div className="space-y-2">
        <span className="stamp-outline mx-auto grid size-11 place-items-center text-brass">
          <ChartNoAxesColumn className="size-5" aria-hidden />
        </span>
        <p className="text-sm text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function ChartHeading({ title, description }: { title: string; description?: string | undefined }) {
  return (
    <div className="double-rule pb-2">
      <h3 className="font-bold">{title}</h3>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
    </div>
  );
}

function DataList({
  data,
  formatValue,
  locale,
  shares,
}: {
  data: readonly ChartDatum[];
  formatValue: (value: number) => string;
  locale: string;
  shares?: readonly number[] | undefined;
}) {
  return (
    <ul className="mt-3 space-y-2 text-sm">
      {data.map((datum, i) => (
        <li key={datum.label} className="flex items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-[3px] [print-color-adjust:exact]"
            style={{ backgroundColor: TONE_COLOR[toneAt(datum, i)] }}
            aria-hidden
          />
          <span className="min-w-0 flex-1 truncate">{datum.label}</span>
          <span className="font-semibold tabular-nums">{formatValue(datum.value)}</span>
          {shares ? (
            <span className="w-12 text-end text-muted-foreground tabular-nums">
              {formatPercent(shares[i]!, locale)}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/* ---------------------------------- KPI ---------------------------------- */

export type KpiDelta = {
  current: number;
  /**
   * The real previous period's value. Callers must omit the whole delta
   * when no previous period exists; a zero/non-finite baseline also hides it.
   */
  previous: number;
  /** Caption such as "this month vs last month"; supplied by the caller (i18n). */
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
  sparklineFormatValue,
  locale = "ar",
  surface = "sheet",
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
  sparklineFormatValue?: (value: number) => string;
  locale?: string;
  /** "sheet" stands alone; "cell" sits inside a shared ledger sheet. */
  surface?: "sheet" | "cell";
  className?: string;
}) {
  const { t } = useTranslation();
  const change = delta ? deltaPercent(delta.current, delta.previous) : null;
  const good = change === null || change === 0 ? null : delta?.invert ? change < 0 : change > 0;
  const DeltaIcon =
    change === null || change === 0 ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <section
      className={cn(
        surface === "sheet" ? "notebook-surface ledger-margin p-5" : "px-5 py-4",
        className,
      )}
      aria-label={label}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        {Icon ? (
          <span
            className={cn("stamp-outline grid size-9 shrink-0 place-items-center", TONE_INK[tone])}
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
                "stamp-outline inline-flex items-center gap-0.5 px-2 py-0.5 text-xs font-bold tabular-nums [print-color-adjust:exact]",
                good === null ? TONE_INK.muted : good ? TONE_INK.success : TONE_INK.destructive,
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
          formatValue={sparklineFormatValue}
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
  formatValue,
  className,
}: {
  values: readonly number[];
  tone?: ChartTone;
  label: string;
  formatValue?: ((value: number) => string) | undefined;
  className?: string;
}) {
  const { t } = useTranslation();
  const data = React.useMemo(() => values.map((value, i) => ({ i, value })), [values]);
  const config: ChartConfig = React.useMemo(
    () => ({ value: { label, color: TONE_COLOR[tone] } }),
    [label, tone],
  );
  if (values.length < 2) return <ChartEmpty label={t("dataviz.empty")} className={className} />;
  const format = formatValue ?? ((value: number) => String(value));
  const first = values[0]!;
  const last = values[values.length - 1]!;
  return (
    <figure
      className={cn("[print-color-adjust:exact]", className)}
      role="img"
      aria-label={`${label}: ${t("dataviz.fromTo", { from: format(first), to: format(last) })}`}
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
    <section className={cn("notebook-surface ledger-margin p-5", className)} aria-label={title}>
      <ChartHeading title={title} description={description} />
      {positive.length === 0 ? (
        <ChartEmpty label={t("dataviz.empty")} className="mt-4" />
      ) : (
        <>
          <figure
            role="img"
            aria-label={title}
            className="relative mx-auto mt-2 max-w-64 [print-color-adjust:exact]"
          >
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
                  cornerRadius={3}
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
          <DataList data={data} formatValue={formatValue} locale={locale} shares={shares} />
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
    () => ({ value: { label: title, color: "var(--chart-1)" } }),
    [title],
  );
  const hasData = data.some((d) => d.value > 0);
  return (
    <section className={cn("notebook-surface ledger-margin p-5", className)} aria-label={title}>
      <ChartHeading title={title} description={description} />
      {!hasData ? (
        <ChartEmpty label={t("dataviz.empty")} className="mt-4" />
      ) : (
        <>
          <figure role="img" aria-label={title} className="mt-2 [print-color-adjust:exact]">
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
                <Bar dataKey="value" radius={3} barSize={18} isAnimationActive={false}>
                  {data.map((datum, i) => (
                    <Cell key={datum.label} fill={TONE_COLOR[toneAt(datum, i)]} />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </figure>
          <DataList data={data} formatValue={formatValue} locale={locale} />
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
  /** Defaults to a threshold scale: <40 stamp, <75 brass, else success. */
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

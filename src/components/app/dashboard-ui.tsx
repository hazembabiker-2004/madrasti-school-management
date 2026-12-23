import { Link } from "@tanstack/react-router";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  CircleCheck,
  Minus,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { initials } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

/**
 * Shared dashboard building blocks for the platform, organization and home
 * surfaces: calm white panels on a pale ground, generous whitespace, one
 * restrained accent, semantic status colour only where it means something.
 * Original Madrasti components — layout patterns, not copied artwork.
 */

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section
      className={cn("rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6", className)}
    >
      {children}
    </section>
  );
}

export function PanelHeader({
  icon: Icon,
  title,
  hint,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        {Icon ? (
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground">
            <Icon className="size-4" aria-hidden />
          </span>
        ) : null}
        <div className="min-w-0">
          <h2 className="font-bold leading-6">{title}</h2>
          {hint ? <p className="mt-0.5 text-sm leading-6 text-muted-foreground">{hint}</p> : null}
        </div>
      </div>
      {action}
    </div>
  );
}

/**
 * Signed percentage chip. `invert` flips the colour meaning for metrics
 * where down is good (suspensions, expiries) without flipping the arrow.
 */
export function DeltaChip({
  value,
  label,
  invert = false,
}: {
  value: number | null;
  label: string;
  invert?: boolean;
}) {
  const { i18n } = useTranslation();
  if (value === null) return null;
  const rounded = Math.round(value * 10) / 10;
  const direction = rounded > 0 ? "up" : rounded < 0 ? "down" : "flat";
  const good = direction === "flat" ? null : (direction === "up") !== invert;
  const Icon = direction === "up" ? ArrowUpRight : direction === "down" ? ArrowDownRight : Minus;
  const formatted = new Intl.NumberFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
    maximumFractionDigits: 1,
  }).format(Math.abs(rounded));
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        good === true && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
        good === false && "bg-destructive/10 text-destructive",
        good === null && "bg-muted text-muted-foreground",
      )}
      title={label}
    >
      <Icon className="size-3.5 rtl:-scale-x-100" aria-hidden />
      <span dir="ltr">
        {direction === "down" ? "−" : direction === "up" ? "+" : ""}
        {formatted}
        {i18n.language === "ar" ? "٪" : "%"}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Thin proportion bar used under KPI values (active share, coverage…). */
export function ShareBar({
  percent,
  tone,
  label,
}: {
  percent: number;
  tone?: "warning" | "destructive" | undefined;
  label: string;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div
      className="h-1.5 overflow-hidden rounded-full bg-muted"
      role="img"
      aria-label={label}
      title={label}
    >
      <div
        className={cn(
          "h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none",
          tone === "warning" && "bg-warning",
          tone === "destructive" && "bg-destructive",
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export type AttentionItem = {
  key: string;
  text: string;
  to: string;
  action: string;
  tone?: "warning" | "destructive" | undefined;
};

/** "Needs attention" queue; renders a calm all-clear state when empty. */
export function AttentionQueue({
  title,
  items,
  allClearTitle,
  allClearHint,
}: {
  title: string;
  items: AttentionItem[];
  allClearTitle: string;
  allClearHint: string;
}) {
  return (
    <Panel className={cn(items.length > 0 && "border-warning/40")}>
      <PanelHeader icon={TriangleAlert} title={title} />
      {items.length === 0 ? (
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
            <CircleCheck className="size-5" aria-hidden />
          </span>
          <div>
            <p className="font-semibold">{allClearTitle}</p>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{allClearHint}</p>
          </div>
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.key}
              className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/50 px-4 py-3"
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full bg-warning",
                  item.tone === "destructive" && "bg-destructive",
                )}
                aria-hidden
              />
              <p className="min-w-0 flex-1 text-sm leading-6">{item.text}</p>
              <Button
                asChild
                size="sm"
                variant="outline"
                className="ms-auto min-h-11 shrink-0 bg-card px-4"
              >
                <Link to={item.to} aria-label={`${item.action}: ${item.text}`}>
                  {item.action}
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export type QuickAction = {
  key: string;
  icon: LucideIcon;
  label: string;
  hint?: string;
  to: string;
  onClick?: () => void;
  primary?: boolean;
};

/** Comfortable action tiles instead of a row of identical outline buttons. */
export function QuickActions({ title, actions }: { title: string; actions: QuickAction[] }) {
  if (actions.length === 0) return null;
  return (
    <Panel>
      <PanelHeader title={title} />
      <ul className="grid gap-3 sm:grid-cols-2">
        {actions.map((action) => (
          <li key={action.key}>
            <Link
              to={action.to}
              onClick={action.onClick}
              className={cn(
                "group flex h-full items-start gap-3 rounded-2xl border bg-background p-4 transition-all",
                "hover:-translate-y-0.5 hover:shadow-[var(--shadow-card)] motion-reduce:transition-none motion-reduce:hover:translate-y-0",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                action.primary && "border-primary/40 bg-primary/5",
              )}
            >
              <span
                className={cn(
                  "grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground",
                  action.primary && "bg-primary text-primary-foreground",
                )}
              >
                <action.icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold leading-6">{action.label}</span>
                {action.hint ? (
                  <span className="mt-0.5 block text-sm leading-6 text-muted-foreground">
                    {action.hint}
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export type UpcomingRow = {
  key: string;
  title: string;
  subtitle?: string;
  /** Visible status chip (e.g. subscription status) so states like past-due are never hidden. */
  badge?: string | undefined;
  badgeTone?: "warning" | "destructive" | undefined;
  dateLabel: string;
  daysLabel: string;
  urgent?: boolean;
  to?: string;
  params?: Record<string, string>;
};

/** Date-led list for real upcoming deadlines (renewals, expiries). */
export function UpcomingList({
  title,
  hint,
  rows,
  emptyTitle,
  emptyHint,
}: {
  title: string;
  hint?: string;
  rows: UpcomingRow[];
  emptyTitle: string;
  emptyHint: string;
}) {
  return (
    <Panel>
      <PanelHeader icon={CalendarClock} title={title} {...(hint ? { hint } : {})} />
      {rows.length === 0 ? (
        <div>
          <p className="font-semibold">{emptyTitle}</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{emptyHint}</p>
        </div>
      ) : (
        <ul className="divide-y">
          {rows.map((row) => {
            const body = (
              <>
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-sm font-bold text-accent-foreground">
                  {initials(row.title)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold leading-6">{row.title}</span>
                  {row.subtitle ? (
                    <span className="block truncate text-sm text-muted-foreground">
                      {row.subtitle}
                    </span>
                  ) : null}
                  {row.badge ? (
                    <span
                      className={cn(
                        "mt-1 inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground",
                        row.badgeTone === "warning" && "bg-warning/15 text-warning-text",
                        row.badgeTone === "destructive" && "bg-destructive/10 text-destructive",
                      )}
                    >
                      {row.badge}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-end">
                  <span className="block text-sm font-semibold tabular-nums">{row.dateLabel}</span>
                  <span
                    className={cn(
                      "block text-xs tabular-nums text-muted-foreground",
                      row.urgent && "font-semibold text-warning-text",
                    )}
                  >
                    {row.daysLabel}
                  </span>
                </span>
              </>
            );
            return (
              <li key={row.key}>
                {row.to ? (
                  <Link
                    to={row.to}
                    {...(row.params ? { params: row.params } : {})}
                    className="flex items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 px-2 py-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/**
 * Accessible monthly bar chart: gridlines, value labels, the latest bar in
 * full accent and earlier bars muted, average called out in the footer.
 * Time flows left→right even in RTL, matching how growth is read.
 */
export function MiniBars({
  points,
  averageLabel,
  formatValue,
}: {
  points: { label: string; count: number }[];
  averageLabel: string;
  formatValue: (value: number) => string;
}) {
  const max = Math.max(1, ...points.map((p) => p.count));
  const average =
    points.length === 0 ? 0 : points.reduce((sum, p) => sum + p.count, 0) / points.length;
  return (
    <div>
      <div className="relative" dir="ltr">
        <div
          className="pointer-events-none absolute inset-x-0 top-6 bottom-8 flex flex-col justify-between"
          aria-hidden
        >
          {[0, 1, 2].map((line) => (
            <div key={line} className="border-t border-dashed border-border/70" />
          ))}
        </div>
        <div className="relative flex h-44 items-end gap-2 sm:gap-3">
          {points.map((point, index) => {
            const isLast = index === points.length - 1;
            return (
              <div key={point.label} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                <span
                  className={cn(
                    "text-xs font-semibold tabular-nums",
                    !isLast && "text-muted-foreground",
                  )}
                >
                  {formatValue(point.count)}
                </span>
                <div
                  className={cn(
                    "w-full max-w-12 rounded-t-xl transition-[height] duration-500 motion-reduce:transition-none",
                    isLast ? "bg-primary" : "bg-primary/35",
                  )}
                  style={{ height: `${Math.max(4, (point.count / max) * 104)}px` }}
                  role="img"
                  aria-label={`${point.label}: ${point.count}`}
                  title={`${point.label}: ${point.count}`}
                />
                <span className="max-w-full truncate text-[11px] text-muted-foreground">
                  {point.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p className="mt-4 border-t pt-3 text-sm text-muted-foreground">
        {averageLabel}{" "}
        <span className="font-semibold tabular-nums text-foreground">
          {formatValue(Math.round(average * 10) / 10)}
        </span>
      </p>
    </div>
  );
}

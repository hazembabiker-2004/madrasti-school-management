import { Link } from "@tanstack/react-router";
import { CalendarClock, CircleCheck, TriangleAlert, Zap, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Squiggle } from "@/components/app/notebook";
import { pastelClass, pastelFor } from "@/components/app/notebook-pastel";
import { Button } from "@/components/ui/button";
import { initials } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

/**
 * Dashboard building blocks for the platform, organization and home
 * surfaces, salvaged from PR #16 and re-inked in the «دفتر المدرسة»
 * identity: a ruled sheet with its margin line, stamp-outline marks and
 * brass/stamp ink only where a state means something — never bubble
 * cards, tinted icon chips or a SaaS palette. The delta stamp and the
 * proportion bar of the original already live in charts.tsx (KpiCard,
 * SemanticProgress), so they are deliberately not duplicated here.
 *
 * Every row is derived by the caller from rows it already loaded: an
 * empty attention queue renders an explicit all-clear entry, and an
 * empty upcoming list renders its empty note — nothing is invented.
 */

function Panel({
  icon: Icon,
  title,
  hint,
  margin = false,
  iconInk = "text-primary",
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint?: string | undefined;
  /** Ledger margin line, for a sheet that asks for attention. */
  margin?: boolean;
  /** Stamp ink for the section mark; brass when the sheet warns. */
  iconInk?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("notebook-surface p-5", margin && "ledger-margin")}>
      <h2 className="flex items-center gap-3 text-xl font-bold leading-7">
        <span
          className={cn(
            "stamp-outline grid size-9 shrink-0 place-items-center",
            iconInk,
            iconInk === "text-brass" ? "bg-chip-amber" : "bg-chip-green",
          )}
        >
          <Icon className="size-4" aria-hidden />
        </span>
        <span>
          {title}
          <Squiggle className="mt-0.5 block w-16" />
        </span>
      </h2>
      {hint ? <p className="mt-1 text-sm leading-6 text-muted-foreground">{hint}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export type AttentionItem = {
  key: string;
  text: string;
  to: string;
  action: string;
  tone?: "warning" | "destructive" | undefined;
};

/**
 * "Needs attention" queue as ruled register entries; a calm all-clear
 * entry when empty, so a healthy surface says so instead of vanishing.
 */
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
    <Panel
      icon={TriangleAlert}
      title={title}
      margin={items.length > 0}
      iconInk={items.length > 0 ? "text-brass" : "text-primary"}
    >
      {items.length === 0 ? (
        <div className="flex items-start gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-chip-green text-primary">
            <CircleCheck className="size-5" aria-hidden />
          </span>
          <div>
            <p className="font-semibold">{allClearTitle}</p>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{allClearHint}</p>
          </div>
        </div>
      ) : (
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.key} className="flex flex-wrap items-center gap-3 py-3 first:pt-0">
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full bg-brass",
                  item.tone === "destructive" && "bg-stamp",
                )}
                aria-hidden
              />
              <p className="min-w-0 flex-1 text-sm leading-6">{item.text}</p>
              <Button asChild size="sm" variant="outline" className="ms-auto min-h-11 shrink-0">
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
  hint?: string | undefined;
  to: string;
  onClick?: (() => void) | undefined;
  primary?: boolean | undefined;
};

/**
 * Action entries instead of a row of identical outline buttons: each is
 * a ruled tile with its stamp mark, the primary one carrying the ledger
 * margin line. Renders nothing when the caller has no action to offer.
 */
export function QuickActions({ title, actions }: { title: string; actions: QuickAction[] }) {
  if (actions.length === 0) return null;
  return (
    <Panel icon={Zap} title={title}>
      <ul className="grid gap-3 sm:grid-cols-2">
        {actions.map((action) => (
          <li key={action.key}>
            <Link
              to={action.to}
              onClick={action.onClick}
              className={cn(
                "flex h-full min-h-11 items-start gap-3 rounded-xl border border-border-green bg-card p-4",
                "transition-colors hover:border-primary/50 hover:text-primary",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                action.primary && "ledger-margin border-primary/40",
              )}
            >
              <span
                className={cn(
                  "grid size-12 shrink-0 place-items-center rounded-[14px]",
                  action.primary
                    ? "bg-primary text-primary-foreground"
                    : pastelClass(pastelFor(action.key)),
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
  subtitle?: string | undefined;
  /** Visible status stamp (e.g. subscription status) so states like past-due are never hidden. */
  badge?: string | undefined;
  badgeTone?: "warning" | "destructive" | undefined;
  dateLabel: string;
  daysLabel: string;
  urgent?: boolean | undefined;
  to?: string | undefined;
  params?: Record<string, string> | undefined;
};

/** Date-led register list for real upcoming deadlines (renewals, expiries). */
export function UpcomingList({
  title,
  hint,
  rows,
  emptyTitle,
  emptyHint,
}: {
  title: string;
  hint?: string | undefined;
  rows: UpcomingRow[];
  emptyTitle: string;
  emptyHint: string;
}) {
  return (
    <Panel icon={CalendarClock} title={title} hint={hint}>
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
                <span
                  className={cn(
                    "grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold",
                    pastelClass(pastelFor(row.title)),
                  )}
                  aria-hidden
                >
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
                        "mt-1 inline-flex rounded-full bg-chip-sand px-2.5 py-1 text-xs font-semibold text-chip-sand-foreground",
                        row.badgeTone === "warning" && "text-brass",
                        row.badgeTone === "destructive" && "text-stamp",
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
                      row.urgent && "font-semibold text-stamp",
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
                    className="flex min-h-11 items-center gap-3 rounded-md px-2 py-3 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

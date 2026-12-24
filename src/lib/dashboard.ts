import { daysUntil } from "@/lib/phase5";

/**
 * Display-only derivations for the dashboard surfaces (platform,
 * organization, home), salvaged from PR #16 and adapted to the current
 * tree. Pure functions over data the pages already load — no business
 * rules live here; the database remains the authority for every number,
 * and nothing here invents a comparison, a deadline or an event that the
 * loaded rows do not contain.
 */

/**
 * Signed percent change from `previous` to `current`; null when there is
 * no meaningful baseline (absent, zero or non-finite), so callers render
 * no delta at all instead of an invented one. This is the single
 * implementation shared by the KPI stamp in charts.tsx and the growth
 * caption on the platform home.
 */
export function deltaPercent(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** Last point vs the point before it, for monthly growth series. */
export function seriesDelta(points: readonly { count: number }[]): number | null {
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  const before = points[points.length - 2];
  if (!last || !before) return null;
  return deltaPercent(last.count, before.count);
}

/** 0–100 share of `part` within `total`, clamped; 0 when total is empty. */
export function sharePercent(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, (part / total) * 100));
}

/**
 * Locale percent with Latin digits in Arabic, like the rest of the
 * register (ar-SD-u-nu-latn). `signed` keeps the +/− of a delta.
 */
export function formatPercent(percent: number, locale: string, signed = false): string {
  const resolved = locale === "ar" ? "ar-SD-u-nu-latn" : locale === "en" ? "en-GB" : locale;
  return new Intl.NumberFormat(resolved, {
    style: "percent",
    maximumFractionDigits: 1,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(percent / 100);
}

export type UpcomingItem<T> = { item: T; days: number };

/**
 * Soonest upcoming deadlines first. Past dates are dropped; rows without
 * a parseable date are dropped too, so the queue never invents an event.
 * Day counting reuses the subscription `daysUntil` (UTC calendar days),
 * so a period end reads the same here as on the subscription page.
 */
export function upcoming<T>(
  items: readonly T[],
  dateOf: (item: T) => string | null | undefined,
  limit = 5,
  today: Date = new Date(),
): UpcomingItem<T>[] {
  const dated = items.flatMap((item) => {
    const value = dateOf(item);
    if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return [];
    const days = daysUntil(value.slice(0, 10), today);
    return Number.isFinite(days) && days >= 0 ? [{ item, days }] : [];
  });
  return dated.sort((a, b) => a.days - b.days).slice(0, Math.max(0, limit));
}

/** Most recently created rows first, for honest "latest additions" lists. */
export function latest<T>(
  items: readonly T[],
  dateOf: (item: T) => string | null | undefined,
  limit = 5,
): T[] {
  const stamp = (item: T) => {
    const value = dateOf(item);
    const time = value ? new Date(value).getTime() : Number.NaN;
    return Number.isNaN(time) ? 0 : time;
  };
  return [...items].sort((a, b) => stamp(b) - stamp(a)).slice(0, Math.max(0, limit));
}

/** One or two display initials for register tiles (Arabic or Latin names). */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "؟";
  const first = [...(words[0] ?? "")][0] ?? "";
  const second = words.length > 1 ? ([...(words[1] ?? "")][0] ?? "") : "";
  return (first + second).toUpperCase();
}

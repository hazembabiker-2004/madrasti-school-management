/**
 * Display-only derivations for dashboard surfaces (platform, organization,
 * home). Pure functions over data the pages already load — no business
 * rules live here; the database remains the authority for every number.
 */

/** Percentage change from `previous` to `current`; null when not meaningful. */
export function deltaPercent(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous === 0) return current === 0 ? 0 : null;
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

/** Whole days from `now` until `iso` (negative when already past). */
export function daysUntil(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return null;
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(target) - startOfDay(now)) / 86_400_000);
}

export type UpcomingItem<T> = { item: T; days: number };

/**
 * Soonest upcoming deadlines first. Past dates are dropped; items without a
 * parseable date are dropped too, so the queue never invents an event.
 */
export function upcoming<T>(
  items: readonly T[],
  dateOf: (item: T) => string | null | undefined,
  limit = 5,
  now: Date = new Date(),
): UpcomingItem<T>[] {
  return items
    .map((item) => ({ item, days: daysUntil(dateOf(item), now) }))
    .filter((entry): entry is UpcomingItem<T> => entry.days !== null && entry.days >= 0)
    .sort((a, b) => a.days - b.days)
    .slice(0, Math.max(0, limit));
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

/** One or two display initials for avatar tiles (Arabic or Latin names). */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "؟";
  const first = [...(words[0] ?? "")][0] ?? "";
  const second = words.length > 1 ? ([...(words[1] ?? "")][0] ?? "") : "";
  return (first + second).toUpperCase();
}

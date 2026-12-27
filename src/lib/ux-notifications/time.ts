// Wall-clock helpers in the school's time zone, built on Intl so no
// date library is needed. All instants in/out are real Dates; only the
// interpretation of "07:00" and "21:00-06:30" is local.

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number };

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatterCache.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, cached);
  }
  return cached;
}

export function localParts(date: Date, timeZone: string): LocalParts {
  const parts = formatter(timeZone).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
  };
}

/** Minutes since local midnight. */
export function localMinutes(date: Date, timeZone: string): number {
  const p = localParts(date, timeZone);
  return p.hour * 60 + p.minute;
}

function clockMinutes(clock: string): number {
  const [h = "0", m = "0"] = clock.split(":");
  return Number(h) * 60 + Number(m);
}

/**
 * The UTC instant of a local wall time on a local date. Iterates the
 * zone offset twice, which converges even across DST transitions for
 * the (non-ambiguous, non-gap) school hours this module schedules.
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  clock: string,
  timeZone: string,
): Date {
  const minutes = clockMinutes(clock);
  const targetAsUtc = Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60);
  let guess = targetAsUtc;
  for (let i = 0; i < 3; i += 1) {
    const p = localParts(new Date(guess), timeZone);
    const seenAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const next = guess + (targetAsUtc - seenAsUtc);
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

function addLocalDays(
  parts: LocalParts,
  days: number,
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Next instant at/after `from` whose local time is one of `clocks`. */
export function nextClockInstant(from: Date, clocks: readonly string[], timeZone: string): Date {
  const parts = localParts(from, timeZone);
  let best: Date | null = null;
  for (const dayOffset of [0, 1]) {
    const date = addLocalDays(parts, dayOffset);
    for (const clock of clocks) {
      const instant = zonedTimeToUtc(date.year, date.month, date.day, clock, timeZone);
      if (instant.getTime() >= from.getTime() && (!best || instant < best)) best = instant;
    }
  }
  // clocks is non-empty by settings resolution, and tomorrow always has
  // a slot, so best is always set.
  return best ?? from;
}

/** Most recent instant at/before `from` whose local time is one of `clocks`. */
export function previousClockInstant(
  from: Date,
  clocks: readonly string[],
  timeZone: string,
): Date | null {
  const parts = localParts(from, timeZone);
  let best: Date | null = null;
  for (const dayOffset of [0, -1]) {
    const date = addLocalDays(parts, dayOffset);
    for (const clock of clocks) {
      const instant = zonedTimeToUtc(date.year, date.month, date.day, clock, timeZone);
      if (instant.getTime() <= from.getTime() && (!best || instant > best)) best = instant;
    }
  }
  return best;
}

export type QuietState = {
  inQuietHours: boolean;
  /** When quiet ends, if inside. */ endsAt: Date | null;
};

export function quietState(
  now: Date,
  quietHours: { start: string; end: string },
  timeZone: string,
): QuietState {
  const start = clockMinutes(quietHours.start);
  const end = clockMinutes(quietHours.end);
  if (start === end) return { inQuietHours: false, endsAt: null };
  const minutes = localMinutes(now, timeZone);
  const wraps = start > end; // e.g. 21:00 -> 06:30
  const inside = wraps ? minutes >= start || minutes < end : minutes >= start && minutes < end;
  if (!inside) return { inQuietHours: false, endsAt: null };
  // Quiet ends at the next local occurrence of `end` strictly after now.
  const after = new Date(now.getTime() + 60_000);
  return { inQuietHours: true, endsAt: nextClockInstant(after, [quietHours.end], timeZone) };
}

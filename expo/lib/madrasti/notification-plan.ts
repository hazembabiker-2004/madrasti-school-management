// Quiet, grouped notifications for the Expo notification center
// (wave-uiux audit item 13). Ported from the web logic in
// src/lib/ux-notifications without importing across platforms.
//
// Scope honesty: there is no push channel in the product today (no
// expo-notifications, no web-push), so "immediate" here means
// "surface at once inside the app, at the top of the notification
// center", never "delivered to a locked phone". The screen says so
// in plain words. A future push transport can consume the same plan
// unchanged.
//
// Pure and deterministic: same rows + settings + `now` => same plan.
// It sends nothing and stores nothing.

import type { QuietHoursChoice } from "./comfort";
import { QUIET_HOURS_WINDOWS } from "./comfort";
import type { Locale } from "./logic";

/**
 * Structural subset of AppNotification (lib/madrasti/api.ts) that the
 * planner needs. A full row is assignable to this type, so the
 * screen passes query results directly with no adapter. Severity is
 * a plain string on the wire; unknown values classify as normal.
 */
export type PlannableNotification = {
  id: string;
  kind: string;
  severity: string;
  created_at: string;
  title_ar?: string;
  entity_type?: string | null;
  entity_id?: string | null;
  read_at?: string | null;
  archived_at?: string | null;
};

/** What a notification is about, for grouping and the summary. */
export type NotificationCategory =
  "attendance" | "fees" | "timetable" | "grades" | "announcement" | "invitation" | "general";

/**
 * How loudly a notification may interrupt.
 * - urgent: surface immediately (subject to quiet hours and flood cap).
 * - important: first in the next digest; never waits past the stale limit.
 * - normal: waits for the next digest slot.
 * - low: waits for the next digest slot, listed last.
 */
export type NotificationPriority = "urgent" | "important" | "normal" | "low";

export type NotificationPlanSettings = {
  /** IANA zone the school's clock runs on. Default "Africa/Khartoum". */
  timeZone: string;
  /** Local "HH:MM" times a digest becomes due. Default 07:00/13:00/19:00. */
  digestTimes: readonly string[];
  /** Local quiet window; start === end disables quiet hours. */
  quietHours: { start: string; end: string };
  /** Flood cap: at most this many immediate surfaces per plan. */
  maxImmediatePerHour: number;
  /** A digest this large becomes due early (outside quiet hours). */
  digestEarlyThreshold: number;
  /** Nothing non-urgent waits longer than this, slot or no slot. */
  maxDigestAgeHours: number;
  /** Same kind+entity+title inside this window is one notification. */
  dedupeWindowHours: number;
};

export const DEFAULT_NOTIFICATION_PLAN_SETTINGS: NotificationPlanSettings = {
  timeZone: "Africa/Khartoum",
  digestTimes: ["07:00", "13:00", "19:00"],
  quietHours: QUIET_HOURS_WINDOWS.school,
  maxImmediatePerHour: 5,
  digestEarlyThreshold: 10,
  maxDigestAgeHours: 12,
  dedupeWindowHours: 24,
};

/** Settings for the person's quiet-hours choice; the rest stays calm. */
export function notificationPlanSettings(quietHours: QuietHoursChoice): NotificationPlanSettings {
  return { ...DEFAULT_NOTIFICATION_PLAN_SETTINGS, quietHours: QUIET_HOURS_WINDOWS[quietHours] };
}

export const CATEGORY_LABELS: Record<NotificationCategory, { ar: string; en: string }> = {
  attendance: { ar: "غياب", en: "attendance" },
  fees: { ar: "رسوم", en: "fees" },
  timetable: { ar: "جدول", en: "timetable" },
  grades: { ar: "نتائج", en: "results" },
  announcement: { ar: "إعلان", en: "announcement" },
  invitation: { ar: "دعوة", en: "invitation" },
  general: { ar: "تحديث", en: "update" },
};

/** Display order inside a digest: what a parent checks first, first. */
export const CATEGORY_ORDER: readonly NotificationCategory[] = [
  "attendance",
  "fees",
  "timetable",
  "grades",
  "invitation",
  "announcement",
  "general",
];

export function categoryOf(kind: string): NotificationCategory {
  const k = kind.toLowerCase();
  if (k.startsWith("attendance")) return "attendance";
  if (k.startsWith("invoice") || k.startsWith("fee") || k.startsWith("payment")) return "fees";
  if (k.startsWith("timetable") || k.startsWith("schedule")) return "timetable";
  if (k.startsWith("grades") || k.startsWith("result")) return "grades";
  if (k.startsWith("announcement") || k.startsWith("broadcast")) return "announcement";
  if (k.startsWith("invitation")) return "invitation";
  return "general";
}

export function priorityOf(notification: PlannableNotification): NotificationPriority {
  // Danger always interrupts, whatever the kind -- it is the severity
  // a sender chose for "act now". Quiet hours below still hold
  // everything except danger.
  if (notification.severity === "danger") return "urgent";
  switch (notification.kind) {
    // A child's absence is the one routine event a parent must see
    // the moment it is recorded; it must never sit in a digest.
    case "attendance_absence":
      return "urgent";
    // Money already overdue and an invitation awaiting action lead
    // the next digest instead of interrupting.
    case "invoice_overdue":
    case "invitation_received":
      return "important";
    case "invitation_accepted":
      return "low";
    default:
      break;
  }
  if (notification.severity === "warning") return "important";
  if (notification.severity === "success") return "low";
  return "normal";
}

// --- Human summaries: "٣ تحديثات: غياب، رسوم، جدول" ------------------

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function arabicDigits(value: number): string {
  return String(value).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)] ?? d);
}

/** "تحديث واحد" / "تحديثان" / "٣ تحديثات" / "١٥ تحديثاً" */
export function arabicUpdateCount(total: number): string {
  if (total <= 0) return "لا تحديثات جديدة";
  if (total === 1) return "تحديث واحد";
  if (total === 2) return "تحديثان";
  if (total <= 10) return `${arabicDigits(total)} تحديثات`;
  return `${arabicDigits(total)} تحديثاً`;
}

const MAX_LISTED_CATEGORIES = 4;

function orderedCounts(
  counts: ReadonlyMap<NotificationCategory, number>,
): { category: NotificationCategory; count: number }[] {
  return CATEGORY_ORDER.filter((c) => (counts.get(c) ?? 0) > 0).map((category) => ({
    category,
    count: counts.get(category) ?? 0,
  }));
}

export function summarizeCounts(
  counts: ReadonlyMap<NotificationCategory, number>,
  locale: Locale,
): string {
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  if (locale === "en") {
    if (total <= 0) return "No new updates";
    const listed = orderedCounts(counts).slice(0, MAX_LISTED_CATEGORIES);
    const parts = listed.map(({ category, count }) =>
      count > 1 ? `${CATEGORY_LABELS[category].en} ×${count}` : CATEGORY_LABELS[category].en,
    );
    if (orderedCounts(counts).length > MAX_LISTED_CATEGORIES) parts.push("and more");
    return `${total} ${total === 1 ? "update" : "updates"}: ${parts.join(", ")}`;
  }
  if (total <= 0) return "لا تحديثات جديدة";
  const listed = orderedCounts(counts).slice(0, MAX_LISTED_CATEGORIES);
  const parts = listed.map(({ category, count }) =>
    count > 1
      ? `${CATEGORY_LABELS[category].ar} ×${arabicDigits(count)}`
      : CATEGORY_LABELS[category].ar,
  );
  if (orderedCounts(counts).length > MAX_LISTED_CATEGORIES) parts.push("وغيرها");
  return `${arabicUpdateCount(total)}: ${parts.join("، ")}`;
}

// --- Wall-clock helpers in the school's time zone (Intl, no date lib) -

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

function clockMinutes(clock: string): number {
  const [h = "0", m = "0"] = clock.split(":");
  return Number(h) * 60 + Number(m);
}

/**
 * The UTC instant of a local wall time on a local date. Iterates the
 * zone offset, which converges even across DST transitions for the
 * (non-ambiguous, non-gap) school hours this module schedules.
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
  // clocks is non-empty by construction, and tomorrow always has a
  // slot, so best is always set.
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
  const p = localParts(now, timeZone);
  const minutes = p.hour * 60 + p.minute;
  const wraps = start > end; // e.g. 21:00 -> 06:30
  const inside = wraps ? minutes >= start || minutes < end : minutes >= start && minutes < end;
  if (!inside) return { inQuietHours: false, endsAt: null };
  // Quiet ends at the next local occurrence of `end` strictly after now.
  const after = new Date(now.getTime() + 60_000);
  return { inQuietHours: true, endsAt: nextClockInstant(after, [quietHours.end], timeZone) };
}

// --- The planner -------------------------------------------------------

export type PlannedItem<T extends PlannableNotification = PlannableNotification> = {
  notification: T;
  category: NotificationCategory;
  priority: NotificationPriority;
  /** Why it landed in its bucket, for honest UI copy and debugging. */
  reason:
    "urgent" | "danger-bypass" | "digest-due" | "digest-scheduled" | "quiet-hours" | "flood-cap";
};

export type CategoryGroup<T extends PlannableNotification = PlannableNotification> = {
  category: NotificationCategory;
  labelAr: string;
  labelEn: string;
  total: number;
  items: PlannedItem<T>[];
};

export type DigestBundle<T extends PlannableNotification = PlannableNotification> = {
  /** When this bundle becomes (or became) due, ISO instant. */
  releaseAt: string;
  isDue: boolean;
  total: number;
  groups: CategoryGroup<T>[];
  summaryAr: string;
  summaryEn: string;
};

export type NotificationPlan<T extends PlannableNotification = PlannableNotification> = {
  generatedAt: string;
  /** Surface now at the top of the center, oldest first. */
  immediate: PlannedItem<T>[];
  /** Digest that is due at `now`, or null. */
  digestDue: DigestBundle<T> | null;
  /** Future bundles (next slot, quiet-hours release), soonest first. */
  scheduled: DigestBundle<T>[];
  /** Duplicate rows folded into a kept twin (counted, not listed). */
  duplicateCount: number;
  /** Read/archived rows the planner ignored. */
  excludedCount: number;
  /** Whether quiet hours are holding non-danger items right now. */
  quiet: QuietState;
  /** Summary of everything still pending (immediate + digests). */
  pendingSummaryAr: string;
  pendingSummaryEn: string;
  pendingCount: number;
};

const HOUR_MS = 3_600_000;
const PRIORITY_RANK: Record<NotificationPriority, number> = {
  urgent: 0,
  important: 1,
  normal: 2,
  low: 3,
};

function createdMs(n: PlannableNotification, fallback: number): number {
  const parsed = Date.parse(n.created_at);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function fingerprint(n: PlannableNotification): string | null {
  const title = (n.title_ar ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (n.entity_id) return `${n.kind}|${n.entity_type ?? ""}|${n.entity_id}|${title}`;
  // No entity and no title: nothing safe to dedupe on -- keep the row.
  if (!title) return null;
  return `${n.kind}||${title}`;
}

function groupItems<T extends PlannableNotification>(items: PlannedItem<T>[]): CategoryGroup<T>[] {
  const byCategory = new Map<NotificationCategory, PlannedItem<T>[]>();
  for (const item of items) {
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }
  return CATEGORY_ORDER.filter((c) => byCategory.has(c)).map((category) => {
    const all = [...(byCategory.get(category) ?? [])].sort((a, b) => {
      const rank = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (rank !== 0) return rank;
      return Date.parse(b.notification.created_at) - Date.parse(a.notification.created_at);
    });
    return {
      category,
      labelAr: CATEGORY_LABELS[category].ar,
      labelEn: CATEGORY_LABELS[category].en,
      total: all.length,
      // Every row stays reachable in the center (archive/mark-read);
      // grouping orders and labels, it never hides a row.
      items: all,
    };
  });
}

function bundle<T extends PlannableNotification>(
  items: PlannedItem<T>[],
  releaseAt: Date,
  isDue: boolean,
): DigestBundle<T> {
  const groups = groupItems(items);
  const counts = new Map(groups.map((g) => [g.category, g.total]));
  return {
    releaseAt: releaseAt.toISOString(),
    isDue,
    total: items.length,
    groups,
    summaryAr: summarizeCounts(counts, "ar"),
    summaryEn: summarizeCounts(counts, "en"),
  };
}

/**
 * Turn a pile of notifications into a calm plan: what surfaces now
 * at the top, what arrives as one digest, what waits for quiet
 * hours to end, and what folded away as a duplicate. Read and
 * archived rows are excluded (the screen lists read rows separately,
 * below the plan).
 */
export function planNotifications<T extends PlannableNotification>(
  notifications: readonly T[],
  options?: { now?: Date; settings?: NotificationPlanSettings },
): NotificationPlan<T> {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const settings = options?.settings ?? DEFAULT_NOTIFICATION_PLAN_SETTINGS;
  let duplicateCount = 0;

  const unread = notifications.filter((n) => !n.read_at && !n.archived_at);
  const excludedCount = notifications.length - unread.length;

  // Dedupe: same id, or same kind+entity+title inside the window.
  // Newest twin wins, so a re-sent absence alert shows its latest time.
  const newestFirst = [...unread].sort((a, b) => createdMs(b, nowMs) - createdMs(a, nowMs));
  const seenIds = new Set<string>();
  const keptByFingerprint = new Map<string, { id: string; atMs: number }>();
  const deduped: T[] = [];
  for (const n of newestFirst) {
    if (seenIds.has(n.id)) {
      duplicateCount += 1;
      continue;
    }
    seenIds.add(n.id);
    const fp = fingerprint(n);
    const atMs = createdMs(n, nowMs);
    const twin = fp ? keptByFingerprint.get(fp) : undefined;
    if (fp && twin && Math.abs(twin.atMs - atMs) <= settings.dedupeWindowHours * HOUR_MS) {
      duplicateCount += 1;
      continue;
    }
    if (fp) keptByFingerprint.set(fp, { id: n.id, atMs });
    deduped.push(n);
  }

  const classified: PlannedItem<T>[] = deduped.map((n) => ({
    notification: n,
    category: categoryOf(n.kind),
    priority: priorityOf(n),
    reason: "digest-scheduled" as const,
  }));

  const quiet = quietState(now, settings.quietHours, settings.timeZone);
  const bypassesQuiet = (item: PlannedItem<T>): boolean => {
    if (!quiet.inQuietHours) return true;
    // Only danger interrupts the night; an absence recorded at 22:00
    // waits for the morning summary instead of waking the house.
    return item.notification.severity === "danger";
  };

  // Urgent: immediate, held by quiet hours, or flood-capped.
  const urgent = classified
    .filter((i) => i.priority === "urgent")
    .sort((a, b) => createdMs(a.notification, nowMs) - createdMs(b.notification, nowMs));
  const digestPool = classified.filter((i) => i.priority !== "urgent");
  const heldUrgent: PlannedItem<T>[] = [];
  const immediateCandidates: PlannedItem<T>[] = [];
  for (const item of urgent) {
    if (bypassesQuiet(item)) immediateCandidates.push(item);
    else heldUrgent.push({ ...item, reason: "quiet-hours" });
  }
  // Flood cap: a backlog of 20 absences is one digest, not 20 alarms.
  // The oldest few surface individually; the rest bundle up, due now
  // (or at quiet end when they only bypassed as danger).
  const immediate = immediateCandidates.slice(0, settings.maxImmediatePerHour).map((item) => ({
    ...item,
    reason:
      quiet.inQuietHours && item.notification.severity === "danger"
        ? ("danger-bypass" as const)
        : ("urgent" as const),
  }));
  const floodExcess = immediateCandidates
    .slice(settings.maxImmediatePerHour)
    .map((item) => ({ ...item, reason: "flood-cap" as const }));

  // Digest pool timing.
  let digestDue: DigestBundle<T> | null = null;
  const scheduledPools = new Map<number, PlannedItem<T>[]>();
  const schedule = (items: PlannedItem<T>[], releaseAt: Date) => {
    if (items.length === 0) return;
    const key = releaseAt.getTime();
    scheduledPools.set(key, [...(scheduledPools.get(key) ?? []), ...items]);
  };

  if (quiet.inQuietHours && quiet.endsAt) {
    schedule(heldUrgent, quiet.endsAt);
    schedule(floodExcess, quiet.endsAt);
    schedule(digestPool, nextClockInstant(quiet.endsAt, settings.digestTimes, settings.timeZone));
  } else {
    const pool = [...digestPool, ...floodExcess];
    if (pool.length > 0) {
      const oldestMs = Math.min(...pool.map((i) => createdMs(i.notification, nowMs)));
      const lastSlot = previousClockInstant(now, settings.digestTimes, settings.timeZone);
      const slotPassed = lastSlot !== null && oldestMs <= lastSlot.getTime();
      const stale = nowMs - oldestMs >= settings.maxDigestAgeHours * HOUR_MS;
      const importantStale = pool.some(
        (i) =>
          i.priority === "important" &&
          nowMs - createdMs(i.notification, nowMs) >= (settings.maxDigestAgeHours / 2) * HOUR_MS,
      );
      const thresholdHit = pool.length >= settings.digestEarlyThreshold;
      if (floodExcess.length > 0 || slotPassed || stale || importantStale || thresholdHit) {
        digestDue = bundle(
          pool.map((i) => (i.reason === "flood-cap" ? i : { ...i, reason: "digest-due" as const })),
          now,
          true,
        );
      } else {
        const nextSlot = nextClockInstant(
          new Date(nowMs + 60_000),
          settings.digestTimes,
          settings.timeZone,
        );
        const staleAt = new Date(oldestMs + settings.maxDigestAgeHours * HOUR_MS);
        schedule(pool, nextSlot < staleAt ? nextSlot : staleAt);
      }
    }
  }

  const scheduled = [...scheduledPools.entries()]
    .sort(([a], [b]) => a - b)
    .map(([releaseMs, items]) => bundle(items, new Date(releaseMs), false));

  const pendingCounts = new Map<NotificationCategory, number>();
  const countPending = (items: readonly PlannedItem<T>[]) => {
    for (const item of items)
      pendingCounts.set(item.category, (pendingCounts.get(item.category) ?? 0) + 1);
  };
  countPending(immediate);
  for (const b of [digestDue, ...scheduled]) {
    if (b)
      for (const g of b.groups)
        pendingCounts.set(g.category, (pendingCounts.get(g.category) ?? 0) + g.total);
  }
  const pendingCount = [...pendingCounts.values()].reduce((sum, n) => sum + n, 0);

  return {
    generatedAt: now.toISOString(),
    immediate,
    digestDue,
    scheduled,
    duplicateCount,
    excludedCount,
    quiet,
    pendingSummaryAr: summarizeCounts(pendingCounts, "ar"),
    pendingSummaryEn: summarizeCounts(pendingCounts, "en"),
    pendingCount,
  };
}

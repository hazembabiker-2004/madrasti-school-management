// The planner: turns a pile of unread notifications into a calm plan --
// what surfaces now, what arrives as one Arabic digest, what waits for
// quiet hours to end, and what was suppressed as a duplicate/muted.
//
// Pure and deterministic: same rows + settings + `now` => same plan.
// It sends nothing and stores nothing; the notification center (and a
// future push transport, if one is ever built) renders the plan.

import { CATEGORY_LABELS, CATEGORY_ORDER, classify } from "./classify";
import { resolveNotificationSettings } from "./settings";
import { summarizeCountsAr, summarizeGroupsAr, summarizeGroupsEn } from "./summary";
import { nextClockInstant, previousClockInstant, quietState } from "./time";
import type {
  CategoryGroup,
  DigestBundle,
  NotificationCategory,
  NotificationPlan,
  NotificationPriority,
  NotificationSettings,
  NotificationSettingsInput,
  PlannableNotification,
  PlannedItem,
  SuppressedItem,
} from "./types";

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

function groupItems(items: PlannedItem[], settings: NotificationSettings): CategoryGroup[] {
  const byCategory = new Map<NotificationCategory, PlannedItem[]>();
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
      items: all.slice(0, settings.maxItemsPerGroup),
      overflowCount: Math.max(0, all.length - settings.maxItemsPerGroup),
    };
  });
}

function bundle(
  items: PlannedItem[],
  releaseAt: Date,
  isDue: boolean,
  settings: NotificationSettings,
): DigestBundle {
  const groups = groupItems(items, settings);
  return {
    releaseAt: releaseAt.toISOString(),
    isDue,
    total: items.length,
    groups,
    summaryAr: summarizeGroupsAr(groups),
    summaryEn: summarizeGroupsEn(groups),
  };
}

export function planNotifications(
  notifications: readonly PlannableNotification[],
  options?: { now?: Date; settings?: NotificationSettingsInput | NotificationSettings | null },
): NotificationPlan {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const settings = resolveNotificationSettings(options?.settings ?? null);
  const suppressed: SuppressedItem[] = [];

  const unread = notifications.filter((n) => !n.read_at && !n.archived_at);
  const excludedCount = notifications.length - unread.length;

  // --- dedupe: same id, or same kind+entity+title inside the window.
  // Newest twin wins, so a re-sent absence alert shows its latest time.
  const newestFirst = [...unread].sort((a, b) => createdMs(b, nowMs) - createdMs(a, nowMs));
  const seenIds = new Set<string>();
  const keptByFingerprint = new Map<string, { id: string; atMs: number }>();
  const deduped: PlannableNotification[] = [];
  for (const n of newestFirst) {
    if (seenIds.has(n.id)) {
      suppressed.push({ id: n.id, kind: n.kind, reason: "duplicate", keptId: n.id });
      continue;
    }
    seenIds.add(n.id);
    const fp = fingerprint(n);
    const atMs = createdMs(n, nowMs);
    const twin = fp ? keptByFingerprint.get(fp) : undefined;
    if (fp && twin && Math.abs(twin.atMs - atMs) <= settings.dedupeWindowHours * HOUR_MS) {
      suppressed.push({ id: n.id, kind: n.kind, reason: "duplicate", keptId: twin.id });
      continue;
    }
    if (fp) keptByFingerprint.set(fp, { id: n.id, atMs });
    deduped.push(n);
  }

  // --- classify + mute (danger is never muted).
  const classified: PlannedItem[] = [];
  for (const n of deduped) {
    const { category, priority } = classify(n, settings);
    if (settings.mutedCategories.includes(category) && n.severity !== "danger") {
      suppressed.push({ id: n.id, kind: n.kind, reason: "muted" });
      continue;
    }
    classified.push({ notification: n, category, priority, reason: "digest-scheduled" });
  }

  const quiet = quietState(now, settings.quietHours, settings.timeZone);
  const bypassesQuiet = (item: PlannedItem): boolean => {
    if (!quiet.inQuietHours) return true;
    if (settings.quietHoursBypass === "urgent") return true;
    if (settings.quietHoursBypass === "danger-only") return item.notification.severity === "danger";
    return false;
  };

  // --- urgent: immediate, held by quiet hours, or flood-capped.
  const urgent = classified
    .filter((i) => i.priority === "urgent")
    .sort((a, b) => createdMs(a.notification, nowMs) - createdMs(b.notification, nowMs));
  const digestPool = classified.filter((i) => i.priority !== "urgent");
  const heldUrgent: PlannedItem[] = [];
  const immediateCandidates: PlannedItem[] = [];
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

  // --- digest pool timing.
  let digestDue: DigestBundle | null = null;
  const scheduledPools = new Map<number, PlannedItem[]>();
  const schedule = (items: PlannedItem[], releaseAt: Date) => {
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
          settings,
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
    .map(([releaseMs, items]) => bundle(items, new Date(releaseMs), false, settings));

  const pendingCounts = new Map<NotificationCategory, number>();
  const countPending = (items: readonly PlannedItem[]) => {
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
    suppressed,
    excludedCount,
    pendingSummaryAr: summarizeCountsAr(pendingCounts),
    pendingCount,
  };
}

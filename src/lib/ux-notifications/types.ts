// Quiet-notification planning types.
//
// Scope honesty: this module is pure in-product classification, grouping
// and presentation logic. It does NOT send anything -- there is no push
// channel in the product today (no expo-notifications, no web-push), so
// "immediate" here means "surface at once inside the app (badge, banner,
// top of the notification center)", never "delivered to a locked phone".
// A future push transport can consume the same plan unchanged.

import type { NotificationSeverity } from "../notifications";

/**
 * Structural subset of AppNotification (src/lib/notifications.ts) that the
 * planner needs. A full AppNotification row is assignable to this type, so
 * callers pass query results directly with no adapter.
 */
export type PlannableNotification = {
  id: string;
  kind: string;
  severity: NotificationSeverity;
  created_at: string;
  title_ar?: string;
  entity_type?: string | null;
  entity_id?: string | null;
  read_at?: string | null;
  archived_at?: string | null;
};

/** What a notification is about, for grouping and the Arabic summary. */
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

export type QuietHoursBypass = "danger-only" | "urgent" | "none";

export type NotificationSettings = {
  /** IANA zone the school's clock runs on. Default "Africa/Khartoum". */
  timeZone: string;
  /** Local "HH:MM" times a digest becomes due. Default 07:00/13:00/19:00. */
  digestTimes: readonly string[];
  /** Local quiet window; start === end disables quiet hours. */
  quietHours: { start: string; end: string };
  /**
   * What may interrupt quiet hours. Default "danger-only": a danger
   * severity always surfaces; an absence arriving at 22:00 waits for the
   * morning unless the school opts into "urgent".
   */
  quietHoursBypass: QuietHoursBypass;
  /** Flood cap: at most this many immediate surfaces per rolling hour. */
  maxImmediatePerHour: number;
  /** A digest this large becomes due early (outside quiet hours). */
  digestEarlyThreshold: number;
  /** Nothing non-urgent waits longer than this, slot or no slot. */
  maxDigestAgeHours: number;
  /** Same kind+entity+title inside this window is one notification. */
  dedupeWindowHours: number;
  /** Items shown per category group before "+N more" (all stay counted). */
  maxItemsPerGroup: number;
  /** Categories the school/user muted. Danger severity is never muted. */
  mutedCategories: readonly NotificationCategory[];
  /** Per-kind priority overrides a school can set later, e.g. make
   *  "invoice_overdue" urgent. Unknown/invalid values are ignored. */
  kindPriorityOverrides: Readonly<Record<string, NotificationPriority>>;
};

/** Partial, untrusted settings (stored JSON, future settings screen). */
export type NotificationSettingsInput = Partial<{
  timeZone: string;
  digestTimes: readonly string[];
  quietHours: Partial<{ start: string; end: string }>;
  quietHoursBypass: QuietHoursBypass;
  maxImmediatePerHour: number;
  digestEarlyThreshold: number;
  maxDigestAgeHours: number;
  dedupeWindowHours: number;
  maxItemsPerGroup: number;
  mutedCategories: readonly NotificationCategory[];
  kindPriorityOverrides: Readonly<Record<string, NotificationPriority>>;
}>;

export type PlannedItem = {
  notification: PlannableNotification;
  category: NotificationCategory;
  priority: NotificationPriority;
  /** Why it landed in its bucket, for honest UI copy and debugging. */
  reason:
    "urgent" | "danger-bypass" | "digest-due" | "digest-scheduled" | "quiet-hours" | "flood-cap";
};

export type CategoryGroup = {
  category: NotificationCategory;
  /** Arabic label, e.g. "غياب". */
  labelAr: string;
  labelEn: string;
  total: number;
  /** Capped at maxItemsPerGroup; overflowCount carries the rest. */
  items: PlannedItem[];
  overflowCount: number;
};

export type DigestBundle = {
  /** When this bundle becomes (or became) due, ISO instant. */
  releaseAt: string;
  isDue: boolean;
  total: number;
  groups: CategoryGroup[];
  /** e.g. "٣ تحديثات: غياب، رسوم، جدول" */
  summaryAr: string;
  summaryEn: string;
};

export type SuppressedItem = {
  id: string;
  kind: string;
  reason: "duplicate" | "muted";
  /** Id of the kept twin, for duplicates. */
  keptId?: string;
};

export type NotificationPlan = {
  generatedAt: string;
  /** Surface now, oldest first. */
  immediate: PlannedItem[];
  /** Digest that is due at `now`, or null. */
  digestDue: DigestBundle | null;
  /** Future bundles (next slot, quiet-hours release), soonest first. */
  scheduled: DigestBundle[];
  suppressed: SuppressedItem[];
  /** Read/archived rows the planner ignored. */
  excludedCount: number;
  /** Arabic summary of everything still pending (immediate + digests). */
  pendingSummaryAr: string;
  pendingCount: number;
};

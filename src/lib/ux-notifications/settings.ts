// Safe defaults + sanitizing for quiet-notification settings.
//
// Defaults are deliberately calm: three digests a day at school-sane
// hours, quiet 21:00-06:30, only danger interrupts the night, and a hard
// flood cap. A school can override any of it later through the settings
// screen this module anticipates; resolveNotificationSettings() makes
// sure stored/garbage values can never produce a noisy or broken plan.

import type {
  NotificationCategory,
  NotificationPriority,
  NotificationSettings,
  NotificationSettingsInput,
  QuietHoursBypass,
} from "./types";

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  timeZone: "Africa/Khartoum",
  digestTimes: ["07:00", "13:00", "19:00"],
  quietHours: { start: "21:00", end: "06:30" },
  quietHoursBypass: "danger-only",
  maxImmediatePerHour: 5,
  digestEarlyThreshold: 10,
  maxDigestAgeHours: 12,
  dedupeWindowHours: 24,
  maxItemsPerGroup: 5,
  mutedCategories: [],
  kindPriorityOverrides: {},
};

const CATEGORIES: readonly NotificationCategory[] = [
  "attendance",
  "fees",
  "timetable",
  "grades",
  "announcement",
  "invitation",
  "general",
];

const PRIORITIES: readonly NotificationPriority[] = ["urgent", "important", "normal", "low"];
const BYPASSES: readonly QuietHoursBypass[] = ["danger-only", "urgent", "none"];

/** "HH:MM" 24h, or null. Accepts "7:00" and normalizes to "07:00". */
export function normalizeClockTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Merge untrusted partial settings over the safe defaults. Every field is
 * validated independently: one bad value falls back, the rest still apply.
 */
export function resolveNotificationSettings(
  input?: NotificationSettingsInput | null,
): NotificationSettings {
  const d = DEFAULT_NOTIFICATION_SETTINGS;
  if (!input) return d;

  const digestTimes = Array.isArray(input.digestTimes)
    ? [...new Set(input.digestTimes.map(normalizeClockTime).filter((t) => t !== null))].sort()
    : [];
  const quietStart = normalizeClockTime(input.quietHours?.start);
  const quietEnd = normalizeClockTime(input.quietHours?.end);

  const overrides: Record<string, NotificationPriority> = {};
  if (input.kindPriorityOverrides && typeof input.kindPriorityOverrides === "object") {
    for (const [kind, priority] of Object.entries(input.kindPriorityOverrides)) {
      if (kind.length > 0 && PRIORITIES.includes(priority)) overrides[kind] = priority;
    }
  }

  return {
    timeZone: isValidTimeZone(input.timeZone) ? input.timeZone : d.timeZone,
    // An empty/invalid digest list would strand normal notifications
    // forever; fall back to the default slots instead.
    digestTimes: digestTimes.length > 0 ? digestTimes : d.digestTimes,
    quietHours: {
      start: quietStart ?? d.quietHours.start,
      end: quietEnd ?? d.quietHours.end,
    },
    quietHoursBypass:
      input.quietHoursBypass && BYPASSES.includes(input.quietHoursBypass)
        ? input.quietHoursBypass
        : d.quietHoursBypass,
    maxImmediatePerHour: clampInt(input.maxImmediatePerHour, d.maxImmediatePerHour, 1, 20),
    digestEarlyThreshold: clampInt(input.digestEarlyThreshold, d.digestEarlyThreshold, 2, 100),
    maxDigestAgeHours: clampInt(input.maxDigestAgeHours, d.maxDigestAgeHours, 1, 72),
    dedupeWindowHours: clampInt(input.dedupeWindowHours, d.dedupeWindowHours, 0, 168),
    maxItemsPerGroup: clampInt(input.maxItemsPerGroup, d.maxItemsPerGroup, 1, 50),
    mutedCategories: Array.isArray(input.mutedCategories)
      ? [...new Set(input.mutedCategories.filter((c) => CATEGORIES.includes(c)))]
      : d.mutedCategories,
    kindPriorityOverrides: overrides,
  };
}

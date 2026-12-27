// Quiet notifications: classification, digest grouping, quiet hours and
// flood control for the in-app notification center. Pure logic only --
// this module sends nothing and there is no push transport behind it.
// See README.md in this folder for the proposed integration.

export { CATEGORY_LABELS, CATEGORY_ORDER, categoryOf, classify, priorityOf } from "./classify";
export { planNotifications } from "./plan";
export {
  DEFAULT_NOTIFICATION_SETTINGS,
  normalizeClockTime,
  resolveNotificationSettings,
} from "./settings";
export { arabicDigits, arabicUpdateCount, summarizeCountsAr, summarizeCountsEn } from "./summary";
export type {
  CategoryGroup,
  DigestBundle,
  NotificationCategory,
  NotificationPlan,
  NotificationPriority,
  NotificationSettings,
  NotificationSettingsInput,
  PlannableNotification,
  PlannedItem,
  QuietHoursBypass,
  SuppressedItem,
} from "./types";

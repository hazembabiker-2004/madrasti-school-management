// Classification: what a notification is about, and how loudly it may
// interrupt. Kinds are the ones the database actually emits today
// (phase12: attendance_absence, grades_published, invoice_due,
// invoice_overdue, announcement, invitation_received/accepted), plus
// prefix rules so future kinds (timetable_*, schedule_*) classify
// sensibly without a code change. Unknown kinds are never urgent on
// their own -- only an explicit danger severity or a school override
// can make a notification interrupt.

import type {
  NotificationCategory,
  NotificationPriority,
  NotificationSettings,
  PlannableNotification,
} from "./types";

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

export function priorityOf(
  notification: PlannableNotification,
  settings: NotificationSettings,
): NotificationPriority {
  const override = settings.kindPriorityOverrides[notification.kind];
  if (override) return override;
  // Danger always interrupts, whatever the kind -- it is the severity a
  // sender chose for "act now", and muting/quiet rules below still apply
  // their own safety checks.
  if (notification.severity === "danger") return "urgent";

  switch (notification.kind) {
    // A child's absence is the one routine event a parent must see the
    // moment it is recorded; it must never sit in a digest.
    case "attendance_absence":
      return "urgent";
    // Money already overdue and an invitation awaiting action lead the
    // next digest instead of interrupting.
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

export function classify(
  notification: PlannableNotification,
  settings: NotificationSettings,
): { category: NotificationCategory; priority: NotificationPriority } {
  return {
    category: categoryOf(notification.kind),
    priority: priorityOf(notification, settings),
  };
}

import type { AppNotification } from "@/lib/notifications";
import { planNotifications } from "@/lib/ux-notifications";

// View model for the grouped notification center, following
// src/lib/ux-notifications/README.md exactly: urgent items surface
// at the top, a due digest becomes one Arabic summary card that
// opens onto its groups, and the next scheduled bundle is one
// honest «الملخص القادم» line. There is no push transport behind
// this -- «immediate» means highlighted inside the app, never
// delivered to a locked phone, and the center says so.
//
// Scheduled (not-yet-due) unread rows are held behind that line
// instead of listing every row anyway; the full center page remains
// the escape hatch that lists everything. Read/archived rows and
// suppressed duplicates stay in the plain list below.

export type DigestGroupView = {
  category: string;
  label: string;
  total: number;
  overflowCount: number;
  items: AppNotification[];
};

export type NotificationDigestView = {
  immediate: AppNotification[];
  digest: { summary: string; total: number; groups: DigestGroupView[] } | null;
  /** ISO instant of the next scheduled summary, or null. */
  nextDigestAt: string | null;
  /** Unread rows waiting for that summary. */
  waitingCount: number;
  rest: AppNotification[];
};

export function buildNotificationDigestView(
  rows: readonly AppNotification[],
  now: Date,
  lang: string,
): NotificationDigestView {
  const plan = planNotifications(rows, { now });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const resolve = (ids: readonly string[]) =>
    ids.map((id) => byId.get(id)).filter((row): row is AppNotification => Boolean(row));

  const immediate = resolve(plan.immediate.map((item) => item.notification.id));
  const digest = plan.digestDue
    ? {
        summary: lang === "en" ? plan.digestDue.summaryEn : plan.digestDue.summaryAr,
        total: plan.digestDue.total,
        groups: plan.digestDue.groups.map((group) => ({
          category: group.category,
          label: lang === "en" ? group.labelEn : group.labelAr,
          total: group.total,
          overflowCount: group.overflowCount,
          items: resolve(group.items.map((item) => item.notification.id)),
        })),
      }
    : null;
  const next = plan.scheduled[0] ?? null;
  const held = new Set<string>([
    ...immediate.map((row) => row.id),
    ...(plan.digestDue?.groups.flatMap((g) => g.items.map((i) => i.notification.id)) ?? []),
    // Overflow rows of a due digest are counted in its summary and
    // reachable from the full center; do not list them twice.
    ...plan.scheduled.flatMap((bundle) =>
      bundle.groups.flatMap((g) => g.items.map((i) => i.notification.id)),
    ),
  ]);
  // Digest overflow ids are not in group.items (capped); hold every
  // unread row the planner placed in a bundle by exclusion instead:
  // anything unread that is not immediate/digest/scheduled was
  // suppressed as a duplicate and stays visible in the plain list.
  const suppressed = new Set(plan.suppressed.map((item) => item.id));
  const rest = rows.filter((row) => {
    if (held.has(row.id)) return false;
    if (!row.read_at && !row.archived_at && !suppressed.has(row.id)) return false;
    return true;
  });

  return {
    immediate,
    digest,
    nextDigestAt: next?.releaseAt ?? null,
    waitingCount: plan.scheduled.reduce((sum, bundle) => sum + bundle.total, 0),
    rest,
  };
}

/** «١٣:٠٠»-style wall time of the next summary in the school zone. */
export function formatDigestTime(iso: string, lang: string): string {
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ar-EG", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Khartoum",
  }).format(new Date(iso));
}

import { queryOptions } from "@tanstack/react-query";

import type {
  AdvancedReport,
  AppNotification,
  BroadcastInput,
  NotificationFilter,
  ReportKind,
  SearchHit,
} from "@/lib/notifications";
import { offlineRead, READ_TTL_MS } from "@/lib/offline";
import { db } from "@/lib/phase-db";
import { unwrap } from "@/lib/session";

// RPC names go through the phase-db bridge (see phase-db.ts); shapes live
// in lib/notifications.ts and the database (RLS + RPC guards) stays the
// authority for visibility and branch scope.

export function notificationsOptions(orgId: string, filter: NotificationFilter, limit = 100) {
  return queryOptions({
    queryKey: ["org", orgId, "notifications", filter, limit],
    queryFn: () =>
      offlineRead(
        orgId,
        `notifications:list:${filter}:${limit}`,
        READ_TTL_MS.notifications,
        async () =>
          unwrap(
            await db.rpc("my_notifications", {
              _org: orgId,
              _filter: filter,
              _limit: limit,
              _offset: 0,
            }),
          ) as AppNotification[],
        // Notification bodies do not rest on the device; titles remain
        // so the offline list still says what needs attention.
        (rows) => rows.map((row) => ({ ...row, body_ar: null, body_en: null })),
      ),
    staleTime: 15_000,
  });
}

export function unreadNotificationsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "notifications", "unread-count"],
    queryFn: () =>
      offlineRead(orgId, "notifications:unread", READ_TTL_MS.notifications, async () =>
        Number(unwrap(await db.rpc("my_unread_notifications", { _org: orgId })) ?? 0),
      ),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
}

export async function setNotificationState(
  notificationId: string,
  read: boolean | null,
  archived: boolean | null,
): Promise<void> {
  unwrap(
    await db.rpc("set_notification_state", {
      _notification: notificationId,
      _read: read,
      _archived: archived,
    }),
  );
}

export async function markAllNotificationsRead(orgId: string): Promise<number> {
  return Number(unwrap(await db.rpc("mark_all_notifications_read", { _org: orgId })) ?? 0);
}

/** Idempotent on the server; safe to call when the center opens. */
export async function generateDueInvoiceNotifications(orgId: string): Promise<number> {
  return Number(unwrap(await db.rpc("generate_due_invoice_notifications", { _org: orgId })) ?? 0);
}

export async function sendBroadcast(orgId: string, input: BroadcastInput): Promise<string> {
  return unwrap(
    await db.rpc("send_notification", {
      _org: orgId,
      _audience: input.audience,
      _branch: input.audience === "branch" ? input.branchId : null,
      _membership: null,
      _role: null,
      _title_ar: input.titleAr.trim(),
      _title_en: input.titleEn.trim(),
      _body_ar: input.bodyAr.trim() || null,
      _body_en: input.bodyEn.trim() || null,
      _severity: input.severity,
      _link_path: null,
    }),
  ) as string;
}

export function globalSearchOptions(orgId: string, query: string) {
  return queryOptions({
    queryKey: ["search", orgId, query],
    queryFn: async () =>
      unwrap(await db.rpc("global_search", { _org: orgId, _q: query, _limit: 30 })) as SearchHit[],
    enabled: query.trim().length >= 2,
    staleTime: 10_000,
  });
}

export function advancedReportOptions(
  orgId: string,
  kind: ReportKind,
  from: string,
  to: string,
  branchId: string,
) {
  return queryOptions({
    queryKey: ["org", orgId, "reports", kind, from, to, branchId],
    queryFn: async () =>
      unwrap(
        await db.rpc("advanced_report", {
          _org: orgId,
          _kind: kind,
          _from: from,
          _to: to,
          _branch: branchId || null,
        }),
      ) as AdvancedReport,
    staleTime: 30_000,
  });
}

/**
 * Export path (g31-05): the server requires reports.export on the
 * named branch (organization-wide when no branch is named) before
 * delegating to advanced_report, so CSV rows always come from this
 * call — never from the view rows already on screen.
 */
export async function exportAdvancedReport(
  orgId: string,
  kind: ReportKind,
  from: string,
  to: string,
  branchId: string,
): Promise<AdvancedReport> {
  return unwrap(
    await db.rpc("export_advanced_report", {
      _org: orgId,
      _kind: kind,
      _from: from,
      _to: to,
      _branch: branchId || null,
    }),
  ) as AdvancedReport;
}

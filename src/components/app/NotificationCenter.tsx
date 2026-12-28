import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  Bell,
  BellRing,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  buildNotificationDigestView,
  formatDigestTime,
} from "@/components/app/notification-digest";
import { runWithUndo } from "@/components/app/undo-store";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCurrentOrg } from "@/lib/current-org";
import {
  badgeLabel,
  isUnread,
  safeInternalPath,
  notificationBody,
  notificationTitle,
  SEVERITY_CLASSES,
  type AppNotification,
  type NotificationSeverity,
} from "@/lib/notifications";
import {
  generateDueInvoiceNotifications,
  markAllNotificationsRead,
  notificationsOptions,
  setNotificationState,
  unreadNotificationsOptions,
} from "@/lib/notifications-api";
import { usePrefs } from "@/lib/prefs";
import { familyNotificationTarget, parseFamilyDeepLink } from "@/lib/family";
import { classifyMemberRole } from "@/lib/role-nav";
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { useOrgPerms } from "@/lib/session";
import { cn } from "@/lib/utils";

const SEVERITY_ICONS: Record<NotificationSeverity, typeof Info> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
};

export function NotificationRow({
  notification,
  onOpen,
  onArchive,
}: {
  notification: AppNotification;
  onOpen: (n: AppNotification) => void;
  onArchive?: (n: AppNotification) => void;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const Icon = SEVERITY_ICONS[notification.severity] ?? Info;
  const body = notificationBody(notification, lang);
  const unread = isUnread(notification);
  return (
    <div
      className={cn(
        "notebook-surface group mb-2 flex items-start gap-3 px-3 py-3 transition-colors hover:border-primary",
        unread ? "border-border-green bg-chip-green/40" : "",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-12 shrink-0 items-center justify-center rounded-[14px]",
          SEVERITY_CLASSES[notification.severity] ?? SEVERITY_CLASSES.info,
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <button
        type="button"
        onClick={() => onOpen(notification)}
        className="min-w-0 flex-1 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
      >
        <span className="flex items-center gap-2">
          <span className={cn("truncate text-sm", unread ? "font-semibold" : "font-medium")}>
            {notificationTitle(notification, lang)}
          </span>
          {unread ? (
            <span
              className="size-2.5 shrink-0 rounded-full bg-margin-red"
              aria-label={t("notifications.unread")}
            />
          ) : null}
        </span>
        {body ? (
          <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{body}</span>
        ) : null}
        <span className="mt-1 block text-[11px] text-muted-foreground">
          {new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ar-EG", {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(notification.created_at))}
        </span>
      </button>
      {onArchive && !notification.archived_at ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={t("notifications.archive")}
          onClick={() => onArchive(notification)}
        >
          <Archive className="size-4" aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Header notification center: live unread badge, latest alerts,
 * mark-all-read, and a link to the full center. Opening it also
 * asks the server to generate due/overdue invoice alerts (deduped).
 */
export function NotificationCenter() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const [digestOpen, setDigestOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { membership } = useCurrentOrg();
  const orgId = membership?.organization_id ?? "";
  const perms = useOrgPerms(orgId);
  const [open, setOpen] = useState(false);
  const generatedFor = useRef<string>("");

  // No notifications.view, no requests: the unread RPC (and its
  // 60-second refetch) used to fire for every member regardless of
  // permission, including roles the database refuses.
  const canView = hasPerm(perms.rows, ORG_PERMS.notificationsView);
  const unread = useQuery({
    ...unreadNotificationsOptions(orgId),
    enabled: Boolean(orgId) && canView,
  });
  const latest = useQuery({
    ...notificationsOptions(orgId, "all", 12),
    enabled: open && Boolean(orgId) && canView,
  });

  // Grouped quiet view (ux-notifications plan): urgent first, one
  // summary card for a due digest, one honest next-summary line.
  // Replanned when the center opens or rows change; no push exists
  // behind this, and the footer line says so.
  const digestView = useMemo(
    () => buildNotificationDigestView(latest.data ?? [], new Date(), lang),
    [latest.data, lang],
  );

  const invalidate = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ["org", orgId, "notifications"] }),
    [queryClient, orgId],
  );
  const [actionError, setActionError] = useState(false);
  const markAll = useMutation({
    mutationFn: () => markAllNotificationsRead(orgId),
    onSuccess: () => {
      setActionError(false);
      invalidate();
    },
    onError: () => setActionError(true),
  });
  // Archiving is reversible: it happens at once and the shell toast
  // offers «تراجع» (unarchive) instead of a confirmation dialog.
  const archiveNotification = (id: string) => {
    void runWithUndo({
      label: t("ux.undo.notificationArchived"),
      actionLabel: t("ux.undo.action"),
      run: () => setNotificationState(id, null, true),
      reverse: () => setNotificationState(id, null, false),
      onDone: () => {
        setActionError(false);
        invalidate();
      },
    }).catch(() => setActionError(true));
  };

  useEffect(() => {
    if (!open || !orgId || generatedFor.current === orgId) return;
    generatedFor.current = orgId;
    generateDueInvoiceNotifications(orgId)
      .then((created) => {
        if (created > 0) invalidate();
      })
      .catch(() => undefined);
  }, [open, orgId, invalidate]);

  if (!orgId || (perms.rows.length > 0 && !canView)) {
    return (
      <Button variant="ghost" size="icon" disabled aria-label={t("common.notifications")}>
        <Bell className="size-5" aria-hidden />
      </Button>
    );
  }

  const count = unread.data ?? 0;
  const openNotification = (n: AppNotification) => {
    void setNotificationState(n.id, true, null)
      .then(invalidate)
      .catch(() => setActionError(true));
    setOpen(false);
    // A family notification opens the exact child+section it
    // concerns; other notifications keep their stored safe path.
    const familyTarget =
      classifyMemberRole(perms.rows) === "family" ? familyNotificationTarget(n) : null;
    const parsed = familyTarget ? parseFamilyDeepLink(familyTarget) : null;
    if (parsed?.studentId)
      void navigate({
        to: "/org/family/$studentId",
        params: { studentId: parsed.studentId },
        search: { tab: parsed.tab },
      });
    else if (parsed) void navigate({ to: "/org/family", search: { tab: parsed.tab } });
    else {
      const path = safeInternalPath(n.link_path);
      if (path) void navigate({ to: path });
    }
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={`${t("common.notifications")}${count ? ` (${count})` : ""}`}
        >
          {count > 0 ? (
            <BellRing className="size-5" aria-hidden />
          ) : (
            <Bell className="size-5" aria-hidden />
          )}
          {count > 0 ? (
            <span className="absolute -end-0.5 -top-0.5 flex size-[18px] items-center justify-center rounded-full bg-margin-red px-1 text-[10px] font-bold text-white">
              {badgeLabel(count)}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(24rem,92vw)] p-2">
        <div className="flex items-center justify-between px-2 py-1">
          <DropdownMenuLabel className="p-0 text-sm font-semibold">
            {t("notifications.title")}
          </DropdownMenuLabel>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={count === 0 || markAll.isPending}
            onClick={() => markAll.mutate()}
          >
            <CheckCheck className="size-4" aria-hidden />
            {t("notifications.markAllRead")}
          </Button>
        </div>
        <DropdownMenuSeparator />
        {actionError ? (
          <p className="px-3 py-2 text-xs text-destructive" role="alert">
            {t("notifications.actionError")}
          </p>
        ) : null}
        <div className="max-h-[60dvh] overflow-y-auto">
          {latest.isLoading ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : latest.isError ? (
            <p className="px-3 py-8 text-center text-sm text-destructive" role="alert">
              {t("notifications.loadError")}
            </p>
          ) : (latest.data ?? []).length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {t("notifications.empty")}
            </p>
          ) : (
            <>
              {digestView.immediate.length > 0 ? (
                <section aria-label={t("notifications.immediateTitle")}>
                  <h3 className="px-3 pb-1 pt-2 text-xs font-bold text-destructive">
                    {t("notifications.immediateTitle")}
                  </h3>
                  {digestView.immediate.map((n) => (
                    <NotificationRow
                      key={n.id}
                      notification={n}
                      onOpen={openNotification}
                      onArchive={(item) => archiveNotification(item.id)}
                    />
                  ))}
                </section>
              ) : null}
              {digestView.digest ? (
                <section
                  aria-label={t("notifications.digestTitle")}
                  className="mx-1 my-2 rounded-xl border bg-accent/40 p-3"
                >
                  <h3 className="text-xs font-bold">{t("notifications.digestTitle")}</h3>
                  <p className="mt-1 text-sm font-semibold leading-6">
                    {digestView.digest.summary}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2 min-h-11"
                    aria-expanded={digestOpen}
                    onClick={() => setDigestOpen((value) => !value)}
                  >
                    {digestOpen ? t("notifications.digestClose") : t("notifications.digestOpen")}
                  </Button>
                  {digestOpen
                    ? digestView.digest.groups.map((group) => (
                        <div key={group.category} className="mt-3">
                          <h4 className="px-1 text-xs font-bold text-muted-foreground">
                            {group.label} · {group.total}
                          </h4>
                          {group.items.map((n) => (
                            <NotificationRow
                              key={n.id}
                              notification={n}
                              onOpen={openNotification}
                              onArchive={(item) => archiveNotification(item.id)}
                            />
                          ))}
                          {group.overflowCount > 0 ? (
                            <p className="px-3 py-1 text-xs text-muted-foreground">
                              {t("notifications.moreInGroup", {
                                count: group.overflowCount,
                              })}
                            </p>
                          ) : null}
                        </div>
                      ))
                    : null}
                </section>
              ) : null}
              {digestView.nextDigestAt ? (
                <p className="px-3 py-2 text-xs leading-5 text-muted-foreground">
                  {t("notifications.nextDigest", {
                    time: formatDigestTime(digestView.nextDigestAt, lang),
                  })}
                  {digestView.waitingCount > 0 ? ` · ${digestView.waitingCount}` : ""}
                </p>
              ) : null}
              {digestView.rest.map((n) => (
                <NotificationRow
                  key={n.id}
                  notification={n}
                  onOpen={openNotification}
                  onArchive={(item) => archiveNotification(item.id)}
                />
              ))}
            </>
          )}
        </div>
        <p className="px-3 py-2 text-[11px] leading-5 text-muted-foreground">
          {t("notifications.inAppOnly")}
        </p>
        <DropdownMenuSeparator />
        <Button asChild variant="ghost" className="w-full" onClick={() => setOpen(false)}>
          <Link to="/org/notifications">{t("notifications.viewAll")}</Link>
        </Button>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

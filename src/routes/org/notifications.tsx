import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArchiveRestore, BellRing, CheckCheck, MailOpen, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { Squiggle, StampCircle, StatusChip } from "@/components/app/notebook";
import { NotificationRow } from "@/components/app/NotificationCenter";
import { runWithUndo } from "@/components/app/undo-store";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { ConfirmAction } from "@/components/org/shared";
import { RequireOrg } from "@/components/org/RequireOrg";
import { FilterSelect, SelectField, TextField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { errorKey } from "@/lib/errors";
import { familyNotificationTarget, parseFamilyDeepLink } from "@/lib/family";
import { classifyMemberRole } from "@/lib/role-nav";
import {
  EMPTY_BROADCAST,
  isBroadcastDirty,
  safeInternalPath,
  sanitizeBroadcastInput,
  validateBroadcast,
  type AppNotification,
  type BroadcastInput,
  type NotificationFilter,
  type NotificationSeverity,
} from "@/lib/notifications";
import {
  markAllNotificationsRead,
  notificationsOptions,
  sendBroadcast,
  setNotificationState,
  unreadNotificationsOptions,
} from "@/lib/notifications-api";
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import { useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/notifications")({
  head: () => ({ meta: [{ title: "الإشعارات | مدرستي" }] }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("notifications.title")}
      subtitle={t("notifications.subtitle")}
      perm={ORG_PERMS.notificationsView}
    >
      {(orgId) => <Notifications orgId={orgId} />}
    </RequireOrg>
  );
}

const FILTERS: readonly NotificationFilter[] = ["all", "unread", "read", "archived"];
const SEVERITIES: readonly NotificationSeverity[] = ["info", "success", "warning", "danger"];

function Notifications({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState<BroadcastInput>(EMPTY_BROADCAST);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = isBroadcastDirty(form);
  // Dirty guard (phase-09/10/11 pattern): warn before leaving with an
  // unsent draft; discarding asks first; pending blocks edits.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const list = useQuery(notificationsOptions(orgId, filter, 200));
  const unread = useQuery(unreadNotificationsOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const canSend = hasPerm(perms.rows, ORG_PERMS.notificationsSend);

  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: ["org", orgId, "notifications"] });
  const state = useMutation({
    mutationFn: (input: { id: string; read: boolean | null; archived: boolean | null }) =>
      setNotificationState(input.id, input.read, input.archived),
    onSuccess: invalidate,
    onError: (error) => setFormError(t(errorKey(error))),
  });
  const markAll = useMutation({
    mutationFn: () => markAllNotificationsRead(orgId),
    onSuccess: () => {
      setNotice(t("notifications.allRead"));
      invalidate();
    },
    onError: (error) => setFormError(t(errorKey(error))),
  });
  const broadcast = useMutation({
    mutationFn: () => sendBroadcast(orgId, sanitizeBroadcastInput(form)),
    onSuccess: () => {
      setNotice(t("notifications.sent"));
      setForm(EMPTY_BROADCAST);
      invalidate();
    },
    onError: (error) => setFormError(t(errorKey(error))),
  });

  const openNotification = (n: AppNotification) => {
    state.mutate({ id: n.id, read: true, archived: null });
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

  const submitBroadcast = () => {
    // Strip bidi controls before validation/storage (pentest3 #12):
    // what is stored never carries directional spoofing characters.
    const clean = sanitizeBroadcastInput(form);
    setForm(clean);
    const problem = validateBroadcast(clean);
    if (problem) {
      setFormError(t(`notifications.validation.${problem}`));
      return;
    }
    setFormError(null);
    broadcast.mutate();
  };

  const rows = list.data ?? [];

  return (
    <div className="space-y-6">
      {notice ? (
        <Alert>
          <BellRing className="size-4" aria-hidden />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {formError && !canSend ? (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <DaftarMascot pose="bell" className="size-16" />
        {(unread.data ?? 0) > 0 ? <StatusChip tone="rose">{unread.data}</StatusChip> : null}
        <Tabs value={filter} onValueChange={(value) => setFilter(value as NotificationFilter)}>
          <TabsList aria-label={t("notifications.filter")}>
            {FILTERS.map((value) => (
              <TabsTrigger key={value} value={value}>
                {t(`notifications.filters.${value}`)}
                {value === "unread" && (unread.data ?? 0) > 0 ? ` (${unread.data})` : ""}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Button
          type="button"
          variant="outline"
          className="ms-auto"
          disabled={(unread.data ?? 0) === 0 || markAll.isPending}
          onClick={() => markAll.mutate()}
        >
          <CheckCheck className="size-4" aria-hidden />
          {t("notifications.markAllRead")}
        </Button>
      </div>

      <Card>
        <CardContent className="p-2 sm:p-3">
          {list.isLoading ? (
            <LoadingState />
          ) : list.isError ? (
            <ErrorState title={t("notifications.loadError")} onRetry={() => void list.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState title={t("notifications.empty")} hint={t("notifications.emptyHint")} />
          ) : (
            <ul>
              {rows.map((n) => (
                <li key={n.id} className="flex items-center gap-1">
                  <div className="min-w-0 flex-1">
                    <NotificationRow
                      notification={n}
                      onOpen={openNotification}
                      onArchive={(item) => {
                        void runWithUndo({
                          label: t("ux.undo.notificationArchived"),
                          actionLabel: t("ux.undo.action"),
                          run: () => setNotificationState(item.id, null, true),
                          reverse: () => setNotificationState(item.id, null, false),
                          onDone: invalidate,
                        }).catch((error: unknown) => setFormError(t(errorKey(error))));
                      }}
                    />
                  </div>
                  {n.archived_at ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("notifications.unarchive")}
                      onClick={() => state.mutate({ id: n.id, read: null, archived: false })}
                    >
                      <ArchiveRestore className="size-4" aria-hidden />
                    </Button>
                  ) : n.read_at ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("notifications.markUnread")}
                      onClick={() => state.mutate({ id: n.id, read: false, archived: null })}
                    >
                      <MailOpen className="size-4" aria-hidden />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {rows.length > 0 ? (
            <div className="flex flex-col items-center gap-1 py-4 text-center">
              <p className="text-sm font-semibold text-muted-foreground">
                — {t("notifications.endOfList")} —
              </p>
              <Squiggle className="w-24" />
              <StampCircle className="size-14 text-[10px]">{t("common.sudanStamp")}</StampCircle>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {canSend ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Send className="size-5" aria-hidden />
              {t("notifications.broadcastTitle")}
              {dirty ? <Badge variant="outline">{t("notifications.unsavedChanges")}</Badge> : null}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {formError ? (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            <fieldset disabled={broadcast.isPending} className="grid gap-4 sm:grid-cols-2">
              <FilterSelect
                label={t("notifications.audience")}
                value={form.audience}
                onChange={(value) =>
                  setForm({ ...form, audience: value as BroadcastInput["audience"] })
                }
                options={[
                  { value: "organization", label: t("notifications.audiences.organization") },
                  { value: "branch", label: t("notifications.audiences.branch") },
                ]}
              />
              {form.audience === "branch" ? (
                <SelectField
                  id="broadcast-branch"
                  label={t("notifications.branch")}
                  value={form.branchId}
                  onChange={(value) => setForm({ ...form, branchId: value })}
                  options={(branches.data ?? [])
                    .filter((branch) => branch.status === "active")
                    .map((branch) => ({ value: branch.id, label: branch.name }))}
                />
              ) : (
                <FilterSelect
                  label={t("notifications.severity")}
                  value={form.severity}
                  onChange={(value) =>
                    setForm({ ...form, severity: value as NotificationSeverity })
                  }
                  options={SEVERITIES.map((value) => ({
                    value,
                    label: t(`notifications.severities.${value}`),
                  }))}
                />
              )}
              <TextField
                id="broadcast-title-ar"
                label={t("notifications.titleAr")}
                value={form.titleAr}
                onChange={(value) => setForm({ ...form, titleAr: value })}
              />
              <TextField
                id="broadcast-title-en"
                label={t("notifications.titleEn")}
                value={form.titleEn}
                onChange={(value) => setForm({ ...form, titleEn: value })}
              />
              <div className="space-y-2">
                <Label htmlFor="broadcast-body-ar">{t("notifications.bodyAr")}</Label>
                <Textarea
                  id="broadcast-body-ar"
                  value={form.bodyAr}
                  maxLength={600}
                  onChange={(event) => setForm({ ...form, bodyAr: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="broadcast-body-en">{t("notifications.bodyEn")}</Label>
                <Textarea
                  id="broadcast-body-en"
                  value={form.bodyEn}
                  maxLength={600}
                  onChange={(event) => setForm({ ...form, bodyEn: event.target.value })}
                />
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={broadcast.isPending || !dirty}
                onClick={submitBroadcast}
              >
                <Send className="size-4 rtl:-scale-x-100" aria-hidden />
                {broadcast.isPending ? t("common.loading") : t("notifications.send")}
              </Button>
              {dirty ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={broadcast.isPending}
                  onClick={() => setConfirmDiscard(true)}
                >
                  {t("notifications.discard")}
                </Button>
              ) : null}
            </div>
            <ConfirmAction
              open={confirmDiscard}
              onOpenChange={setConfirmDiscard}
              title={t("notifications.discardTitle")}
              body={t("notifications.discardConfirm")}
              confirmLabel={t("notifications.discard")}
              onConfirm={() => {
                setConfirmDiscard(false);
                setForm(EMPTY_BROADCAST);
                setFormError(null);
              }}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

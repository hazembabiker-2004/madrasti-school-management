import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import { DaftarMascot } from "@/components/madrasti/mosaic-welcome";
import {
  Btn,
  Card,
  IconBadge,
  rtl,
  Screen,
  SectionTitle,
  Squiggle,
  Stamp,
  StateView,
  StatusChip,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import {
  fetchNotifications,
  markAllRead,
  setNotificationState,
  type AppNotification,
} from "@/lib/madrasti/api";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { t } from "@/lib/madrasti/i18n";
import {
  arabicDigits,
  notificationPlanSettings,
  planNotifications,
  type DigestBundle,
} from "@/lib/madrasti/notification-plan";
import { notificationTarget } from "@/lib/madrasti/family";
import { persona } from "@/lib/madrasti/roles";
import { stripBidiControls } from "@/lib/madrasti/logic";
import { QueueFullError, ScopeChangedError } from "@/lib/madrasti/offline-core";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function NotificationsScreen() {
  const { org, locale, identityKey, perms, can } = useSession();
  const { preferences } = useComfort();
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Local reflection of queued (offline) changes, so a notification
  // marked read without a connection looks read immediately instead of
  // reappearing from the cached list until sync.
  const [overrides, setOverrides] = useState<
    Record<string, { read?: boolean; archived?: boolean }>
  >({});
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const state = useAsync<AppNotification[]>(
    async (emit) => (orgId ? fetchNotifications(orgId, emit) : []),
    [orgId, identityKey],
  );
  // Local overrides belong to one user+organization (wave335 Expo-1);
  // never carry them (or a notice) across a session switch in the same
  // organization. Reset during render: no frame paints the previous
  // user's overrides under the new session.
  const [stateIdentity, setStateIdentity] = useState(identityKey);
  const identityRef = useRef(identityKey);
  useEffect(() => {
    identityRef.current = identityKey;
  }, [identityKey]);
  if (stateIdentity !== identityKey) {
    setStateIdentity(identityKey);
    setOverrides({});
    setNotice(null);
    setBusy(false);
  }
  const rows = (state.data ?? [])
    .map((row) => {
      const override = overrides[row.id];
      if (!override) return row;
      return {
        ...row,
        read_at: override.read ? (row.read_at ?? new Date().toISOString()) : row.read_at,
        archived_at: override.archived
          ? (row.archived_at ?? new Date().toISOString())
          : row.archived_at,
      };
    })
    .filter((row) => !row.archived_at);

  // Quiet, grouped plan (audit item 13): urgent at the top, the rest
  // in Arabic/English digests at known times, quiet hours holding
  // everything except danger. Inside the app only -- no push claim.
  const plan = planNotifications(rows, {
    now,
    settings: notificationPlanSettings(preferences.quietHours),
  });
  const readRows = rows.filter((row) => row.read_at);
  const clockLabel = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale === "ar" ? "ar-SD" : "en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Africa/Khartoum",
    });
  const countLabel = (count: number) => (locale === "ar" ? arabicDigits(count) : String(count));

  function bundleSection(bundle: DigestBundle<AppNotification>) {
    return (
      <View key={bundle.releaseAt} style={{ gap: 14 }}>
        <Text style={[styles.strong, dir.align]} accessibilityRole="header">
          {bundle.isDue
            ? t(locale, "notifDigestDue")
            : t(locale, "notifDigestScheduled").replace("{time}", clockLabel(bundle.releaseAt))}
          {" · "}
          {locale === "ar" ? bundle.summaryAr : bundle.summaryEn}
        </Text>
        {bundle.groups.map((group) => (
          <View key={group.category} style={{ gap: 14 }}>
            <Text style={[styles.muted, dir.align]}>
              {locale === "ar" ? group.labelAr : group.labelEn}
              {group.total > 1 ? ` ×${countLabel(group.total)}` : ""}
            </Text>
            {group.items.map((item) => row(item.notification))}
          </View>
        ))}
      </View>
    );
  }

  async function act(
    action: () => Promise<{ queued: boolean }>,
    override?: Record<string, { read?: boolean; archived?: boolean }>,
  ): Promise<boolean> {
    if (busy) return false;
    const forIdentity = identityKey;
    setBusy(true);
    setNotice(null);
    try {
      const outcome = await action();
      // A session switch mid-action: never apply the previous user's
      // override/notice under the new session (Expo-1).
      if (identityRef.current !== forIdentity) return false;
      if (outcome.queued) {
        if (override) setOverrides((prev) => ({ ...prev, ...override }));
        setNotice(t(locale, "savedLocally"));
      } else {
        state.reload();
      }
      return true;
    } catch (err) {
      if (identityRef.current !== forIdentity) return false;
      setNotice(
        t(
          locale,
          err instanceof ScopeChangedError
            ? "scopeChanged"
            : err instanceof QueueFullError
              ? "queueFull"
              : "error",
        ),
      );
      return false;
    } finally {
      if (identityRef.current === forIdentity) setBusy(false);
    }
  }

  // A notification opens the place it is about (absence →
  // attendance, published grades → results, invoice → fees,
  // invitation → the invitation screen), then marks itself read.
  // Family accounts land on the child's section; staff land on the
  // working screen their permission opens; anything else stays here.
  // The destination re-checks permission/link server-side, so a
  // stale or foreign target can only reach its honest denied state.
  function openNotification(notification: AppNotification) {
    void act(() => setNotificationState(orgId, notification.id, true, null), {
      [notification.id]: { read: true },
    });
    const target = notificationTarget(notification);
    if (target.route === "invitations") {
      router.push("/invitations");
      return;
    }
    if (target.route === "notifications") return;
    if (persona(perms) === "family") {
      if (target.route === "family-child") {
        router.push({
          pathname: "/family/[studentId]",
          params: { studentId: target.studentId, section: target.section },
        });
      } else {
        router.push({ pathname: "/(tabs)/me", params: { section: target.section } });
      }
      return;
    }
    if (target.section === "attendance" && (can("attendance.view") || can("attendance.record"))) {
      router.push("/(tabs)/attendance");
    } else if (target.section === "results" && can("grades.view")) {
      router.push("/(tabs)/results");
    } else if (target.section === "fees" && can("finance.view")) {
      router.push("/invoices");
    }
  }

  function row(notification: AppNotification) {
    // Notification text is user/org-controlled: Bidi-stripped at
    // display (pentest5), including the accessibility label.
    const title = stripBidiControls(
      locale === "ar" ? notification.title_ar : notification.title_en,
    );
    const bodyRaw = locale === "ar" ? notification.body_ar : notification.body_en;
    const body = bodyRaw ? stripBidiControls(bodyRaw) : bodyRaw;
    return (
      <Card key={notification.id}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={() => openNotification(notification)}
        >
          <View style={[dir.row, { gap: 10, alignItems: "center" }]}>
            <IconBadge kind="bell" tone={notification.read_at ? "sand" : "lavender"} size={48} />
            <Text style={[styles.strong, dir.align, { flex: 1 }]}>{title}</Text>
            {!notification.read_at ? (
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: colors.marginRed,
                }}
              />
            ) : null}
          </View>
          {body ? <Text style={[styles.muted, dir.align]}>{body}</Text> : null}
          <Text style={[styles.muted, dir.align]}>
            {new Date(notification.created_at).toLocaleString(locale === "ar" ? "ar-SD" : "en-US")}
          </Text>
        </Pressable>
        <Btn
          label={t(locale, "archive")}
          tone="ghost"
          live
          busy={busy}
          busyLabel={t(locale, "actionWorking")}
          successLabel={t(locale, "actionDone")}
          errorLabel={t(locale, "actionFailed")}
          disabled={busy}
          onPress={() =>
            act(() => setNotificationState(orgId, notification.id, null, true), {
              [notification.id]: { archived: true },
            })
          }
        />
      </Card>
    );
  }

  return (
    <Screen
      locale={locale}
      title={t(locale, "notifications")}
      action={
        rows.some((r) => !r.read_at) ? (
          <Btn
            label={t(locale, "markAllRead")}
            tone="ghost"
            live
            busy={busy}
            busyLabel={t(locale, "actionWorking")}
            successLabel={t(locale, "actionDone")}
            errorLabel={t(locale, "actionFailed")}
            disabled={busy}
            onPress={() =>
              act(
                () => markAllRead(orgId),
                Object.fromEntries(rows.map((row) => [row.id, { read: true }])),
              )
            }
          />
        ) : undefined
      }
    >
      <DaftarHelp
        screen="notifications"
        locale={locale}
        persona={persona(perms)}
        error={Boolean(state.error)}
      />
      <View style={[dir.row, { alignItems: "center", justifyContent: "space-between" }]}>
        <StatusChip
          label={`${rows.filter((r) => !r.read_at).length} ${t(locale, "unread")}`}
          tone="lavender"
          icon="bell"
        />
        <DaftarMascot size={64} pose="bell" />
      </View>
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={[styles.strong, dir.align]}>
          {notice}
        </Text>
      ) : null}
      {state.loading && !state.data ? (
        <StateView
          locale={locale}
          kind="loading"
          orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
        />
      ) : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}
      {!state.loading && !state.error && rows.length === 0 ? (
        <StateView locale={locale} kind="empty" />
      ) : null}
      {!state.error && rows.length > 0 ? (
        <Card>
          <Text style={[styles.strong, dir.align]} accessibilityLiveRegion="polite">
            {locale === "ar" ? plan.pendingSummaryAr : plan.pendingSummaryEn}
          </Text>
          {plan.quiet.inQuietHours && plan.quiet.endsAt ? (
            <Text style={[styles.muted, dir.align]}>
              {t(locale, "notifQuietNow").replace(
                "{time}",
                clockLabel(plan.quiet.endsAt.toISOString()),
              )}
            </Text>
          ) : null}
          {plan.duplicateCount > 0 ? (
            <Text style={[styles.muted, dir.align]}>
              {t(locale, "notifDuplicates").replace("{count}", countLabel(plan.duplicateCount))}
            </Text>
          ) : null}
          <Text style={[styles.muted, dir.align]}>{t(locale, "notifNoPush")}</Text>
        </Card>
      ) : null}
      {plan.immediate.length > 0 ? (
        <View style={{ gap: 14 }}>
          <SectionTitle>{t(locale, "notifImportantNow")}</SectionTitle>
          {plan.immediate.map((item) => row(item.notification))}
        </View>
      ) : null}
      {plan.digestDue ? bundleSection(plan.digestDue) : null}
      {plan.scheduled.map(bundleSection)}
      {readRows.length > 0 ? (
        <View style={{ gap: 14 }}>
          <SectionTitle>{t(locale, "notifReadBefore")}</SectionTitle>
          {readRows.map(row)}
        </View>
      ) : null}
      {!state.loading && !state.error && rows.length > 0 ? (
        <View style={{ alignItems: "center", gap: 8, paddingVertical: 8 }}>
          <Squiggle width={140} />
          <Text style={styles.muted}>— {t(locale, "noMoreNotifications")} —</Text>
          <Stamp label={t(locale, "stampSudan")} />
        </View>
      ) : null}
    </Screen>
  );
}

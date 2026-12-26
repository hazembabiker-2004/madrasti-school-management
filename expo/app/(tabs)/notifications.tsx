import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import {
  Btn,
  Card,
  rtl,
  Screen,
  StateView,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import {
  fetchNotifications,
  markAllRead,
  setNotificationState,
  type AppNotification,
} from "@/lib/madrasti/api";
import { t } from "@/lib/madrasti/i18n";
import { stripBidiControls } from "@/lib/madrasti/logic";
import { QueueFullError, ScopeChangedError } from "@/lib/madrasti/offline-core";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function NotificationsScreen() {
  const { org, locale, identityKey } = useSession();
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
  const state = useAsync(
    async () => (orgId ? fetchNotifications(orgId) : []),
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

  async function act(
    action: () => Promise<{ queued: boolean }>,
    override?: Record<string, { read?: boolean; archived?: boolean }>,
  ) {
    if (busy) return;
    const forIdentity = identityKey;
    setBusy(true);
    setNotice(null);
    try {
      const outcome = await action();
      // A session switch mid-action: never apply the previous user's
      // override/notice under the new session (Expo-1).
      if (identityRef.current !== forIdentity) return;
      if (outcome.queued) {
        if (override) setOverrides((prev) => ({ ...prev, ...override }));
        setNotice(t(locale, "savedLocally"));
      } else {
        state.reload();
      }
    } catch (err) {
      if (identityRef.current !== forIdentity) return;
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
    } finally {
      if (identityRef.current === forIdentity) setBusy(false);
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
          onPress={() =>
            void act(() => setNotificationState(orgId, notification.id, true, null), {
              [notification.id]: { read: true },
            })
          }
        >
          <View style={[dir.row, { gap: 8, alignItems: "center" }]}>
            {!notification.read_at ? (
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: colors.primary,
                }}
              />
            ) : null}
            <Text style={[styles.strong, dir.align, { flex: 1 }]}>{title}</Text>
          </View>
          {body ? <Text style={[styles.muted, dir.align]}>{body}</Text> : null}
          <Text style={[styles.muted, dir.align]}>
            {new Date(notification.created_at).toLocaleString(locale === "ar" ? "ar-SD" : "en-US")}
          </Text>
        </Pressable>
        <Btn
          label={t(locale, "archive")}
          tone="ghost"
          disabled={busy}
          onPress={() =>
            void act(() => setNotificationState(orgId, notification.id, null, true), {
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
            disabled={busy}
            onPress={() =>
              void act(
                () => markAllRead(orgId),
                Object.fromEntries(rows.map((row) => [row.id, { read: true }])),
              )
            }
          />
        ) : undefined
      }
    >
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={[styles.strong, dir.align]}>
          {notice}
        </Text>
      ) : null}
      {state.loading ? (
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
      {rows.map(row)}
    </Screen>
  );
}

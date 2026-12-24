import { useState } from "react";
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
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function NotificationsScreen() {
  const { org, locale } = useSession();
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const [busy, setBusy] = useState(false);
  const state = useAsync(async () => (orgId ? fetchNotifications(orgId) : []), [orgId]);
  const rows = (state.data ?? []).filter((row) => !row.archived_at);

  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      state.reload();
    } finally {
      setBusy(false);
    }
  }

  function row(notification: AppNotification) {
    const title = locale === "ar" ? notification.title_ar : notification.title_en;
    const body = locale === "ar" ? notification.body_ar : notification.body_en;
    return (
      <Card key={notification.id}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={() => void act(() => setNotificationState(notification.id, true, null))}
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
          onPress={() => void act(() => setNotificationState(notification.id, null, true))}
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
            onPress={() => void act(() => markAllRead(orgId))}
          />
        ) : undefined
      }
    >
      {state.loading ? <StateView locale={locale} kind="loading" /> : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}
      {!state.loading && !state.error && rows.length === 0 ? (
        <StateView locale={locale} kind="empty" />
      ) : null}
      {rows.map(row)}
    </Screen>
  );
}

import { Redirect, Tabs } from "expo-router";
import { useEffect, useState } from "react";
import { Text, type ColorValue } from "react-native";

import { colors } from "@/components/madrasti/ui";
import { fetchUnreadCount } from "@/lib/madrasti/api";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";

function TabIcon({ glyph, color }: { glyph: string; color: ColorValue }) {
  return <Text style={{ fontSize: 20, color }}>{glyph}</Text>;
}

export default function TabsLayout() {
  const { ready, session, org, locale } = useSession();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    if (!org) return;
    let alive = true;
    const load = () =>
      fetchUnreadCount(org.organization_id)
        .then((count) => {
          if (alive) setUnread(count);
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [org]);

  if (ready && !session) return <Redirect href="/login" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { minHeight: 60, paddingBottom: 6 },
        tabBarLabelStyle: { fontSize: 12, fontWeight: "700" },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t(locale, "dashboard"),
          tabBarIcon: ({ color }) => <TabIcon glyph="⌂" color={color} />,
        }}
      />
      <Tabs.Screen
        name="attendance"
        options={{
          title: t(locale, "attendance"),
          tabBarIcon: ({ color }) => <TabIcon glyph="✓" color={color} />,
        }}
      />
      <Tabs.Screen
        name="timetable"
        options={{
          title: t(locale, "timetable"),
          tabBarIcon: ({ color }) => <TabIcon glyph="▦" color={color} />,
        }}
      />
      <Tabs.Screen
        name="results"
        options={{
          title: t(locale, "results"),
          tabBarIcon: ({ color }) => <TabIcon glyph="★" color={color} />,
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          title: t(locale, "notifications"),
          tabBarBadge: unread > 0 ? unread : undefined,
          tabBarIcon: ({ color }) => <TabIcon glyph="◉" color={color} />,
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: t(locale, "more"),
          tabBarIcon: ({ color }) => <TabIcon glyph="≡" color={color} />,
        }}
      />
    </Tabs>
  );
}

import { Redirect, Tabs } from "expo-router";
import { useEffect, useState } from "react";
import type { ColorValue } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { useMadrastiColors, fontFamily } from "@/components/madrasti/ui";
import { fetchUnreadCount } from "@/lib/madrasti/api";
import { scaledFontSize, scaledLineHeight } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { resolveDirection } from "@/lib/madrasti/direction";
import { t } from "@/lib/madrasti/i18n";
import { visibleTabs } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";

type TabKind = "morning" | "mine" | "register" | "timetable" | "results" | "notices" | "index";

/**
 * One drawn set, from the school office rather than a glyph font:
 * register cover, the student's own page in the register, كشف with its
 * tick, wall timetable grid, results sheet with a stamp, notice board,
 * and the index tabs of a file.
 */
function TabIcon({ kind, color }: { kind: TabKind; color: ColorValue }) {
  const stroke = { stroke: color, strokeWidth: 1.8, fill: "none" } as const;
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24">
      {kind === "morning" ? (
        <>
          <Rect x={5} y={3} width={14} height={18} rx={2} {...stroke} />
          <Path d="M8 3v18M11 8h5M11 12h5" {...stroke} />
        </>
      ) : kind === "mine" ? (
        <>
          <Rect x={5} y={3} width={14} height={18} rx={2} {...stroke} />
          <Circle cx={12} cy={10} r={2.6} {...stroke} />
          <Path d="M8 18c.8-2 2.2-3 4-3s3.2 1 4 3" {...stroke} />
        </>
      ) : kind === "register" ? (
        <>
          <Rect x={4} y={4} width={16} height={16} rx={2} {...stroke} />
          <Path d="M8 12.5l2.6 2.6L16 9.5" {...stroke} />
        </>
      ) : kind === "timetable" ? (
        <>
          <Rect x={3} y={5} width={18} height={14} rx={1} {...stroke} />
          <Path d="M3 10h18M3 15h18M9 5v14M15 5v14" {...stroke} />
        </>
      ) : kind === "results" ? (
        <>
          <Path d="M6 3h9l4 4v14H6z" {...stroke} />
          <Path d="M9 9h6M9 13h6" {...stroke} />
          <Circle cx={16} cy={17} r={2.6} {...stroke} />
        </>
      ) : kind === "notices" ? (
        <>
          <Rect x={4} y={4} width={16} height={13} rx={1} {...stroke} />
          <Path d="M8 8h8M8 12h5M12 17v4" {...stroke} />
          <Circle cx={12} cy={4} r={1.4} {...stroke} />
        </>
      ) : (
        <>
          <Path d="M5 4h11v16H5zM16 8h3v12h-3M8 8h5M8 12h5" {...stroke} />
        </>
      )}
    </Svg>
  );
}

export default function TabsLayout() {
  const { ready, session, org, locale, perms } = useSession();
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    // The badge belongs to one organization; clear it on switch
    // instead of showing the previous organization's count.
    setUnread(0);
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

  // Role-shaped tabs (audit gap 1): a student/guardian never sees the
  // register, timetable or results tabs, and nobody sees a tab their
  // permission does not open. Hiding is UX only — each screen keeps
  // its own permission gate before any fetch, so a deep link to a
  // hidden tab still lands on the denied state. Permissions commit
  // fail-closed with the org, so a failed permission load shrinks the
  // tabs instead of showing the previous member's.
  const tabs = visibleTabs(perms);
  const tabHref = (key: (typeof tabs)[number]) => (tabs.includes(key) ? undefined : null);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          direction: resolveDirection(locale).direction,
          minHeight: effective.simpleMode ? 76 : 64,
          paddingBottom: 6,
          backgroundColor: colors.card,
          borderTopColor: colors.border,
        },
        tabBarLabelStyle: {
          // In-app font step; the OS scale applies on top, and the
          // bar grows (minHeight) instead of clipping the label.
          fontSize: scaledFontSize(12, effective),
          lineHeight: scaledLineHeight(12, effective),
          fontWeight: "700",
          fontFamily: fontFamily.bold,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t(locale, "dashboard"),
          tabBarIcon: ({ color }) => <TabIcon kind="morning" color={color} />,
        }}
      />
      <Tabs.Screen
        name="me"
        options={{
          title: t(locale, "myPage"),
          href: tabHref("me"),
          tabBarIcon: ({ color }) => <TabIcon kind="mine" color={color} />,
        }}
      />
      <Tabs.Screen
        name="attendance"
        options={{
          title: t(locale, "attendance"),
          href: tabHref("attendance"),
          tabBarIcon: ({ color }) => <TabIcon kind="register" color={color} />,
        }}
      />
      <Tabs.Screen
        name="timetable"
        options={{
          title: t(locale, "timetable"),
          href: tabHref("timetable"),
          tabBarIcon: ({ color }) => <TabIcon kind="timetable" color={color} />,
        }}
      />
      <Tabs.Screen
        name="results"
        options={{
          title: t(locale, "results"),
          href: tabHref("results"),
          tabBarIcon: ({ color }) => <TabIcon kind="results" color={color} />,
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          title: t(locale, "notifications"),
          tabBarBadge: unread > 0 ? unread : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.stamp, color: colors.onPrimary },
          tabBarIcon: ({ color }) => <TabIcon kind="notices" color={color} />,
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: t(locale, "more"),
          tabBarIcon: ({ color }) => <TabIcon kind="index" color={color} />,
        }}
      />
    </Tabs>
  );
}

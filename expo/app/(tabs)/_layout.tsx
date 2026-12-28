import { Redirect, Tabs } from "expo-router";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useState } from "react";
import { Pressable, Text, View, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { chipColors, fontFamily, useMadrastiColors } from "@/components/madrasti/ui";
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

/**
 * Bottom navigation of the 16 images (SPEC §5): cream card bar with
 * rounded top corners, the active tab inside a green pastel pill with
 * a small red margin line under it, red count badge on notices.
 * Role-hidden tabs stay hidden (visibleTabs is the same authority the
 * hrefs use); every tab keeps its title/icon/accessibility label.
 */
function NotebookTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  visible,
  locale,
}: BottomTabBarProps & { visible: readonly string[]; locale: "ar" | "en" }) {
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const insets = useSafeAreaInsets();
  const active = chipColors(colors, "green");
  const routes = state.routes.filter(
    (route) =>
      route.name === "index" ||
      route.name === "notifications" ||
      route.name === "more" ||
      visible.includes(route.name),
  );
  return (
    <View
      style={{
        direction: resolveDirection(locale).direction,
        flexDirection: "row",
        backgroundColor: colors.card,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        paddingTop: 8,
        paddingHorizontal: 6,
        paddingBottom: Math.max(insets.bottom, 8),
        shadowColor: colors.inkNavy,
        shadowOffset: { width: 0, height: -2 },
        shadowOpacity: 0.07,
        shadowRadius: 10,
        elevation: 4,
      }}
    >
      {routes.map((route) => {
        const options = descriptors[route.key]?.options;
        const focused = state.index === state.routes.indexOf(route);
        const label = typeof options?.title === "string" ? options.title : route.name;
        const badge = options?.tabBarBadge;
        const onPress = () => {
          const event = emitter.emit({
            type: "tabPress",
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        };
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: focused }}
            onPress={onPress}
            style={{ flex: 1, alignItems: "center", minHeight: effective.simpleMode ? 64 : 56 }}
          >
            <View
              style={{
                alignItems: "center",
                gap: 2,
                borderRadius: 16,
                paddingHorizontal: 10,
                paddingVertical: 5,
                backgroundColor: focused ? active.backgroundColor : "transparent",
              }}
            >
              <View>
                {options?.tabBarIcon?.({
                  focused,
                  color: focused ? colors.primary : colors.muted,
                  size: 24,
                })}
                {badge !== undefined && badge !== null && Number(badge) > 0 ? (
                  <View
                    style={{
                      position: "absolute",
                      top: -5,
                      insetInlineEnd: -10,
                      minWidth: 18,
                      height: 18,
                      borderRadius: 9,
                      backgroundColor: colors.marginRed,
                      alignItems: "center",
                      justifyContent: "center",
                      paddingHorizontal: 4,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.onPrimary,
                        fontSize: scaledFontSize(11, effective),
                        lineHeight: scaledLineHeight(11, effective),
                        fontWeight: "800",
                        fontFamily: fontFamily.bold,
                      }}
                    >
                      {badge}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                style={{
                  color: focused ? colors.primary : colors.muted,
                  fontSize: scaledFontSize(11, effective),
                  lineHeight: scaledLineHeight(11, effective),
                  fontWeight: "700",
                  fontFamily: fontFamily.bold,
                }}
              >
                {label}
              </Text>
              <View
                style={{
                  width: 18,
                  height: 3,
                  borderRadius: 999,
                  backgroundColor: focused ? colors.marginRed : "transparent",
                }}
              />
            </View>
          </Pressable>
        );
      })}
    </View>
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
      tabBar={(props) => <NotebookTabBar {...props} visible={tabs} locale={locale} />}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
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

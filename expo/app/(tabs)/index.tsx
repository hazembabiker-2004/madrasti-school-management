import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import {
  Card,
  IconBadge,
  AvatarInitials,
  KpiCard,
  rtl,
  Screen,
  SectionTitle,
  Stamp,
  StateView,
  StatusChip,
  useMadrastiColors,
  useMadrastiStyles,
  type ChipTone,
  type GlyphKind,
} from "@/components/madrasti/ui";
import { WelcomeMosaic } from "@/components/madrasti/mosaic-welcome";
import {
  fetchSections,
  fetchSubjects,
  fetchTerms,
  fetchTimetable,
  fetchUnreadCount,
} from "@/lib/madrasti/api";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import { dayName, formatNumber, stripBidiControls } from "@/lib/madrasti/logic";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { homeShortcuts, persona, type ShortcutKey } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";
import { instantParts } from "@/lib/madrasti/live-ux";
import { useAsync } from "@/lib/madrasti/use-async";

/** Explicit names for today's tasks; the first shortcut is the one
 *  primary button, the rest stay ghost (audit: one primary per screen). */
const SHORTCUTS: Record<
  ShortcutKey,
  { label: MessageKey; route: string; icon: GlyphKind; tone: ChipTone }
> = {
  register: { label: "openRegister", route: "/(tabs)/attendance", icon: "check", tone: "green" },
  attendance: {
    label: "viewAttendanceToday",
    route: "/(tabs)/attendance",
    icon: "check",
    tone: "green",
  },
  invoices: { label: "invoices", route: "/invoices", icon: "wallet", tone: "rose" },
  timetable: { label: "openTimetable", route: "/(tabs)/timetable", icon: "calendar", tone: "blue" },
  results: { label: "openResults", route: "/(tabs)/results", icon: "chart", tone: "amber" },
  me: { label: "openMyPage", route: "/(tabs)/me", icon: "people", tone: "lavender" },
  notifications: {
    label: "openNotifications",
    route: "/(tabs)/notifications",
    icon: "bell",
    tone: "lavender",
  },
  search: { label: "searchSchool", route: "/search", icon: "search", tone: "blue" },
};

export default function DashboardScreen() {
  const { ctx, org, locale, can, canIn, perms, error, reload } = useSession();
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const { effective } = useComfort();
  const orgId = org?.organization_id ?? "";
  // Pentest3-5: today's lessons are timetable data -- never fetch or
  // serve them from the offline cache without timetable.view.
  const canViewTimetable = can("timetable.view");
  const state = useAsync<{
    unread: number;
    sections: number;
    todayLessons: { id: string; period: number; subject: string; section: string }[];
    today: number;
  } | null>(
    async (emit) => {
      if (!orgId) return null;
      type Parts = {
        unread: number;
        terms: Awaited<ReturnType<typeof fetchTerms>>;
        allSections: Awaited<ReturnType<typeof fetchSections>>;
        subjects: Awaited<ReturnType<typeof fetchSubjects>>;
        entries: Awaited<ReturnType<typeof fetchTimetable>>;
      };
      type Home = {
        unread: number;
        sections: number;
        todayLessons: { id: string; period: number; subject: string; section: string }[];
        today: number;
      };
      const compose = (parts: Partial<Parts>): Home | null => {
        if (parts.unread === undefined) return null;
        if (!canViewTimetable) {
          return {
            unread: parts.unread,
            sections: 0,
            todayLessons: [],
            today: new Date().getDay(),
          };
        }
        if (!parts.terms || !parts.allSections || !parts.subjects || !parts.entries) return null;
        const sections = parts.allSections.filter((section) =>
          canIn("timetable.view", section.branch_id),
        );
        const sectionIds = new Set(sections.map((section) => section.id));
        const today = new Date().getDay();
        return {
          unread: parts.unread,
          sections: sections.length,
          todayLessons: parts.entries
            .filter(
              (entry) => sectionIds.has(entry.class_section_id) && entry.day_of_week === today,
            )
            .sort((a, b) => a.period - b.period)
            .map((entry) => ({
              id: entry.id,
              period: entry.period,
              subject:
                parts.subjects?.find((subject) => subject.id === entry.subject_id)?.name ??
                entry.subject_id.slice(0, 6),
              section:
                sections.find((section) => section.id === entry.class_section_id)?.name ??
                entry.class_section_id.slice(0, 6),
            })),
          today,
        };
      };
      const paint = instantParts<Parts, Home>(emit, compose);
      // Unread rides WITH the reference bundle, not alone before it:
      // the old sequential await wasted a whole wave at cold start.
      // Timetable data is fetched only with the permission, and only
      // the branches the user may view are counted or listed.
      const [unread, terms, allSections, subjects] = await Promise.all([
        fetchUnreadCount(orgId, paint("unread")).catch(() => 0),
        canViewTimetable ? fetchTerms(orgId, paint("terms")) : Promise.resolve([]),
        canViewTimetable ? fetchSections(orgId, paint("allSections")) : Promise.resolve([]),
        canViewTimetable ? fetchSubjects(orgId, paint("subjects")) : Promise.resolve([]),
      ]);
      if (!canViewTimetable) {
        return { unread, sections: 0, todayLessons: [], today: new Date().getDay() };
      }
      const term = terms.find((row) => row.status === "active") ?? terms[0];
      const entries = term ? await fetchTimetable(orgId, term.id, paint("entries")) : [];
      const home = compose({ unread, terms, allSections, subjects, entries });
      if (!home) throw new Error("dashboard compose failed");
      return home;
    },
    [orgId, canViewTimetable, perms],
  );

  if (!org) {
    return (
      <Screen locale={locale} title={t(locale, "dashboard")}>
        <StateView
          locale={locale}
          kind={error ? "error" : "empty"}
          message={
            ctx?.needs_setup
              ? t(locale, "needsSetup")
              : (ctx?.memberships.length ?? 0) > 0
                ? t(locale, "suspended")
                : t(locale, "noOrganization")
          }
          onRetry={error ? () => void reload() : undefined}
        />
      </Screen>
    );
  }

  return (
    <Screen locale={locale} title={t(locale, "dashboard")}>
      <DaftarHelp
        screen="dashboard"
        locale={locale}
        persona={persona(perms)}
        error={Boolean(state.error)}
      />
      {/* Register cover: the school's name on paper, stamped if suspended. */}
      {/* Welcome sheet: دفتر greets the person, the organization name
          assembles as mosaic, then their day follows below. */}
      <View style={[dir.row, { justifyContent: "space-between", alignItems: "center" }]}>
        <View style={[dir.row, { alignItems: "center", gap: 10 }]}>
          <IconBadge kind="book" tone="green" size={48} />
          <View>
            <Text style={[styles.strong, dir.align]}>{t(locale, "appName")}</Text>
            <Text style={[styles.muted, dir.align]}>{t(locale, "stampSudan")}</Text>
          </View>
        </View>
        <View style={[dir.row, { alignItems: "center", gap: 10 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(locale, "notifications")}
            onPress={() => router.push("/(tabs)/notifications")}
          >
            <IconBadge kind="bell" tone="lavender" size={48} round />
          </Pressable>
          <AvatarInitials name={ctx?.account?.display_name ?? t(locale, "appName")} size={48} />
        </View>
      </View>
      <View style={[dir.row, { justifyContent: "space-between", alignItems: "center" }]}>
        <StatusChip
          label={new Date().toLocaleDateString(locale === "ar" ? "ar-SD" : "en-US", {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
          tone="green"
          icon="calendar"
        />
        <Stamp label={t(locale, "stampSudan")} />
      </View>
      <WelcomeMosaic
        locale={locale}
        orgName={stripBidiControls(locale === "ar" ? org.name : (org.name_en ?? org.name))}
        greeting={`${t(locale, "welcome")}${ctx?.account?.display_name ? `، ${stripBidiControls(ctx.account.display_name)}` : ""}`}
        hint={t(locale, "welcomeHint")}
      />
      {org.status !== "active" ? (
        <Card>
          <Stamp label={t(locale, "suspended")} tone="rose" />
        </Card>
      ) : null}

      {state.loading && !state.data ? (
        <StateView
          locale={locale}
          kind="loading"
          orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
        />
      ) : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}

      {state.data ? (
        <>
          {/* Pastel KPI sheets of the home image. */}
          <View style={[dir.row, { gap: 10 }]}>
            <KpiCard
              label={`${t(locale, "notifications")} · ${t(locale, "unread")}`}
              value={formatNumber(state.data.unread, locale)}
              tone="lavender"
              icon="bell"
            />
            {canViewTimetable ? (
              <KpiCard
                label={t(locale, "section")}
                value={formatNumber(state.data.sections, locale)}
                tone="blue"
                icon="people"
              />
            ) : null}
          </View>

          {persona(perms) === "family" ? (
            <Card>
              <Text style={[styles.muted, dir.align]}>{t(locale, "familyHomeNote")}</Text>
            </Card>
          ) : null}

          {canViewTimetable ? (
            <Card>
              <SectionTitle>
                {`${t(locale, "todayLessons")} · ${dayName(state.data.today, locale)}`}
              </SectionTitle>
              {state.data.todayLessons.length === 0 ? (
                <Text style={[styles.muted, dir.align]}>{t(locale, "noLessonsToday")}</Text>
              ) : (
                state.data.todayLessons.map((lesson) => (
                  <View
                    key={lesson.id}
                    style={[
                      dir.row,
                      {
                        justifyContent: "space-between",
                        borderTopWidth: 1,
                        borderTopColor: colors.border,
                        paddingTop: 8,
                      },
                    ]}
                  >
                    <View style={[dir.row, { alignItems: "center", gap: 10, flex: 1 }]}>
                      <IconBadge kind="book" tone="blue" size={44} />
                      <Text style={[styles.strong, dir.align, { flex: 1 }]}>
                        {t(locale, "period")} {formatNumber(lesson.period, locale)} ·{" "}
                        {stripBidiControls(lesson.subject)}
                      </Text>
                    </View>
                    <StatusChip label={stripBidiControls(lesson.section)} tone="sand" />
                  </View>
                ))
              )}
            </Card>
          ) : null}

          <SectionTitle>{t(locale, "quickActions")}</SectionTitle>
          {homeShortcuts(perms)
            .filter(
              (shortcut) =>
                !effective.hideSecondary || shortcut.primary || shortcut.key === "notifications",
            )
            .map((shortcut) => {
              const meta = SHORTCUTS[shortcut.key];
              return (
                <Card key={shortcut.key}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t(locale, meta.label)}
                    onPress={() => router.push(meta.route)}
                    style={[dir.row, { alignItems: "center", gap: 12, minHeight: 52 }]}
                  >
                    <IconBadge kind={meta.icon} tone={meta.tone} size={48} />
                    <Text style={[styles.strong, dir.align, { flex: 1 }]}>
                      {t(locale, meta.label)}
                    </Text>
                    {shortcut.key === "notifications" && (state.data?.unread ?? 0) > 0 ? (
                      <StatusChip
                        label={formatNumber(state.data?.unread ?? 0, locale)}
                        tone="rose"
                        icon="bell"
                      />
                    ) : null}
                    <Text style={[styles.strong, { color: colors.primary }]}>
                      {dir.marginEdge === "right" ? "‹" : "›"}
                    </Text>
                  </Pressable>
                </Card>
              );
            })}
        </>
      ) : null}
    </Screen>
  );
}

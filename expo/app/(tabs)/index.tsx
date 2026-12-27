import { router } from "expo-router";
import { Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import {
  Btn,
  Card,
  rtl,
  Screen,
  StateView,
  useMadrastiColors,
  useMadrastiStyles,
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
const SHORTCUTS: Record<ShortcutKey, { label: MessageKey; route: string }> = {
  register: { label: "openRegister", route: "/(tabs)/attendance" },
  attendance: { label: "viewAttendanceToday", route: "/(tabs)/attendance" },
  invoices: { label: "invoices", route: "/invoices" },
  timetable: { label: "openTimetable", route: "/(tabs)/timetable" },
  results: { label: "openResults", route: "/(tabs)/results" },
  me: { label: "openMyPage", route: "/(tabs)/me" },
  notifications: { label: "openNotifications", route: "/(tabs)/notifications" },
  search: { label: "searchSchool", route: "/search" },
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
      <WelcomeMosaic
        locale={locale}
        orgName={stripBidiControls(locale === "ar" ? org.name : (org.name_en ?? org.name))}
        greeting={`${t(locale, "welcome")}${ctx?.account?.display_name ? `، ${stripBidiControls(ctx.account.display_name)}` : ""}`}
        hint={t(locale, "welcomeHint")}
      />
      {org.status !== "active" ? (
        <Card>
          <Text
            style={[
              {
                color: colors.stamp,
                borderWidth: 2,
                borderColor: colors.stamp,
                borderRadius: 4,
                paddingHorizontal: 8,
                paddingVertical: 2,
                alignSelf: "flex-start",
                fontWeight: "800",
                overflow: "hidden",
              },
              dir.align,
            ]}
          >
            {t(locale, "suspended")}
          </Text>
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
          {/* Ledger rows, not KPI cards: label at the margin, figure at the rule. */}
          <Card>
            <View style={[dir.row, { justifyContent: "space-between", alignItems: "baseline" }]}>
              <Text style={[styles.strong, dir.align]}>
                {t(locale, "notifications")} · {t(locale, "unread")}
              </Text>
              <Text style={styles.figure}>{formatNumber(state.data.unread, locale)}</Text>
            </View>
            {canViewTimetable ? (
              <>
                <View style={{ height: 1, backgroundColor: colors.border }} />
                <View
                  style={[dir.row, { justifyContent: "space-between", alignItems: "baseline" }]}
                >
                  <Text style={[styles.strong, dir.align]}>{t(locale, "section")}</Text>
                  <Text style={styles.figure}>{formatNumber(state.data.sections, locale)}</Text>
                </View>
              </>
            ) : null}
          </Card>

          {persona(perms) === "family" ? (
            <Card>
              <Text style={[styles.muted, dir.align]}>{t(locale, "familyHomeNote")}</Text>
            </Card>
          ) : null}

          {canViewTimetable ? (
            <Card>
              <Text style={[styles.strong, dir.align]}>
                {t(locale, "todayLessons")} · {dayName(state.data.today, locale)}
              </Text>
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
                    <Text style={[styles.strong, dir.align]}>
                      {t(locale, "period")} {formatNumber(lesson.period, locale)} · {lesson.subject}
                    </Text>
                    <Text style={styles.muted}>{lesson.section}</Text>
                  </View>
                ))
              )}
            </Card>
          ) : null}

          <Card>
            <Text style={[styles.strong, dir.align]}>{t(locale, "quickActions")}</Text>
            {homeShortcuts(perms)
              .filter(
                (shortcut) =>
                  !effective.hideSecondary || shortcut.primary || shortcut.key === "notifications",
              )
              .map((shortcut) => (
                <Btn
                  key={shortcut.key}
                  label={t(locale, SHORTCUTS[shortcut.key].label)}
                  tone={shortcut.primary ? "primary" : "ghost"}
                  onPress={() => router.push(SHORTCUTS[shortcut.key].route)}
                />
              ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

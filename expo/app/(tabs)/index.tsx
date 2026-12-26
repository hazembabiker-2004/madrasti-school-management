import { router } from "expo-router";
import { Text, View } from "react-native";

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
import { t } from "@/lib/madrasti/i18n";
import { dayName, formatNumber, stripBidiControls } from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function DashboardScreen() {
  const { ctx, org, locale, can, canAllWithoutDeny, canIn, perms, error, reload } = useSession();
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  // Pentest3-5: today's lessons are timetable data -- never fetch or
  // serve them from the offline cache without timetable.view.
  const canViewTimetable = can("timetable.view");
  const state = useAsync(async () => {
    if (!orgId) return null;
    const unread = await fetchUnreadCount(orgId).catch(() => 0);
    // Timetable data is fetched only with the permission, and only
    // the branches the user may view are counted or listed.
    if (!canViewTimetable) {
      return { unread, sections: 0, todayLessons: [], today: new Date().getDay() };
    }
    const [terms, allSections, subjects] = await Promise.all([
      fetchTerms(orgId),
      fetchSections(orgId),
      fetchSubjects(orgId),
    ]);
    const sections = allSections.filter((section) => canIn("timetable.view", section.branch_id));
    const sectionIds = new Set(sections.map((section) => section.id));
    const term = terms.find((row) => row.status === "active") ?? terms[0];
    const entries = (term ? await fetchTimetable(orgId, term.id) : []).filter((entry) =>
      sectionIds.has(entry.class_section_id),
    );
    const today = new Date().getDay();
    return {
      unread,
      sections: sections.length,
      todayLessons: entries
        .filter((entry) => entry.day_of_week === today)
        .sort((a, b) => a.period - b.period)
        .map((entry) => ({
          id: entry.id,
          period: entry.period,
          subject:
            subjects.find((s) => s.id === entry.subject_id)?.name ?? entry.subject_id.slice(0, 6),
          section:
            sections.find((s) => s.id === entry.class_section_id)?.name ??
            entry.class_section_id.slice(0, 6),
        })),
      today,
    };
  }, [orgId, canViewTimetable, perms]);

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

      {state.loading ? (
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
            <View style={{ height: 1, backgroundColor: colors.border }} />
            <View style={[dir.row, { justifyContent: "space-between", alignItems: "baseline" }]}>
              <Text style={[styles.strong, dir.align]}>{t(locale, "section")}</Text>
              <Text style={styles.figure}>{formatNumber(state.data.sections, locale)}</Text>
            </View>
          </Card>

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

          <Card>
            <Text style={[styles.strong, dir.align]}>{t(locale, "quickActions")}</Text>
            {can("attendance.record") ? (
              <Btn
                label={t(locale, "openRegister")}
                onPress={() => router.push("/(tabs)/attendance")}
              />
            ) : null}
            <Btn label={t(locale, "search")} tone="ghost" onPress={() => router.push("/search")} />
            {canAllWithoutDeny("finance.view") ? (
              <Btn
                label={t(locale, "invoices")}
                tone="ghost"
                onPress={() => router.push("/invoices")}
              />
            ) : null}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

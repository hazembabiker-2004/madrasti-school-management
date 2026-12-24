import { router } from "expo-router";
import { Text, View } from "react-native";

import { Btn, Card, colors, rtl, Screen, StateView, styles } from "@/components/madrasti/ui";
import {
  fetchSections,
  fetchSubjects,
  fetchTerms,
  fetchTimetable,
  fetchUnreadCount,
} from "@/lib/madrasti/api";
import { t } from "@/lib/madrasti/i18n";
import { dayName, formatNumber } from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function DashboardScreen() {
  const { ctx, org, locale, can, error, reload } = useSession();
  const dir = rtl(locale);
  const orgId = org?.organization_id ?? "";

  const state = useAsync(async () => {
    if (!orgId) return null;
    const [terms, sections, subjects, unread] = await Promise.all([
      fetchTerms(orgId),
      fetchSections(orgId),
      fetchSubjects(orgId),
      fetchUnreadCount(orgId).catch(() => 0),
    ]);
    const term = terms.find((row) => row.status === "active") ?? terms[0];
    const entries = term ? await fetchTimetable(orgId, term.id) : [];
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
  }, [orgId]);

  if (!org) {
    return (
      <Screen locale={locale} title={t(locale, "dashboard")}>
        <StateView
          locale={locale}
          kind={error ? "error" : "empty"}
          message={ctx?.needs_setup ? t(locale, "needsSetup") : t(locale, "noOrganization")}
          onRetry={error ? () => void reload() : undefined}
        />
      </Screen>
    );
  }

  return (
    <Screen locale={locale} title={t(locale, "dashboard")}>
      <View style={{ backgroundColor: colors.navy, borderRadius: 24, padding: 20, gap: 6 }}>
        <Text style={[{ color: "#c7d4f2", fontSize: 15 }, dir.align]}>
          {t(locale, "welcome")}
          {ctx?.account?.display_name ? `، ${ctx.account.display_name}` : ""}
        </Text>
        <Text style={[{ color: "#fff", fontSize: 26, fontWeight: "900" }, dir.align]}>
          {locale === "ar" ? org.name : (org.name_en ?? org.name)}
        </Text>
        {org.status !== "active" ? (
          <Text style={[{ color: "#ffb4b4", fontSize: 15 }, dir.align]}>
            {t(locale, "suspended")}
          </Text>
        ) : null}
      </View>

      {state.loading ? <StateView locale={locale} kind="loading" /> : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}

      {state.data ? (
        <>
          <View style={[dir.row, { gap: 12 }]}>
            <Card>
              <Text style={[styles.kpi, dir.align]}>{formatNumber(state.data.unread, locale)}</Text>
              <Text style={[styles.muted, dir.align]}>
                {t(locale, "notifications")} · {t(locale, "unread")}
              </Text>
            </Card>
            <Card>
              <Text style={[styles.kpi, dir.align]}>
                {formatNumber(state.data.sections, locale)}
              </Text>
              <Text style={[styles.muted, dir.align]}>{t(locale, "section")}</Text>
            </Card>
          </View>

          <Card>
            <Text style={[styles.strong, dir.align]}>
              {t(locale, "todayLessons")} · {dayName(state.data.today, locale)}
            </Text>
            {state.data.todayLessons.length === 0 ? (
              <Text style={[styles.muted, dir.align]}>{t(locale, "noLessonsToday")}</Text>
            ) : (
              state.data.todayLessons.map((lesson) => (
                <View key={lesson.id} style={[dir.row, { justifyContent: "space-between" }]}>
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
                label={t(locale, "attendance")}
                onPress={() => router.push("/(tabs)/attendance")}
              />
            ) : null}
            <Btn label={t(locale, "search")} tone="ghost" onPress={() => router.push("/search")} />
            {can("finance.view") ? (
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

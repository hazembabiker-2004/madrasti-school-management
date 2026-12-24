import { useState } from "react";
import { Text, View } from "react-native";

import { Card, Chip, rtl, Screen, StateView, useMadrastiStyles } from "@/components/madrasti/ui";
import { fetchSections, fetchSubjects, fetchTerms, fetchTimetable } from "@/lib/madrasti/api";
import { t } from "@/lib/madrasti/i18n";
import { dayName, formatNumber } from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function TimetableScreen() {
  const { org, locale, can } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const [sectionId, setSectionId] = useState("");
  const [day, setDay] = useState(new Date().getDay());

  const state = useAsync(async () => {
    if (!orgId) return null;
    const [terms, sections, subjects] = await Promise.all([
      fetchTerms(orgId),
      fetchSections(orgId),
      fetchSubjects(orgId),
    ]);
    const term = terms.find((row) => row.status === "active") ?? terms[0];
    const entries = term ? await fetchTimetable(orgId, term.id) : [];
    return { sections, subjects, entries };
  }, [orgId]);

  if (!can("timetable.view")) {
    return (
      <Screen locale={locale} title={t(locale, "timetable")}>
        <StateView locale={locale} kind="denied" />
      </Screen>
    );
  }

  const lessons = (state.data?.entries ?? [])
    .filter((entry) => entry.day_of_week === day)
    .filter((entry) => !sectionId || entry.class_section_id === sectionId)
    .sort((a, b) => a.period - b.period);

  return (
    <Screen locale={locale} title={t(locale, "timetable")}>
      {state.loading ? <StateView locale={locale} kind="loading" /> : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}
      {state.data ? (
        <>
          <Card>
            <Text style={[styles.strong, dir.align]}>{t(locale, "section")}</Text>
            <View style={[dir.row, styles.rowWrap]}>
              <Chip
                label={t(locale, "all")}
                selected={!sectionId}
                onPress={() => setSectionId("")}
              />
              {state.data.sections.map((section) => (
                <Chip
                  key={section.id}
                  label={section.name}
                  selected={sectionId === section.id}
                  onPress={() => setSectionId(section.id)}
                />
              ))}
            </View>
            <View style={[dir.row, styles.rowWrap]}>
              {[0, 1, 2, 3, 4, 5, 6].map((value) => (
                <Chip
                  key={value}
                  label={dayName(value, locale)}
                  selected={day === value}
                  onPress={() => setDay(value)}
                />
              ))}
            </View>
          </Card>
          <Card>
            <Text style={[styles.strong, dir.align]}>{dayName(day, locale)}</Text>
            {lessons.length === 0 ? <StateView locale={locale} kind="empty" /> : null}
            {lessons.map((lesson) => (
              <View key={lesson.id} style={[dir.row, { justifyContent: "space-between" }]}>
                <Text style={[styles.strong, dir.align]}>
                  {t(locale, "period")} {formatNumber(lesson.period, locale)} ·{" "}
                  {state.data?.subjects.find((s) => s.id === lesson.subject_id)?.name ??
                    lesson.subject_id.slice(0, 6)}
                </Text>
                <Text style={styles.muted}>
                  {state.data?.sections.find((s) => s.id === lesson.class_section_id)?.name ?? ""}
                  {lesson.starts_at ? ` · ${lesson.starts_at.slice(0, 5)}` : ""}
                </Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

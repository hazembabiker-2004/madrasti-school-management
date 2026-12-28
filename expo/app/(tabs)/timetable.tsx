import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import {
  Card,
  Chip,
  Field,
  IconBadge,
  rtl,
  Screen,
  SectionTitle,
  Stamp,
  StateView,
  StatusChip,
  useMadrastiColors,
  useMadrastiStyles,
  type ChipTone,
} from "@/components/madrasti/ui";
import {
  fetchBranches,
  fetchSections,
  fetchSubjects,
  fetchTeachers,
  fetchTerms,
  fetchTimetable,
  purgeRestrictedScreenCache,
} from "@/lib/madrasti/api";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import {
  dayName,
  formatNumber,
  stripBidiControls,
  teacherLoadSummary,
  teacherWeek,
} from "@/lib/madrasti/logic";
import { searchArabic } from "@/lib/madrasti/arabic-search";
import { persona } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";
import { instantParts } from "@/lib/madrasti/live-ux";
import { useAsync } from "@/lib/madrasti/use-async";

const STAFF_TYPE_KEYS: Record<string, MessageKey> = {
  teacher: "staffTypeTeacher",
  employee: "staffTypeEmployee",
  administrator: "staffTypeAdministrator",
  other: "staffTypeOther",
};

export default function TimetableScreen() {
  const { org, locale, can, canAll, canIn, perms } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const colors = useMadrastiColors();
  const orgId = org?.organization_id ?? "";
  const [mode, setMode] = useState<"section" | "teacher">("section");
  const [sectionId, setSectionId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [sectionQuery, setSectionQuery] = useState("");
  const [teacherQuery, setTeacherQuery] = useState("");
  const [day, setDay] = useState(new Date().getDay());
  const now = new Date();
  const today = now.getDay();
  // The teacher picker reads staff_members/persons, which RLS gates on
  // staff.view (the web TeacherGrid contract). Without it the mode says so
  // honestly instead of rendering an empty picker. There is no contract
  // linking an auth account to a staff row (my_context exposes no
  // person_id), so "my timetable" cannot be identified; the picker is the
  // same contract the web uses.
  const canViewTeachers = can("staff.view");
  // Selections and searches belong to one organization; never carry
  // a section/teacher id or query across an organization switch.
  const orgRef = useRef(orgId);
  useEffect(() => {
    if (orgRef.current === orgId) return;
    orgRef.current = orgId;
    setSectionId("");
    setTeacherId("");
    setSectionQuery("");
    setTeacherQuery("");
    setMode("section");
  }, [orgId]);

  // Pentest3-5: permission gate BEFORE any fetch (see invoices.tsx).
  // Without timetable.view nothing loads or is cached -- not even the
  // teacher list a staff.view holder could otherwise pull in here.
  // Then branch-filter sections, entries and teachers to the
  // branches the user may actually view.
  const allowed = can("timetable.view");
  const state = useAsync<{
    term: Awaited<ReturnType<typeof fetchTerms>>[number] | null;
    sections: Awaited<ReturnType<typeof fetchSections>>;
    subjects: Awaited<ReturnType<typeof fetchSubjects>>;
    teachers: Awaited<ReturnType<typeof fetchTeachers>>;
    branches: Awaited<ReturnType<typeof fetchBranches>>;
    entries: Awaited<ReturnType<typeof fetchTimetable>>;
  } | null>(
    async (emit) => {
      if (!orgId || !allowed) return null;
      type Parts = {
        terms: Awaited<ReturnType<typeof fetchTerms>>;
        allSections: Awaited<ReturnType<typeof fetchSections>>;
        subjects: Awaited<ReturnType<typeof fetchSubjects>>;
        allTeachers: Awaited<ReturnType<typeof fetchTeachers>>;
        branches: Awaited<ReturnType<typeof fetchBranches>>;
        entries: Awaited<ReturnType<typeof fetchTimetable>>;
      };
      type Home = {
        term: Parts["terms"][number] | null;
        sections: Parts["allSections"];
        subjects: Parts["subjects"];
        teachers: Parts["allTeachers"];
        branches: Parts["branches"];
        entries: Parts["entries"];
      };
      const paint = instantParts<Parts, Home>(emit, (parts) => {
        if (!parts.terms || !parts.allSections || !parts.subjects || !parts.entries) return null;
        const sections = parts.allSections.filter((section) =>
          canIn("timetable.view", section.branch_id),
        );
        const sectionIds = new Set(sections.map((section) => section.id));
        return {
          term: parts.terms.find((row) => row.status === "active") ?? parts.terms[0] ?? null,
          sections,
          subjects: parts.subjects,
          teachers: (parts.allTeachers ?? []).filter((teacher) =>
            teacher.branchId ? canIn("staff.view", teacher.branchId) : canAll("staff.view"),
          ),
          branches: parts.branches ?? [],
          entries: parts.entries.filter((entry) => sectionIds.has(entry.class_section_id)),
        };
      });
      const [terms, allSections, subjects, allTeachers, branches] = await Promise.all([
        fetchTerms(orgId, paint("terms")),
        fetchSections(orgId, paint("allSections")),
        fetchSubjects(orgId, paint("subjects")),
        canViewTeachers ? fetchTeachers(orgId, paint("allTeachers")) : Promise.resolve([]),
        canViewTeachers
          ? fetchBranches(orgId, paint("branches")).catch(() => [])
          : Promise.resolve([]),
      ]);
      const sections = allSections.filter((section) => canIn("timetable.view", section.branch_id));
      const sectionIds = new Set(sections.map((section) => section.id));
      const teachers = allTeachers.filter((teacher) =>
        teacher.branchId ? canIn("staff.view", teacher.branchId) : canAll("staff.view"),
      );
      const term = terms.find((row) => row.status === "active") ?? terms[0];
      const allEntries = term ? await fetchTimetable(orgId, term.id, paint("entries")) : [];
      const entries = allEntries.filter((entry) => sectionIds.has(entry.class_section_id));
      return { term: term ?? null, sections, subjects, teachers, branches, entries };
    },
    [orgId, allowed, canViewTeachers, perms],
  );

  // Denied: purge cached timetable entries (see invoices.tsx). The
  // teacher list goes only when staff.view is gone too.
  useEffect(() => {
    if (!allowed && orgId) {
      void purgeRestrictedScreenCache(orgId, "timetable", {
        studentNames: false,
        teachers: !canViewTeachers,
      });
    }
  }, [allowed, orgId, canViewTeachers]);

  if (!allowed) {
    return (
      <Screen locale={locale} title={t(locale, "timetable")}>
        <StateView locale={locale} kind="denied" />
      </Screen>
    );
  }

  const entries = state.data?.entries ?? [];
  const lessons = entries
    .filter((entry) => entry.day_of_week === day)
    .filter((entry) => !sectionId || entry.class_section_id === sectionId)
    .sort((a, b) => a.period - b.period);
  const week = teacherWeek(entries, teacherId);
  const load = teacherLoadSummary(
    entries,
    teacherId,
    today,
    now.getHours() * 60 + now.getMinutes(),
  );
  // User-controlled names are Bidi-stripped at display (pentest5).
  const subjectName = (id: string) =>
    stripBidiControls(state.data?.subjects.find((s) => s.id === id)?.name ?? id.slice(0, 6));
  const sectionName = (id: string) =>
    stripBidiControls(state.data?.sections.find((s) => s.id === id)?.name ?? "");
  const branchName = (id: string | null) =>
    id
      ? stripBidiControls(state.data?.branches.find((b) => b.id === id)?.name ?? "")
      : t(locale, "orgWide");
  // Friday/Saturday chips only when the term actually teaches then
  // (or today is one of them), mirroring the web weekend toggle.
  const weekendTaught = entries.some((entry) => entry.day_of_week >= 5);
  const visibleDays = weekendTaught || day >= 5 ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4];
  // Forgiving Arabic filter (audit item 8): «احمد» finds «أحمد» in
  // the pickers too, ranked best-first; the selected row always
  // stays visible so a filter never hides the current choice.
  const sectionRows = state.data?.sections ?? [];
  const visibleSections =
    sectionQuery.trim() === ""
      ? sectionRows
      : [
          ...sectionRows.filter((section) => section.id === sectionId),
          ...searchArabic(
            sectionRows.filter((section) => section.id !== sectionId),
            sectionQuery,
            (section) => [section.name, branchName(section.branch_id)],
            { emptyQuery: "all" },
          ).map((result) => result.item),
        ];
  const teacherRows = (state.data?.teachers ?? []).filter(
    (teacher) =>
      teacher.status === "active" || entries.some((entry) => entry.teacher_staff_id === teacher.id),
  );
  const visibleTeachers =
    teacherQuery.trim() === ""
      ? teacherRows
      : [
          ...teacherRows.filter((teacher) => teacher.id === teacherId),
          ...searchArabic(
            teacherRows.filter((teacher) => teacher.id !== teacherId),
            teacherQuery,
            (teacher) => [teacher.name, branchName(teacher.branchId)],
            { emptyQuery: "all" },
          ).map((result) => result.item),
        ];
  const teacherLabel = (teacher: (typeof visibleTeachers)[number]) =>
    [
      stripBidiControls(teacher.name),
      t(locale, STAFF_TYPE_KEYS[teacher.staffType] ?? "staffTypeOther"),
      branchName(teacher.branchId),
    ]
      .filter(Boolean)
      .join(" · ");

  const SUBJECT_TONES: ChipTone[] = ["blue", "green", "peach", "lavender", "amber", "rose"];
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const minutesOf = (value: string | null) =>
    value ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)) : null;
  const lessonRow = (lesson: (typeof lessons)[number], forDay: number) => {
    const start = minutesOf(lesson.starts_at);
    const end = minutesOf(lesson.ends_at);
    const current =
      forDay === today && start !== null && end !== null && nowMinutes >= start && nowMinutes < end;
    return (
      <View
        key={lesson.id}
        style={[
          dir.row,
          {
            gap: 10,
            alignItems: "center",
            borderWidth: current ? 1.5 : 1,
            borderColor: current ? colors.borderGreen : colors.line,
            backgroundColor: current ? colors.chipGreenBg : colors.card,
            borderRadius: 18,
            padding: 12,
          },
        ]}
      >
        <View style={{ alignItems: "center", gap: 4, minWidth: 52 }}>
          <Text style={[styles.strong, { color: colors.inkNavy }]}>
            {lesson.starts_at ? lesson.starts_at.slice(0, 5) : "—"}
          </Text>
          <View
            style={{
              width: 11,
              height: 11,
              borderRadius: 6,
              borderWidth: 2,
              borderColor: current ? colors.primary : colors.border,
              backgroundColor: current ? colors.primaryBright : colors.card,
            }}
          />
          <Text style={styles.muted}>{lesson.ends_at ? lesson.ends_at.slice(0, 5) : ""}</Text>
        </View>
        <IconBadge
          kind="book"
          tone={SUBJECT_TONES[(lesson.period - 1) % SUBJECT_TONES.length] ?? "blue"}
          size={48}
        />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={[styles.strong, dir.align]}>
            {t(locale, "period")} {formatNumber(lesson.period, locale)} ·{" "}
            {subjectName(lesson.subject_id)}
          </Text>
          <Text style={[styles.muted, dir.align]}>{sectionName(lesson.class_section_id)}</Text>
          {current ? <Stamp label={t(locale, "nowLesson")} rect /> : null}
        </View>
      </View>
    );
  };

  return (
    <Screen locale={locale} title={t(locale, "timetable")}>
      <DaftarHelp
        screen="timetable"
        locale={locale}
        persona={persona(perms)}
        error={Boolean(state.error)}
      />
      {state.loading && !state.data ? (
        <StateView
          locale={locale}
          kind="loading"
          orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
        />
      ) : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}
      {state.data && !state.data.term ? (
        <StateView locale={locale} kind="empty" message={t(locale, "noTerm")} />
      ) : null}
      {state.data?.term ? (
        <>
          <StatusChip
            label={`${t(locale, "term")}: ${stripBidiControls(state.data.term.name)}`}
            tone="green"
            icon="calendar"
          />
          <Card>
            <View style={[dir.row, styles.rowWrap]}>
              <Chip
                label={t(locale, "bySection")}
                selected={mode === "section"}
                onPress={() => setMode("section")}
              />
              <Chip
                label={t(locale, "byTeacher")}
                selected={mode === "teacher"}
                onPress={() => setMode("teacher")}
              />
            </View>
            {mode === "section" ? (
              <>
                <Text style={[styles.strong, dir.align]}>{t(locale, "section")}</Text>
                {state.data.sections.length > 12 || sectionQuery ? (
                  <Field
                    label={t(locale, "searchSections")}
                    value={sectionQuery}
                    onChangeText={setSectionQuery}
                    locale={locale}
                  />
                ) : null}
                <View style={[dir.row, styles.rowWrap]}>
                  <Chip
                    label={t(locale, "all")}
                    selected={!sectionId}
                    onPress={() => setSectionId("")}
                  />
                  {visibleSections.map((section) => (
                    <Chip
                      key={section.id}
                      label={
                        section.branch_id
                          ? `${stripBidiControls(section.name)} · ${branchName(section.branch_id)}`
                          : stripBidiControls(section.name)
                      }
                      selected={sectionId === section.id}
                      onPress={() => setSectionId(section.id)}
                    />
                  ))}
                </View>
                <View style={[dir.row, styles.rowWrap]}>
                  {visibleDays.map((value) => (
                    <Chip
                      key={value}
                      label={dayName(value, locale)}
                      selected={day === value}
                      onPress={() => setDay(value)}
                    />
                  ))}
                </View>
              </>
            ) : !canViewTeachers ? (
              <StateView locale={locale} kind="denied" message={t(locale, "teacherUnavailable")} />
            ) : (
              <>
                <Text style={[styles.strong, dir.align]}>{t(locale, "teacher")}</Text>
                {state.data.teachers.length > 12 || teacherQuery ? (
                  <Field
                    label={t(locale, "searchTeachers")}
                    value={teacherQuery}
                    onChangeText={setTeacherQuery}
                    locale={locale}
                  />
                ) : null}
                <View style={[dir.row, styles.rowWrap]}>
                  {visibleTeachers.map((teacher) => (
                    <Chip
                      key={teacher.id}
                      label={teacherLabel(teacher)}
                      selected={teacherId === teacher.id}
                      onPress={() => setTeacherId(teacher.id)}
                    />
                  ))}
                </View>
              </>
            )}
          </Card>
          {mode === "section" ? (
            <>
              <SectionTitle>{dayName(day, locale)}</SectionTitle>
              {lessons.length === 0 ? <StateView locale={locale} kind="empty" /> : null}
              {lessons.map((lesson) => lessonRow(lesson, day))}
            </>
          ) : canViewTeachers ? (
            <Card>
              {!teacherId ? (
                <StateView locale={locale} kind="empty" message={t(locale, "chooseTeacher")} />
              ) : week.length === 0 ? (
                <StateView locale={locale} kind="empty" />
              ) : (
                <>
                  <Text style={[styles.strong, dir.align]}>
                    {t(locale, "weeklyLoad")}: {formatNumber(load.total, locale)}{" "}
                    {t(locale, "lessonsCount")} · {t(locale, "freePeriods")}:{" "}
                    {formatNumber(load.freePeriods, locale)}
                  </Text>
                  <Text style={[styles.muted, dir.align]}>
                    {load.next
                      ? `${t(locale, "nextLesson")}: ${subjectName(load.next.subject_id)} · ${dayName(load.next.day_of_week, locale)} · ${t(locale, "period")} ${formatNumber(load.next.period, locale)}`
                      : t(locale, "noNextLesson")}
                  </Text>
                  {load.duplicates.length > 0 ? (
                    <Text accessibilityRole="alert" style={[styles.muted, dir.align]}>
                      {t(locale, "duplicateLessons")}:{" "}
                      {load.duplicates
                        .map(
                          (slot) =>
                            `${dayName(slot.day, locale)} · ${t(locale, "period")} ${formatNumber(slot.period, locale)} ×${formatNumber(slot.count, locale)}`,
                        )
                        .join("، ")}
                    </Text>
                  ) : null}
                  {load.gaps.length > 0 ? (
                    <Text style={[styles.muted, dir.align]}>
                      {t(locale, "gaps")}:{" "}
                      {load.gaps
                        .map(
                          (gap) =>
                            `${dayName(gap.day, locale)}: ${gap.periods.map((period) => formatNumber(period, locale)).join("، ")}`,
                        )
                        .join(" · ")}
                    </Text>
                  ) : null}
                  {week.map((group) => (
                    <View key={group.day} style={{ gap: 6 }}>
                      <Text style={[styles.strong, dir.align]}>
                        {dayName(group.day, locale)}
                        {group.day === today ? ` · ${t(locale, "today")}` : ""}
                      </Text>
                      {group.lessons.map((lesson) => lessonRow(lesson, group.day))}
                    </View>
                  ))}
                </>
              )}
            </Card>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

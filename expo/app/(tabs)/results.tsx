import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import {
  AvatarInitials,
  Card,
  Chip,
  Field,
  IconBadge,
  KpiCard,
  ProgressBar,
  rtl,
  Screen,
  Stamp,
  StateView,
  StatusChip,
  useMadrastiStyles,
  type ChipTone,
} from "@/components/madrasti/ui";
import {
  fetchResults,
  fetchSections,
  fetchStudentNames,
  fetchSubjects,
  fetchTerms,
  purgeRestrictedScreenCache,
} from "@/lib/madrasti/api";
import { t } from "@/lib/madrasti/i18n";
import {
  averagePercent,
  competitiveRanks,
  formatNumber,
  gradeBand,
  stripBidiControls,
} from "@/lib/madrasti/logic";
import { searchArabic } from "@/lib/madrasti/arabic-search";
import { persona } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";
import { instantParts } from "@/lib/madrasti/live-ux";
import { useAsync } from "@/lib/madrasti/use-async";

export default function ResultsScreen() {
  const { org, locale, can, canIn, perms, identityKey } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const [sectionId, setSectionId] = useState("");
  const [studentQuery, setStudentQuery] = useState("");
  // A section chosen by another user/organization must never carry
  // over (wave335 Expo-1). Reset during render, before any paint.
  const [stateIdentity, setStateIdentity] = useState(identityKey);
  if (stateIdentity !== identityKey) {
    setStateIdentity(identityKey);
    setSectionId("");
    setStudentQuery("");
  }

  // Pentest3-5: permission gate BEFORE any fetch (see invoices.tsx):
  // every fetch writes the offline cache, so nothing may load until
  // grades.view is proven. Sections are then branch-filtered so
  // results are only ever requested for a branch the user may view,
  // and student names load only for the students in those results.
  const allowed = can("grades.view");
  const base = useAsync<{
    terms: Awaited<ReturnType<typeof fetchTerms>>;
    sections: Awaited<ReturnType<typeof fetchSections>>;
    subjects: Awaited<ReturnType<typeof fetchSubjects>>;
  } | null>(
    async (emit) => {
      if (!orgId || !allowed) return null;
      type Parts = {
        terms: Awaited<ReturnType<typeof fetchTerms>>;
        sections: Awaited<ReturnType<typeof fetchSections>>;
        subjects: Awaited<ReturnType<typeof fetchSubjects>>;
      };
      const paint = instantParts<Parts, Parts>(emit, (parts) =>
        parts.terms && parts.sections && parts.subjects
          ? {
              terms: parts.terms,
              sections: parts.sections.filter((section) => canIn("grades.view", section.branch_id)),
              subjects: parts.subjects,
            }
          : null,
      );
      const [terms, sections, subjects] = await Promise.all([
        fetchTerms(orgId, paint("terms")),
        fetchSections(orgId, paint("sections")),
        fetchSubjects(orgId, paint("subjects")),
      ]);
      return {
        terms,
        sections: sections.filter((section) => canIn("grades.view", section.branch_id)),
        subjects,
      };
    },
    [orgId, allowed, perms, identityKey],
  );

  const term = base.data?.terms.find((row) => row.status === "active") ?? base.data?.terms[0];
  const sectionAllowed = (base.data?.sections ?? []).some((section) => section.id === sectionId);
  const results = useAsync<{
    rows: Awaited<ReturnType<typeof fetchResults>>;
    names: Map<string, string>;
  }>(
    async (emit) => {
      if (!allowed || !orgId || !sectionId || !term || !sectionAllowed) {
        return { rows: [], names: new Map<string, string>() };
      }
      type Parts = {
        rows: Awaited<ReturnType<typeof fetchResults>>;
        names: Map<string, string>;
      };
      const paint = instantParts<Parts, Parts>(emit, (parts) =>
        parts.rows && parts.names ? { rows: parts.rows, names: parts.names } : null,
      );
      const rows = await fetchResults(orgId, sectionId, term.id, paint("rows"));
      // Names for the students in these results only.
      const names = await fetchStudentNames(
        orgId,
        rows.map((row) => row.student_id),
        paint("names"),
      );
      return { rows, names };
    },
    [allowed, orgId, sectionId, term?.id ?? "", sectionAllowed, identityKey],
  );

  // Student names are shared by invoices/results/attendance: they are
  // purged only when no permission that may show them remains.
  const namesOrphaned =
    !can("finance.view") &&
    !can("grades.view") &&
    !can("attendance.view") &&
    !can("attendance.record");
  // Denied: purge cached results (see invoices.tsx).
  useEffect(() => {
    if (!allowed && orgId) {
      void purgeRestrictedScreenCache(orgId, "results", { studentNames: namesOrphaned });
    }
  }, [allowed, orgId, namesOrphaned]);

  if (!allowed) {
    return (
      <Screen locale={locale} title={t(locale, "results")}>
        <StateView locale={locale} kind="denied" />
      </Screen>
    );
  }

  const byStudent = new Map<string, { subjectId: string; percent: number | null }[]>();
  for (const row of results.data?.rows ?? []) {
    const list = byStudent.get(row.student_id) ?? [];
    list.push({ subjectId: row.subject_id, percent: row.percent });
    byStudent.set(row.student_id, list);
  }
  const students = [...byStudent.entries()]
    .map(([studentId, subjects]) => ({
      studentId,
      subjects,
      average: averagePercent(subjects.map((s) => s.percent)),
    }))
    .sort((a, b) => (b.average ?? -1) - (a.average ?? -1));
  const ranks = competitiveRanks(students.map((s) => s.average));
  // Display-only forgiving name filter; ranks stay the section ranks.
  const visibleStudents = searchArabic(
    students.map((student, index) => ({ student, index })),
    studentQuery,
    (entry) => [results.data?.names.get(entry.student.studentId) ?? ""],
    { emptyQuery: "all" },
  ).map((result) => result.item);

  return (
    <Screen locale={locale} title={t(locale, "results")}>
      <DaftarHelp
        screen="results"
        locale={locale}
        persona={persona(perms)}
        error={Boolean(base.error || results.error)}
      />
      <StatusChip label={t(locale, "publishedOnly")} tone="green" icon="check" />
      {base.loading && !base.data ? (
        <StateView
          locale={locale}
          kind="loading"
          orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
        />
      ) : null}
      {base.error ? <StateView locale={locale} kind="error" onRetry={base.reload} /> : null}
      {base.data ? (
        <Card>
          <Text style={[styles.strong, dir.align]}>
            {t(locale, "section")}
            {term ? ` · ${stripBidiControls(term.name)}` : ""}
          </Text>
          <View style={[dir.row, styles.rowWrap]}>
            {base.data.sections.map((section) => (
              <Chip
                key={section.id}
                label={section.name}
                selected={sectionId === section.id}
                onPress={() => setSectionId(section.id)}
              />
            ))}
          </View>
        </Card>
      ) : null}

      {sectionId && results.loading && !results.data?.rows.length ? (
        <StateView
          locale={locale}
          kind="loading"
          orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
        />
      ) : null}
      {sectionId && results.error ? (
        <StateView locale={locale} kind="error" onRetry={results.reload} />
      ) : null}
      {sectionId && !results.loading && students.length === 0 ? (
        <StateView locale={locale} kind="empty" />
      ) : null}

      {students.length > 8 || studentQuery ? (
        <Field
          label={t(locale, "searchStudents")}
          value={studentQuery}
          onChangeText={setStudentQuery}
          locale={locale}
        />
      ) : null}
      {students.length > 0 && visibleStudents.length === 0 ? (
        <StateView locale={locale} kind="empty" />
      ) : null}
      {visibleStudents.map(({ student, index }) => {
        const band = gradeBand(student.average);
        const name = stripBidiControls(
          results.data?.names.get(student.studentId) ?? student.studentId.slice(0, 8),
        );
        const SUBJECT_TONES: ChipTone[] = ["blue", "green", "peach", "lavender", "amber"];
        return (
          <Card key={student.studentId}>
            <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
              <AvatarInitials name={name} size={56} />
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={[styles.strong, dir.align]}>{name}</Text>
                <StatusChip
                  label={`${t(locale, "rank")} ${ranks[index] ? formatNumber(ranks[index], locale) : "—"}`}
                  tone="sand"
                  icon="star"
                />
              </View>
              <Stamp label={t(locale, "stampPublished")} />
            </View>
            {student.subjects.map((subject, subjectIndex) => (
              <View key={subject.subjectId} style={{ gap: 6 }}>
                <View style={[dir.row, { alignItems: "center", gap: 10 }]}>
                  <IconBadge
                    kind="book"
                    tone={SUBJECT_TONES[subjectIndex % SUBJECT_TONES.length] ?? "blue"}
                    size={44}
                  />
                  <Text style={[styles.strong, dir.align, { flex: 1 }]}>
                    {stripBidiControls(
                      base.data?.subjects.find((sub) => sub.id === subject.subjectId)?.name ??
                        subject.subjectId.slice(0, 6),
                    )}
                  </Text>
                  <Text style={styles.figure}>
                    {subject.percent !== null ? formatNumber(subject.percent, locale) : "—"}
                    <Text style={styles.muted}> /100</Text>
                  </Text>
                </View>
                <ProgressBar
                  ratio={(subject.percent ?? 0) / 100}
                  label={stripBidiControls(
                    base.data?.subjects.find((sub) => sub.id === subject.subjectId)?.name ?? "",
                  )}
                />
              </View>
            ))}
            <View style={[dir.row, { gap: 10 }]}>
              <KpiCard
                label={t(locale, "rank")}
                value={ranks[index] ? formatNumber(ranks[index], locale) : "—"}
                tone="sand"
                icon="star"
              />
              <KpiCard
                label={band ? t(locale, band) : t(locale, "results")}
                value={student.average !== null ? `${formatNumber(student.average, locale)}%` : "—"}
                tone={band === "excellent" ? "amber" : "green"}
                icon="star"
              />
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}

import { useState } from "react";
import { Text, View } from "react-native";

import {
  Btn,
  Card,
  Chip,
  Field,
  rtl,
  Screen,
  StateView,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import {
  closeRegister,
  fetchSections,
  fetchStudentNames,
  openRegister,
  saveRegister,
} from "@/lib/madrasti/api";
import { t } from "@/lib/madrasti/i18n";
import {
  ATTENDANCE_STATUSES,
  attendanceTotals,
  canCloseRegister,
  formatNumber,
  markError,
  markLetter,
  todayIso,
  type AttendanceStatus,
  type Mark,
} from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function AttendanceScreen() {
  const { org, locale, can } = useSession();
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const STATUS_COLORS: Record<AttendanceStatus, string> = {
    present: colors.present,
    absent: colors.absent,
    late: colors.late,
    excused: colors.excused,
  };
  const orgId = org?.organization_id ?? "";
  const [sectionId, setSectionId] = useState("");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const date = todayIso();

  const sections = useAsync(async () => (orgId ? fetchSections(orgId) : []), [orgId]);

  if (!can("attendance.view") && !can("attendance.record")) {
    return (
      <Screen locale={locale} title={t(locale, "attendance")}>
        <StateView locale={locale} kind="denied" />
      </Screen>
    );
  }

  async function open() {
    if (!orgId || !sectionId || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const [register, studentNames] = await Promise.all([
        openRegister(orgId, sectionId, date),
        fetchStudentNames(orgId),
      ]);
      setNames(studentNames);
      setSessionId(register.session?.id ?? null);
      setSessionStatus(register.session?.status ?? "open");
      setMarks(
        register.records.map((record) => ({
          studentId: record.student_id,
          status: record.status,
          minutesLate: record.minutes_late ? String(record.minutes_late) : "",
        })),
      );
    } catch {
      setNotice(t(locale, "error"));
    } finally {
      setBusy(false);
    }
  }

  async function save(close: boolean) {
    if (!sessionId || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await saveRegister(sessionId, marks);
      if (close) {
        await closeRegister(sessionId);
        setSessionStatus("closed");
      }
      setNotice(t(locale, "saved"));
    } catch {
      setNotice(t(locale, "error"));
    } finally {
      setBusy(false);
    }
  }

  const totals = attendanceTotals(marks);
  const editable = can("attendance.record") && sessionStatus === "open";

  return (
    <Screen locale={locale} title={t(locale, "attendance")}>
      <Card>
        <Text style={[styles.strong, dir.align]}>
          {t(locale, "section")} · {t(locale, "date")} {date}
        </Text>
        {sections.loading ? <StateView locale={locale} kind="loading" /> : null}
        {sections.error ? (
          <StateView locale={locale} kind="error" onRetry={sections.reload} />
        ) : null}
        <View style={[dir.row, styles.rowWrap]}>
          {(sections.data ?? []).map((section) => (
            <Chip
              key={section.id}
              label={section.name}
              selected={sectionId === section.id}
              onPress={() => setSectionId(section.id)}
            />
          ))}
        </View>
        {sections.data && sections.data.length === 0 ? (
          <StateView locale={locale} kind="empty" />
        ) : null}
        <Btn
          label={busy ? t(locale, "loading") : t(locale, "openRegister")}
          onPress={() => void open()}
          disabled={!sectionId || busy}
        />
      </Card>

      {notice ? (
        <Text accessibilityLiveRegion="polite" style={[styles.strong, dir.align]}>
          {notice}
        </Text>
      ) : null}

      {sessionId ? (
        <Card>
          <Text style={[styles.strong, dir.align]}>
            {sessionStatus === "open" ? t(locale, "registerOpen") : t(locale, "registerClosed")} ·{" "}
            {t(locale, "marked")} {formatNumber(totals.marked, locale)} {t(locale, "of")}{" "}
            {formatNumber(totals.total, locale)}
            {totals.percent !== null
              ? ` · ${t(locale, "attendancePercent")} ${formatNumber(totals.percent, locale)}%`
              : ""}
          </Text>
          {marks.length === 0 ? <StateView locale={locale} kind="empty" /> : null}
          {marks.map((mark, index) => (
            <View key={mark.studentId} style={{ gap: 8 }}>
              <Text style={[styles.strong, dir.align]}>
                {names.get(mark.studentId) ?? mark.studentId.slice(0, 8)}
              </Text>
              <View style={[dir.row, styles.rowWrap]}>
                {ATTENDANCE_STATUSES.map((status) => (
                  <Chip
                    key={status}
                    label={`${markLetter(status, locale)} · ${t(locale, status)}`}
                    color={STATUS_COLORS[status]}
                    selected={mark.status === status}
                    onPress={
                      editable
                        ? () =>
                            setMarks((rows) =>
                              rows.map((row, i) => (i === index ? { ...row, status } : row)),
                            )
                        : undefined
                    }
                  />
                ))}
              </View>
              {mark.status === "late" ? (
                <Field
                  label={t(locale, "minutes")}
                  value={mark.minutesLate}
                  keyboard="numeric"
                  locale={locale}
                  error={markError(mark) ? t(locale, "minutesError") : null}
                  onChangeText={(value) =>
                    setMarks((rows) =>
                      rows.map((row, i) =>
                        i === index ? { ...row, minutesLate: value.replace(/[^0-9]/g, "") } : row,
                      ),
                    )
                  }
                />
              ) : null}
            </View>
          ))}
          {editable ? (
            <>
              <Btn label={t(locale, "save")} onPress={() => void save(false)} disabled={busy} />
              <Btn
                label={t(locale, "closeDay")}
                tone="ghost"
                onPress={() => void save(true)}
                disabled={busy || !canCloseRegister(marks)}
              />
            </>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}

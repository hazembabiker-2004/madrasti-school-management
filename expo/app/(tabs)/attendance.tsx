import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import {
  AvatarInitials,
  Btn,
  Card,
  Chip,
  Field,
  KpiCard,
  rtl,
  Screen,
  SectionTitle,
  StateView,
  StatusChip,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import {
  fetchSections,
  fetchStudentNames,
  openRegister,
  purgeRestrictedScreenCache,
  saveAndCloseRegister,
  SaveDoneCloseFailedError,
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
  shouldCommitRegister,
  stripBidiControls,
  todayIso,
  type AttendanceStatus,
  type Mark,
} from "@/lib/madrasti/logic";
import { isNetworkError, QueueFullError, ScopeChangedError } from "@/lib/madrasti/offline-core";
import { searchArabic } from "@/lib/madrasti/arabic-search";
import { persona } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

export default function AttendanceScreen() {
  const { org, locale, can, canIn, perms, identityKey } = useSession();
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
  // The section the open register belongs to (pentest5): marks/names
  // are bound to it, so switching section never displays — or saves —
  // the previous section's كشف under the new selection.
  const [registerSectionId, setRegisterSectionId] = useState("");
  const sectionRef = useRef("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Display-only forgiving name filter for a long register; marks,
  // totals and save/close always cover the whole كشف.
  const [studentQuery, setStudentQuery] = useState("");
  const date = todayIso();
  // Local state is bound to user+organization (wave335 Expo-1), not
  // the organization alone: a session switch inside the SAME
  // organization (deep-link sign-in) must never carry the previous
  // user's register (session, marks, names) into the new session,
  // where a save would queue it under the wrong user. Reset during
  // render (React's adjust-state pattern) so no frame ever paints the
  // previous user's data, and invalidate in-flight open/save via the
  // identity ref below.
  const [stateIdentity, setStateIdentity] = useState(identityKey);
  const orgRef = useRef(identityKey);
  if (stateIdentity !== identityKey) {
    setStateIdentity(identityKey);
    setSectionId("");
    setMarks([]);
    setNames(new Map());
    setSessionId(null);
    setSessionStatus("");
    setRegisterSectionId("");
    setNotice(null);
    setBusy(false);
    setStudentQuery("");
  }
  useEffect(() => {
    orgRef.current = identityKey;
  }, [identityKey]);
  useEffect(() => {
    sectionRef.current = sectionId;
  }, [sectionId]);

  // Switching section clears the previous section's register in the
  // same press (pentest5) — no frame shows it under the new section,
  // and save can never target it while another section is selected.
  function selectSection(nextSectionId: string) {
    if (nextSectionId === sectionId) return;
    setSectionId(nextSectionId);
    sectionRef.current = nextSectionId;
    setMarks([]);
    setNames(new Map());
    setSessionId(null);
    setSessionStatus("");
    setRegisterSectionId("");
    setNotice(null);
    setStudentQuery("");
  }

  // Pentest3-5: permission gate BEFORE any fetch (see invoices.tsx).
  // fetchSections / fetchStudentNames / openRegister write the
  // encrypted offline cache, so a denied user must never trigger
  // them; losing both permissions mid-session re-runs the loader
  // (deps), clears the in-memory register below, and purges the
  // cached registers. Then branch-filter: a teacher who records
  // attendance in one branch never lists (or opens) another
  // branch's sections.
  const allowed = can("attendance.view") || can("attendance.record");
  const sections = useAsync<Awaited<ReturnType<typeof fetchSections>>>(
    async (emit) => {
      if (!orgId || !allowed) return [];
      const visible = (rows: Awaited<ReturnType<typeof fetchSections>>) =>
        rows.filter(
          (section) =>
            canIn("attendance.view", section.branch_id) ||
            canIn("attendance.record", section.branch_id),
        );
      const rows = await fetchSections(orgId, (cached) => emit(visible(cached)));
      return visible(rows);
    },
    [orgId, allowed, perms, identityKey],
  );

  // Student names are shared by invoices/results/attendance: they are
  // purged only when no permission that may show them remains.
  const namesOrphaned =
    !can("finance.view") &&
    !can("grades.view") &&
    !can("attendance.view") &&
    !can("attendance.record");
  useEffect(() => {
    if (allowed || !orgId) return;
    setSectionId("");
    setMarks([]);
    setNames(new Map());
    setSessionId(null);
    setSessionStatus("");
    setRegisterSectionId("");
    setNotice(null);
    void purgeRestrictedScreenCache(orgId, "attendance", { studentNames: namesOrphaned });
  }, [allowed, orgId, namesOrphaned]);

  if (!allowed) {
    return (
      <Screen locale={locale} title={t(locale, "attendance")}>
        <StateView locale={locale} kind="denied" />
      </Screen>
    );
  }

  async function open(): Promise<boolean> {
    // Branch gate too: a section id left over from before a
    // permission change must not open another branch's register.
    const section = (sections.data ?? []).find((row) => row.id === sectionId);
    if (
      !allowed ||
      !orgId ||
      !sectionId ||
      busy ||
      !section ||
      (!canIn("attendance.view", section.branch_id) &&
        !canIn("attendance.record", section.branch_id))
    ) {
      return false;
    }
    const forOrg = orgId;
    const forIdentity = identityKey;
    const forSection = sectionId;
    setBusy(true);
    setNotice(null);
    try {
      const register = await openRegister(forOrg, forSection, date);
      // Names for this register's students only, never the whole
      // roster. Display only: a network failure here must not block a
      // cached register from opening offline.
      const studentNames = await fetchStudentNames(
        forOrg,
        register.records.map((record) => record.student_id),
      ).catch((err: unknown) => {
        if (isNetworkError(err)) return new Map<string, string>();
        throw err;
      });
      if (
        !shouldCommitRegister({
          forSectionId: forSection,
          currentSectionId: sectionRef.current,
          forIdentity,
          currentIdentity: orgRef.current,
        })
      ) {
        return false;
      }
      setNames(studentNames);
      setRegisterSectionId(forSection);
      if (register.stale) setNotice(t(locale, "connStale"));
      setSessionId(register.session?.id ?? null);
      setSessionStatus(register.session?.status ?? "open");
      setMarks(
        register.records.map((record) => ({
          studentId: record.student_id,
          status: record.status,
          minutesLate: record.minutes_late ? String(record.minutes_late) : "",
        })),
      );
      return true;
    } catch (err) {
      if (
        !shouldCommitRegister({
          forSectionId: forSection,
          currentSectionId: sectionRef.current,
          forIdentity,
          currentIdentity: orgRef.current,
        })
      ) {
        return false;
      }
      // A register never opened online cannot be invented offline: its
      // session is the server's authority. Say exactly that.
      setNotice(t(locale, isNetworkError(err) ? "offlineOpenFailed" : "error"));
      return false;
    } finally {
      if (orgRef.current === forIdentity) setBusy(false);
    }
  }

  async function save(close: boolean): Promise<boolean> {
    // Save only the register of the section still selected (pentest5).
    if (!allowed || !sessionId || !orgId || busy || registerSectionId !== sectionId) return false;
    const forOrg = orgId;
    const forIdentity = identityKey;
    const forSession = sessionId;
    setBusy(true);
    setNotice(null);
    try {
      if (close) {
        // Atomic save+close: both queue or neither does, and a partial
        // outcome (marks saved, close not queued) is said plainly.
        const outcome = await saveAndCloseRegister(forOrg, forSession, marks);
        if (orgRef.current !== forIdentity) return false;
        if (outcome.partial) {
          setNotice(t(locale, "savedCloseNotQueued"));
          return false;
        }
        setSessionStatus("closed");
        setNotice(t(locale, outcome.queued ? "savedLocally" : "saved"));
        return true;
      } else {
        const saved = await saveRegister(forOrg, forSession, marks);
        if (orgRef.current !== forIdentity) return false;
        // Offline is not an error: the كشف is stored on the device and
        // syncs when the connection returns.
        setNotice(t(locale, saved.queued ? "savedLocally" : "saved"));
        return true;
      }
    } catch (err) {
      if (orgRef.current !== forIdentity) return false;
      setNotice(
        t(
          locale,
          err instanceof SaveDoneCloseFailedError
            ? "savedCloseFailed"
            : err instanceof ScopeChangedError
              ? "scopeChanged"
              : err instanceof QueueFullError
                ? close
                  ? "queueFullNothingSaved"
                  : "queueFull"
                : "error",
        ),
      );
      return false;
    } finally {
      if (orgRef.current === forIdentity) setBusy(false);
    }
  }

  const totals = attendanceTotals(marks);
  const selectedSection = (sections.data ?? []).find((section) => section.id === sectionId);
  const editable =
    sessionStatus === "open" &&
    selectedSection !== undefined &&
    canIn("attendance.record", selectedSection.branch_id);

  const visibleMarks = searchArabic(
    marks.map((mark, index) => ({ mark, index })),
    studentQuery,
    (entry) => [names.get(entry.mark.studentId) ?? ""],
    { emptyQuery: "all" },
  ).map((result) => result.item);

  return (
    <Screen
      locale={locale}
      title={t(locale, "attendance")}
      footer={
        editable && sessionId && registerSectionId === sectionId ? (
          <Btn
            label={t(locale, "closeDay")}
            live
            busy={busy}
            busyLabel={t(locale, "actionWorking")}
            successLabel={t(locale, "registerClosed")}
            errorLabel={t(locale, "actionFailed")}
            onPress={() => save(true)}
            disabled={busy || !canCloseRegister(marks)}
          />
        ) : undefined
      }
    >
      <DaftarHelp
        screen="attendance"
        locale={locale}
        persona={persona(perms)}
        error={Boolean(sections.error)}
      />
      <Card>
        <SectionTitle>{`${t(locale, "section")} · ${t(locale, "date")} ${date}`}</SectionTitle>
        {sections.loading && !sections.data ? (
          <StateView
            locale={locale}
            kind="loading"
            orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
          />
        ) : null}
        {sections.error ? (
          <StateView locale={locale} kind="error" onRetry={sections.reload} />
        ) : null}
        <View style={[dir.row, styles.rowWrap]}>
          {(sections.data ?? []).map((section) => (
            <Chip
              key={section.id}
              label={section.name}
              selected={sectionId === section.id}
              onPress={() => selectSection(section.id)}
            />
          ))}
        </View>
        {sections.data && sections.data.length === 0 ? (
          <StateView locale={locale} kind="empty" />
        ) : null}
        <Btn
          label={t(locale, "openRegister")}
          live
          busy={busy}
          busyLabel={t(locale, "loading")}
          successLabel={t(locale, "registerOpen")}
          errorLabel={t(locale, "actionFailed")}
          onPress={() => open()}
          disabled={!sectionId || busy}
        />
      </Card>

      {notice ? (
        <Text accessibilityLiveRegion="polite" style={[styles.strong, dir.align]}>
          {notice}
        </Text>
      ) : null}

      {sessionId && registerSectionId === sectionId ? (
        <Card>
          <Text style={[styles.strong, dir.align]}>
            {sessionStatus === "open" ? t(locale, "registerOpen") : t(locale, "registerClosed")} ·{" "}
            {t(locale, "marked")} {formatNumber(totals.marked, locale)} {t(locale, "of")}{" "}
            {formatNumber(totals.total, locale)}
            {totals.percent !== null
              ? ` · ${t(locale, "attendancePercent")} ${formatNumber(totals.percent, locale)}%`
              : ""}
          </Text>
          <View style={[dir.row, { gap: 10 }]}>
            <KpiCard
              label={t(locale, "present")}
              value={formatNumber(totals.present, locale)}
              tone="green"
              icon="check"
            />
            <KpiCard
              label={t(locale, "absent")}
              value={formatNumber(totals.absent, locale)}
              tone="rose"
              icon="clock"
            />
            <KpiCard
              label={t(locale, "late")}
              value={formatNumber(totals.late, locale)}
              tone="amber"
              icon="clock"
            />
          </View>
          {marks.length === 0 ? <StateView locale={locale} kind="empty" /> : null}
          {marks.length > 8 || studentQuery ? (
            <Field
              label={t(locale, "searchStudents")}
              value={studentQuery}
              onChangeText={setStudentQuery}
              locale={locale}
            />
          ) : null}
          {marks.length > 0 && visibleMarks.length === 0 ? (
            <StateView locale={locale} kind="empty" />
          ) : null}
          {visibleMarks.map(({ mark, index }) => (
            <View
              key={mark.studentId}
              style={{
                gap: 8,
                borderTopWidth: 1,
                borderTopColor: colors.line,
                paddingTop: 10,
              }}
            >
              <View style={[dir.row, { alignItems: "center", gap: 10 }]}>
                <AvatarInitials name={names.get(mark.studentId) ?? mark.studentId.slice(0, 8)} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.strong, dir.align]}>
                    {stripBidiControls(names.get(mark.studentId) ?? mark.studentId.slice(0, 8))}
                  </Text>
                  <Text style={[styles.muted, dir.align]}>{formatNumber(index + 1, locale)}</Text>
                </View>
                {mark.status ? (
                  <StatusChip
                    label={t(locale, mark.status)}
                    tone={
                      mark.status === "present"
                        ? "green"
                        : mark.status === "absent"
                          ? "rose"
                          : mark.status === "late"
                            ? "amber"
                            : "sand"
                    }
                  />
                ) : null}
              </View>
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
                  maxLength={3}
                  locale={locale}
                  error={markError(mark) ? t(locale, "minutesError") : null}
                  onChangeText={(value) =>
                    setMarks((rows) =>
                      rows.map((row, i) =>
                        i === index
                          ? { ...row, minutesLate: value.replace(/[^0-9]/g, "").slice(0, 3) }
                          : row,
                      ),
                    )
                  }
                />
              ) : null}
            </View>
          ))}
          {editable ? (
            <>
              <Btn
                label={t(locale, "save")}
                tone="ghost"
                live
                busy={busy}
                busyLabel={t(locale, "actionWorking")}
                successLabel={t(locale, "saved")}
                errorLabel={t(locale, "actionFailed")}
                onPress={() => save(false)}
                disabled={busy}
              />
            </>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}

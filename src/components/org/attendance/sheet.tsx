import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, ClipboardCheck, Lock, RotateCcw, Save, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { PrintButton, PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { ConfirmAction } from "@/components/org/shared";
import { SelectField, TableCard, TextField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { pastelClass, pastelFor } from "@/components/app/notebook-pastel";
import { Button } from "@/components/ui/button";
import { initials } from "@/lib/dashboard";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ATTENDANCE_STATUSES,
  attendanceStatusVariant,
  dirtyStudentIds,
  mergeRosterMarks,
  needsSaveBeforeClose,
  sessionActions,
  sheetErrors,
  sheetTotals,
  statusForKey,
  validateSessionInput,
  type AttendanceRecord,
  type MarkDraft,
  type RosterEntry,
  type SessionType,
} from "@/lib/attendance";
import {
  approveSession,
  deleteEmptySession,
  openSession,
  recordsOptions,
  sessionOptions,
} from "@/lib/attendance-api";
import { getOfflineSnapshot, queuedForSession, subscribeOffline } from "@/lib/offline";
import { closeAttendanceOrQueue, saveAttendanceOrQueue } from "@/lib/offline-sync";
import { errorKey } from "@/lib/errors";
import { fmtDate, fmtPercent, usePrefs } from "@/lib/prefs";
import { hasPerm, hasPermIn, ORG_PERMS } from "@/lib/org";
import { enrollmentsOptions, subjectsOptions } from "@/lib/school-api";
import { useCtx, useOrgPerms } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ReopenDialog, CorrectionDialog } from "@/components/org/attendance/dialogs";
import { todayIso, useSchoolNames } from "@/components/org/attendance/helpers";

export function Sheet({
  orgId,
  orgName,
  onDirtyChange,
}: {
  orgId: string;
  orgName: string;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const perms = useOrgPerms(orgId);
  const account = useCtx();
  const issuedBy = account.data?.account?.display_name ?? account.data?.account?.email ?? undefined;
  const queryClient = useQueryClient();
  const names = useSchoolNames(orgId);
  const { studentName, studentNumber } = names;
  const subjects = useQuery(subjectsOptions(orgId));
  const enrollments = useQuery(enrollmentsOptions(orgId));
  const [sectionId, setSectionId] = useState("");
  const [date, setDate] = useState(todayIso());
  const [type, setType] = useState<SessionType>("daily");
  const [period, setPeriod] = useState("1");
  const [subjectId, setSubjectId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"close" | "approve" | null>(null);
  const [markAllConfirm, setMarkAllConfirm] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [correcting, setCorrecting] = useState<AttendanceRecord | null>(null);
  const [marks, setMarks] = useState<MarkDraft[]>([]);
  const rowRefs = useRef<Array<HTMLTableRowElement | null>>([]);

  const periodNumber = type === "period" ? Number(period) || null : null;
  const session = useQuery({
    ...sessionOptions(orgId, sectionId, date, type, periodNumber),
    enabled: Boolean(sectionId),
  });
  const records = useQuery(recordsOptions(orgId, session.data?.id ?? null));

  // Roster: enrolled students of the section, merged with saved records.
  // Snapshot students who withdrew/transferred stay listed (enrolled=false);
  // the RPC still accepts their marks, so the sheet can always be closed.
  const roster = useMemo<RosterEntry[]>(() => {
    const section = (names.sections.data ?? []).find((s) => s.id === sectionId);
    if (!section) return [];
    const recordByStudent = new Map((records.data ?? []).map((r) => [r.student_id, r]));
    const enrolledIds = new Set(
      (enrollments.data ?? [])
        .filter(
          (e) =>
            e.class_section_id === sectionId &&
            e.academic_year_id === section.academic_year_id &&
            e.status === "enrolled",
        )
        .map((e) => e.student_id),
    );
    const ids = new Set(enrolledIds);
    for (const record of records.data ?? []) ids.add(record.student_id);
    return [...ids]
      .map((studentId) => ({
        studentId,
        record: recordByStudent.get(studentId) ?? null,
        enrolled: enrolledIds.has(studentId),
      }))
      .sort((a, b) => studentName(a.studentId).localeCompare(studentName(b.studentId)));
  }, [sectionId, enrollments.data, records.data, names.sections.data, studentName]);

  const dirtyIds = dirtyStudentIds(marks, roster);
  // Marks saved on-device (queued) are not lost work: they no longer
  // count as unsaved for guards, while dirtyRef below still protects
  // them from refetch merges until the server copy catches up.
  const [queuedSnapshot, setQueuedSnapshot] = useState<string | null>(null);
  const marksKey = (list: readonly MarkDraft[]) =>
    JSON.stringify(
      [...list]
        .sort((a, b) => a.studentId.localeCompare(b.studentId))
        .map((m) => [m.studentId, m.status, m.minutesLate, m.note]),
    );
  const isDirty = dirtyIds.size > 0 && queuedSnapshot !== marksKey(marks);
  // Re-render when the queue changes (flush, park) for the badge.
  useSyncExternalStore(subscribeOffline, getOfflineSnapshot, getOfflineSnapshot);
  const queuedHere = session.data ? queuedForSession(session.data.id) : [];
  const dirtyRef = useRef<ReadonlySet<string>>(dirtyIds);
  useEffect(() => {
    dirtyRef.current = dirtyIds;
  }, [dirtyIds]);

  // Refetches merge around unsaved edits instead of stomping them.
  useEffect(() => {
    setMarks((prev) => mergeRosterMarks(prev, roster, dirtyRef.current));
  }, [roster]);

  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  // Section/date/type/period switches reload the sheet; guard them while
  // marks are unsaved.
  const [discardOpen, setDiscardOpen] = useState(false);
  const pendingChange = useRef<(() => void) | null>(null);
  const guardedChange = (apply: () => void) => {
    if (!isDirty) {
      apply();
      return;
    }
    pendingChange.current = apply;
    setDiscardOpen(true);
  };

  const totals = sheetTotals(marks);
  const errors = sheetErrors(marks);
  const section = (names.sections.data ?? []).find((s) => s.id === sectionId);
  const branchId = section?.branch_id ?? "";
  const canRecord =
    hasPermIn(perms.rows, ORG_PERMS.attendanceRecord, branchId) ||
    hasPerm(perms.rows, ORG_PERMS.attendanceRecord);
  const canApprove = hasPermIn(perms.rows, ORG_PERMS.attendanceApprove, branchId);
  const canCorrect = hasPermIn(perms.rows, ORG_PERMS.attendanceCorrect, branchId);
  const actions = session.data ? sessionActions(session.data.status) : null;
  const editable = Boolean(session.data && actions?.canSave && canRecord);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["org", orgId, "attendance"] });
  const fail = (error: unknown) => {
    setConfirm(null);
    const code = (error as { code?: unknown } | null)?.code;
    setActionError(
      code === "OFFLINE_QUEUE_FULL"
        ? t("offline.queueFull")
        : code === "OFFLINE_QUEUE_PERSIST_FAILED" || code === "OFFLINE_NO_IDENTITY"
          ? t("offline.storageFailed")
          : code === "OFFLINE_CLOSE_NOT_QUEUED"
            ? t("offline.closeNotQueued")
            : t(errorKey(error)),
    );
  };

  const openMutation = useMutation({
    mutationFn: () =>
      openSession({
        orgId,
        sectionId,
        date,
        type,
        period: periodNumber,
        subjectId,
        teacherId,
      }),
    onSuccess: async () => {
      setNotice(t("attendance.opened"));
      setActionError(null);
      await invalidate();
    },
    onError: fail,
  });
  const saveMutation = useMutation({
    // Network failure queues the marks durably on-device instead of
    // losing them; backend refusals still surface as errors.
    mutationFn: () => saveAttendanceOrQueue(session.data?.id ?? "", marks),
    onSuccess: async (outcome) => {
      setNotice(t(outcome === "queued" ? "offline.queuedSave" : "attendance.saved"));
      if (outcome === "queued") setQueuedSnapshot(marksKey(marks));
      setActionError(null);
      if (outcome === "saved") await invalidate();
    },
    onError: fail,
  });
  const transitionMutation = useMutation({
    mutationFn: async (kind: "close" | "approve") => {
      const id = session.data?.id ?? "";
      if (kind === "approve") {
        await approveSession(id);
        return "saved" as const;
      }
      // The DB close counts saved records only: persist local marks
      // first so nothing on screen is silently dropped. Offline,
      // save-then-close queue in order and flush on reconnect.
      return closeAttendanceOrQueue(id, needsSaveBeforeClose(marks, roster) ? marks : null);
    },
    onSuccess: async (outcome) => {
      setConfirm(null);
      setNotice(t(outcome === "queued" ? "offline.queuedClose" : "attendance.saved"));
      if (outcome === "queued") setQueuedSnapshot(marksKey(marks));
      setActionError(null);
      if (outcome === "saved") await invalidate();
    },
    onError: fail,
  });

  const setMark = (studentId: string, patch: Partial<MarkDraft>) =>
    setMarks((prev) => prev.map((m) => (m.studentId === studentId ? { ...m, ...patch } : m)));
  const applyMarkAllPresent = () =>
    setMarks((prev) => prev.map((m) => ({ ...m, status: "present", minutesLate: "" })));
  const markAllPresent = () => {
    if (marks.some((m) => m.status !== null && m.status !== "present")) {
      setMarkAllConfirm(true);
      return;
    }
    applyMarkAllPresent();
  };

  const onRowKey = (index: number, studentId: string, key: string) => {
    const status = statusForKey(key);
    if (status && editable) {
      setMark(studentId, { status, ...(status === "late" ? {} : { minutesLate: "" }) });
      // Late needs minutes: stay on the row and focus that field.
      if (status === "late")
        rowRefs.current[index]?.querySelector<HTMLInputElement>("input[type=number]")?.focus();
      else rowRefs.current[index + 1]?.focus();
      return true;
    }
    if (key === "Home") {
      rowRefs.current[0]?.focus();
      return true;
    }
    if (key === "End") {
      rowRefs.current[rowRefs.current.length - 1]?.focus();
      return true;
    }
    if (key === "ArrowDown") {
      rowRefs.current[index + 1]?.focus();
      return true;
    }
    if (key === "ArrowUp") {
      rowRefs.current[index - 1]?.focus();
      return true;
    }
    return false;
  };

  // One status-button set for both sheet layouts (mobile row cards and
  // the wide/print table) so colours and pressed state never diverge.
  // Card buttons carry their status pastel even unselected, as in the
  // reference sheet; the table keeps outline buttons until selected.
  const statusButtons = (mark: MarkDraft, layout: "card" | "table") => (
    <div
      className={layout === "card" ? "grid grid-cols-4 gap-1.5" : "flex flex-wrap gap-1"}
      role="group"
      aria-label={t("attendance.mark")}
    >
      {ATTENDANCE_STATUSES.map((status) => {
        const selected = mark.status === status;
        return (
          <Button
            key={status}
            type="button"
            size="sm"
            variant={selected ? "default" : "outline"}
            disabled={!editable}
            aria-pressed={selected}
            className={cn(
              "min-h-11 rounded-full",
              layout === "card" ? "px-1 text-sm" : "px-3",
              layout === "card" &&
                !selected &&
                status === "present" &&
                "border-chip-green-foreground/30 bg-chip-green text-chip-green-foreground",
              layout === "card" &&
                !selected &&
                status === "absent" &&
                "border-chip-rose-foreground/30 bg-chip-rose text-chip-rose-foreground",
              layout === "card" &&
                !selected &&
                status === "late" &&
                "border-chip-amber-foreground/30 bg-chip-amber text-chip-amber-foreground",
              layout === "card" &&
                !selected &&
                status === "excused" &&
                "border-chip-sand-foreground/30 bg-chip-sand text-chip-sand-foreground",
              selected && status === "present" && "bg-primary bg-none text-white",
              selected &&
                status === "absent" &&
                "border-margin-red bg-chip-rose bg-none text-stamp",
              selected &&
                status === "late" &&
                "border-chip-amber-foreground bg-chip-amber bg-none text-chip-amber-foreground",
              selected &&
                status === "excused" &&
                "border-chip-sand-foreground bg-chip-sand bg-none text-chip-sand-foreground",
              layout === "card" && selected && "border-2 font-bold",
            )}
            onClick={() =>
              setMark(mark.studentId, {
                status,
                ...(status === "late" ? {} : { minutesLate: "" }),
              })
            }
          >
            {t(`attendance.status.${status}`)}
          </Button>
        );
      })}
    </div>
  );

  if (names.loading) return <LoadingState />;
  if (names.error) return <ErrorState title={t("attendance.loadError")} />;

  const activeSections = (names.sections.data ?? []).filter((s) => s.status === "active");
  const activeSubjects = (subjects.data ?? []).filter(
    (s) =>
      s.status === "active" && (!s.grade_level_id || s.grade_level_id === section?.grade_level_id),
  );
  const activeStaff = (names.staff.data ?? []).filter(
    (s) => s.status === "active" && (!s.branch_id || s.branch_id === branchId),
  );

  return (
    <div className="space-y-5">
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {actionError ? (
        <Alert variant="destructive">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-3 notebook-surface p-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
        <SelectField
          id="att-section"
          label={t("attendance.section")}
          value={sectionId}
          onChange={(v) =>
            guardedChange(() => {
              setSectionId(v);
              setNotice(null);
            })
          }
          options={[
            { value: "", label: t("attendance.pickSection") },
            ...activeSections.map((s) => ({ value: s.id, label: names.sectionLabel(s.id) })),
          ]}
          error={
            formErrors["sectionId"]
              ? t(`attendance.validation.${formErrors["sectionId"]}`)
              : undefined
          }
        />
        <TextField
          id="att-date"
          label={t("attendance.date")}
          type="date"
          value={date}
          onChange={(v) => guardedChange(() => setDate(v))}
          error={formErrors["date"] ? t(`attendance.validation.${formErrors["date"]}`) : undefined}
        />
        <SelectField
          id="att-type"
          label={t("attendance.type")}
          value={type}
          onChange={(v) => guardedChange(() => setType(v as SessionType))}
          options={[
            { value: "daily", label: t("attendance.sessionType.daily") },
            { value: "period", label: t("attendance.sessionType.period") },
          ]}
        />
        {type === "period" ? (
          <TextField
            id="att-period"
            label={t("attendance.period")}
            type="number"
            value={period}
            onChange={(v) => guardedChange(() => setPeriod(v))}
            error={
              formErrors["period"] ? t(`attendance.validation.${formErrors["period"]}`) : undefined
            }
          />
        ) : (
          <SelectField
            id="att-subject"
            label={t("attendance.subject")}
            value={subjectId}
            onChange={setSubjectId}
            options={[
              { value: "", label: t("attendance.noSubject") },
              ...activeSubjects.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        )}
        {type === "period" ? (
          <SelectField
            id="att-subject"
            label={t("attendance.subject")}
            value={subjectId}
            onChange={setSubjectId}
            options={[
              { value: "", label: t("attendance.noSubject") },
              ...activeSubjects.map((s) => ({ value: s.id, label: s.name })),
            ]}
            error={
              formErrors["subjectId"]
                ? t(`attendance.validation.${formErrors["subjectId"]}`)
                : undefined
            }
          />
        ) : null}
        <SelectField
          id="att-teacher"
          label={t("attendance.teacher")}
          value={teacherId}
          onChange={setTeacherId}
          options={[
            { value: "", label: t("attendance.noTeacher") },
            ...activeStaff.map((s) => ({ value: s.id, label: names.staffName(s.id) })),
          ]}
          error={
            formErrors["teacherId"]
              ? t(`attendance.validation.${formErrors["teacherId"]}`)
              : undefined
          }
        />
        <div className="flex items-end">
          <Button
            disabled={!canRecord || openMutation.isPending}
            onClick={() => {
              const errs = validateSessionInput({
                sectionId,
                date,
                type,
                period,
                today: todayIso(),
                subjectId,
                teacherId,
              });
              setFormErrors(errs);
              if (Object.keys(errs).length === 0) openMutation.mutate();
            }}
          >
            <ClipboardCheck className="size-4" aria-hidden />
            {session.data ? t("attendance.reloadSheet") : t("attendance.openSheet")}
          </Button>
        </div>
      </div>

      {!sectionId ? (
        <EmptyState
          title={t("attendance.pickSectionTitle")}
          hint={t("attendance.pickSectionHint")}
        />
      ) : session.isLoading || records.isLoading ? (
        <LoadingState />
      ) : session.isError || records.isError ? (
        <ErrorState title={t("attendance.loadError")} onRetry={() => void session.refetch()} />
      ) : !session.data ? (
        <EmptyState title={t("attendance.noSession")} hint={t("attendance.noSessionHint")} />
      ) : roster.length === 0 ? (
        <div className="space-y-3">
          <EmptyState title={t("attendance.emptyRoster")} hint={t("attendance.emptyRosterHint")} />
          {session.data.status === "open" && canRecord ? (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  await deleteEmptySession(session.data?.id ?? "");
                  await invalidate();
                } catch (error) {
                  fail(error);
                }
              }}
            >
              {t("attendance.deleteEmpty")}
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <PrintHeader
            title={t("attendance.tabs.sheet")}
            organization={orgName}
            branch={names.branchById.get(session.data.branch_id)?.name ?? ""}
            scope={[
              names.sectionLabel(session.data.class_section_id),
              fmtDate(session.data.session_date, lang),
              session.data.session_type === "period"
                ? `${t("attendance.period")} ${session.data.period_number}`
                : t("attendance.sessionType.daily"),
              session.data.subject_id
                ? ((subjects.data ?? []).find((x) => x.id === session.data?.subject_id)?.name ?? "")
                : "",
              session.data.teacher_staff_id ? names.staffName(session.data.teacher_staff_id) : "",
              t(`attendance.sessionStatus.${session.data.status}`),
            ]
              .filter(Boolean)
              .join(" · ")}
            issuedBy={issuedBy}
          />
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Badge variant={attendanceStatusVariant(session.data.status)}>
              {t(`attendance.sessionStatus.${session.data.status}`)}
            </Badge>
            {isDirty ? <Badge variant="outline">{t("attendance.unsavedChanges")}</Badge> : null}
            {queuedHere.length > 0 ? (
              <Badge variant="outline">{t("offline.queuedBadge")}</Badge>
            ) : null}
            <span className="text-sm text-muted-foreground">
              {names.sectionLabel(session.data.class_section_id)} · {session.data.session_date}
              {session.data.session_type === "period"
                ? ` · ${t("attendance.period")} ${session.data.period_number}`
                : ""}
              {names.branchById.get(session.data.branch_id)
                ? ` · ${names.branchById.get(session.data.branch_id)?.name}`
                : ""}
              {session.data.subject_id
                ? ` · ${(subjects.data ?? []).find((x) => x.id === session.data?.subject_id)?.name ?? ""}`
                : ""}
              {session.data.teacher_staff_id
                ? ` · ${names.staffName(session.data.teacher_staff_id)}`
                : ""}
            </span>
            <div className="ms-auto flex flex-wrap gap-2">
              <PrintButton label={t("states.print")} />
              {editable ? (
                <>
                  <Button variant="outline" size="sm" onClick={markAllPresent}>
                    <CheckCheck className="size-4" aria-hidden />
                    {t("attendance.markAllPresent")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={saveMutation.isPending || errors.size > 0 || !isDirty}
                    onClick={() => saveMutation.mutate()}
                  >
                    <Save className="size-4" aria-hidden />
                    {t("attendance.save")}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={totals.unmarked > 0 || errors.size > 0}
                    onClick={() => setConfirm("close")}
                  >
                    <Lock className="size-4" aria-hidden />
                    {t("attendance.close")}
                  </Button>
                </>
              ) : null}
              {actions?.canApprove && canApprove ? (
                <Button size="sm" onClick={() => setConfirm("approve")}>
                  <ShieldCheck className="size-4" aria-hidden />
                  {t("attendance.approve")}
                </Button>
              ) : null}
              {actions?.canReopen && (canApprove || canCorrect) ? (
                <Button variant="outline" size="sm" onClick={() => setReopening(true)}>
                  <RotateCcw className="size-4" aria-hidden />
                  {t("attendance.reopen")}
                </Button>
              ) : null}
            </div>
          </div>

          {/* Reference-sheet hierarchy: present/absent/late first as the
              big pastel triple; total/excused/unmarked stay visible but
              secondary, so a phone never opens on six equal KPIs. */}
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2 sm:gap-3" data-attendance-kpi="primary">
              {(
                [
                  ["present", totals.present, "bg-chip-green"],
                  ["absent", totals.absent, "bg-chip-rose"],
                  ["late", totals.late, "bg-chip-amber"],
                ] as const
              ).map(([key, value, tone]) => (
                <div
                  key={key}
                  className={cn(
                    "rounded-xl border border-border-green px-3 py-3 text-center",
                    tone,
                  )}
                >
                  <p className="font-display text-[30px] font-extrabold leading-9 tabular-nums text-ink-navy">
                    {value}
                  </p>
                  <p className="text-xs font-semibold text-foreground/80">
                    {t(`attendance.totals.${key}`)}
                  </p>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2 sm:gap-3" data-attendance-kpi="secondary">
              {(
                [
                  ["total", totals.total, "bg-chip-blue"],
                  ["excused", totals.excused, "bg-chip-sand"],
                  ["unmarked", totals.unmarked, "bg-chip-lavender"],
                ] as const
              ).map(([key, value, tone]) => (
                <div
                  key={key}
                  className={cn(
                    "flex flex-wrap items-baseline justify-center gap-x-1.5 rounded-xl border border-border-green px-2 py-1.5 text-center",
                    tone,
                  )}
                >
                  <span className="font-display text-lg font-bold tabular-nums text-ink-navy">
                    {value}
                  </span>
                  <span className="text-xs font-semibold text-foreground/80">
                    {t(`attendance.totals.${key}`)}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("attendance.rate")}:{" "}
            <span className="font-semibold tabular-nums">
              {totals.rate === null ? "—" : fmtPercent(totals.rate, lang, 1)}
            </span>{" "}
            <span className="hidden md:inline print:hidden"> · {t("attendance.keyboardHint")}</span>
          </p>

          {/* Below md the sheet is row cards (pastel avatar + name +
              coloured status buttons), never a sideways-scrolling
              table; the table below serves wide screens and print.
              Both layouts edit the same marks state. */}
          <ul className="space-y-2.5 md:hidden print:hidden" data-attendance-view="cards">
            {marks.map((mark, index) => {
              const rowError = errors.get(mark.studentId);
              const record = roster[index]?.record ?? null;
              return (
                <li key={mark.studentId} className="notebook-surface p-3.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold",
                        pastelClass(pastelFor(mark.studentId)),
                      )}
                    >
                      {initials(studentName(mark.studentId))}
                    </span>
                    <span className="min-w-0 flex-1">
                      <p className="font-semibold leading-snug">
                        {studentName(mark.studentId)}{" "}
                        {roster[index] && !roster[index].enrolled ? (
                          <Badge variant="outline">{t("attendance.notEnrolled")}</Badge>
                        ) : null}
                      </p>
                      <p className="text-xs tabular-nums text-muted-foreground" dir="ltr">
                        {studentNumber(mark.studentId)}
                      </p>
                    </span>
                    {actions?.canCorrect && canCorrect ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-11 shrink-0"
                        disabled={!record}
                        onClick={() => record && setCorrecting(record)}
                      >
                        {t("attendance.correct")}
                      </Button>
                    ) : null}
                  </div>
                  <div className="mt-3">{statusButtons(mark, "card")}</div>
                  {rowError && rowError !== "noteTooLong" ? (
                    <p
                      id={`att-card-err-${mark.studentId}`}
                      className="mt-1.5 text-xs text-destructive"
                    >
                      {t(`attendance.validation.${rowError}`)}
                    </p>
                  ) : null}
                  {editable ? (
                    <div className="mt-2.5 flex gap-2">
                      {mark.status === "late" ? (
                        <Input
                          type="number"
                          min={1}
                          max={600}
                          value={mark.minutesLate}
                          aria-label={t("attendance.minutesLate")}
                          aria-invalid={rowError === "minutesLate"}
                          aria-describedby={
                            rowError === "minutesLate"
                              ? `att-card-err-${mark.studentId}`
                              : undefined
                          }
                          className="h-11 w-24 shrink-0 tabular-nums"
                          onChange={(e) => setMark(mark.studentId, { minutesLate: e.target.value })}
                        />
                      ) : null}
                      <Input
                        value={mark.note}
                        aria-label={t("attendance.note")}
                        aria-invalid={rowError === "noteTooLong"}
                        placeholder={t("attendance.note")}
                        className="h-11 min-w-0 flex-1"
                        onChange={(e) => setMark(mark.studentId, { note: e.target.value })}
                      />
                    </div>
                  ) : mark.note || (mark.status === "late" && mark.minutesLate) ? (
                    <p className="mt-2 text-sm text-muted-foreground">
                      {mark.status === "late" && mark.minutesLate
                        ? `${t("attendance.minutesLate")}: ${mark.minutesLate}`
                        : ""}
                      {mark.status === "late" && mark.minutesLate && mark.note ? " · " : ""}
                      {mark.note}
                    </p>
                  ) : null}
                  {rowError === "noteTooLong" ? (
                    <p className="mt-1 text-xs text-destructive">
                      {t("attendance.validation.noteTooLong")}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block print:block" data-attendance-view="table">
            <TableCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">#</TableHead>
                    <TableHead>{t("attendance.student")}</TableHead>
                    <TableHead>{t("attendance.mark")}</TableHead>
                    <TableHead className="w-32">{t("attendance.minutesLate")}</TableHead>
                    <TableHead>{t("attendance.note")}</TableHead>
                    {actions?.canCorrect && canCorrect ? (
                      <TableHead className="w-28 print:hidden">{t("attendance.correct")}</TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {marks.map((mark, index) => {
                    const rowError = errors.get(mark.studentId);
                    const record = roster[index]?.record ?? null;
                    return (
                      <TableRow
                        key={mark.studentId}
                        ref={(el) => {
                          rowRefs.current[index] = el;
                        }}
                        tabIndex={0}
                        aria-label={studentName(mark.studentId)}
                        className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onKeyDown={(event) => {
                          const target = event.target as HTMLElement;
                          if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
                          if (onRowKey(index, mark.studentId, event.key)) event.preventDefault();
                        }}
                      >
                        <TableCell className="tabular-nums text-muted-foreground">
                          {index + 1}
                        </TableCell>
                        <TableCell className="sticky start-0 bg-card">
                          <span className="flex items-center gap-2.5">
                            <span
                              aria-hidden
                              className={cn(
                                "grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold",
                                pastelClass(pastelFor(mark.studentId)),
                              )}
                            >
                              {initials(studentName(mark.studentId))}
                            </span>
                            <span>
                              <p className="font-medium">
                                {studentName(mark.studentId)}{" "}
                                {roster[index] && !roster[index].enrolled ? (
                                  <Badge variant="outline">{t("attendance.notEnrolled")}</Badge>
                                ) : null}
                              </p>
                              <p className="text-xs tabular-nums text-muted-foreground" dir="ltr">
                                {studentNumber(mark.studentId)}
                              </p>
                            </span>
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="hidden font-semibold print:block">
                            {mark.status ? t(`attendance.status.${mark.status}`) : "—"}
                          </span>
                          <div className="print:hidden">{statusButtons(mark, "table")}</div>
                          {rowError && rowError !== "noteTooLong" ? (
                            <p
                              id={`att-err-${mark.studentId}`}
                              className="mt-1 text-xs text-destructive"
                            >
                              {t(`attendance.validation.${rowError}`)}
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <span className="hidden tabular-nums print:block">
                            {mark.status === "late" && mark.minutesLate ? mark.minutesLate : "—"}
                          </span>
                          <span className="print:hidden">
                            <Input
                              type="number"
                              min={1}
                              max={600}
                              value={mark.minutesLate}
                              disabled={!editable || mark.status !== "late"}
                              aria-label={t("attendance.minutesLate")}
                              aria-invalid={rowError === "minutesLate"}
                              aria-describedby={
                                rowError === "minutesLate" ? `att-err-${mark.studentId}` : undefined
                              }
                              className="h-11 w-24 tabular-nums"
                              onChange={(e) =>
                                setMark(mark.studentId, { minutesLate: e.target.value })
                              }
                            />
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="hidden print:block">{mark.note || "—"}</span>
                          <span className="print:hidden">
                            <Input
                              value={mark.note}
                              disabled={!editable}
                              aria-label={t("attendance.note")}
                              aria-invalid={rowError === "noteTooLong"}
                              className="h-11 min-w-36"
                              onChange={(e) => setMark(mark.studentId, { note: e.target.value })}
                            />
                          </span>
                          {rowError === "noteTooLong" ? (
                            <p className="mt-1 text-xs text-destructive">
                              {t("attendance.validation.noteTooLong")}
                            </p>
                          ) : null}
                        </TableCell>
                        {actions?.canCorrect && canCorrect ? (
                          <TableCell className="print:hidden">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!record}
                              onClick={() => record && setCorrecting(record)}
                            >
                              {t("attendance.correct")}
                            </Button>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableCard>
          </div>
          {editable ? (
            <div className="sticky bottom-20 z-10 flex flex-wrap gap-2 rounded-xl border border-border-green bg-card p-3 shadow-[var(--shadow-pop)] print:hidden md:bottom-4">
              <Button
                size="lg"
                className="min-h-[54px] flex-1 text-[17px]"
                disabled={saveMutation.isPending || errors.size > 0 || !isDirty}
                onClick={() => saveMutation.mutate()}
              >
                <Save className="size-5" aria-hidden />
                {t("attendance.save")}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="min-h-[54px] text-[17px]"
                disabled={totals.unmarked > 0 || errors.size > 0}
                onClick={() => setConfirm("close")}
              >
                <Lock className="size-5" aria-hidden />
                {t("attendance.close")}
              </Button>
            </div>
          ) : null}
          <PrintFooter issuedBy={issuedBy} />
        </>
      )}

      <ConfirmAction
        open={discardOpen}
        onOpenChange={(open) => !open && setDiscardOpen(false)}
        title={t("attendance.discardTitle")}
        body={t("attendance.discardBody")}
        confirmLabel={t("attendance.discard")}
        pending={false}
        onConfirm={() => {
          setDiscardOpen(false);
          setMarks([]);
          pendingChange.current?.();
          pendingChange.current = null;
        }}
      />
      <ConfirmAction
        open={markAllConfirm}
        onOpenChange={(open) => !open && setMarkAllConfirm(false)}
        title={t("attendance.markAllPresent")}
        body={t("attendance.markAllConfirm")}
        confirmLabel={t("attendance.markAllPresent")}
        pending={false}
        onConfirm={() => {
          setMarkAllConfirm(false);
          applyMarkAllPresent();
        }}
      />
      <ConfirmAction
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm ? t(`attendance.confirm.${confirm}Title`) : ""}
        body={confirm ? t(`attendance.confirm.${confirm}Body`) : ""}
        confirmLabel={confirm ? t(`attendance.${confirm}`) : ""}
        pending={transitionMutation.isPending}
        onConfirm={() => confirm && transitionMutation.mutate(confirm)}
      />
      {reopening && session.data ? (
        <ReopenDialog
          sessionId={session.data.id}
          onClose={() => setReopening(false)}
          onDone={async () => {
            setReopening(false);
            setNotice(t("attendance.saved"));
            await invalidate();
          }}
        />
      ) : null}
      {correcting ? (
        <CorrectionDialog
          record={correcting}
          studentName={studentName(correcting.student_id)}
          onClose={() => setCorrecting(null)}
          onDone={async () => {
            setCorrecting(null);
            setNotice(t("attendance.corrected"));
            await invalidate();
          }}
        />
      ) : null}
    </div>
  );
}

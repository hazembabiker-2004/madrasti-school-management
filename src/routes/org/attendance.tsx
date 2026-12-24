import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCheck, ClipboardCheck, Lock, RotateCcw, Save, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { PrintButton, PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import {
  FilterSelect,
  Pagination,
  SearchBox,
  SelectField,
  TableCard,
  TextField,
} from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ATTENDANCE_STATUSES,
  attendanceStatusVariant,
  dirtyStudentIds,
  localTodayIso,
  mergeRosterMarks,
  needsSaveBeforeClose,
  sessionActions,
  sheetErrors,
  sheetTotals,
  sortSummary,
  statusForKey,
  validateCorrection,
  validateReportRange,
  validateSessionInput,
  type AttendanceRecord,
  type AttendanceStatus,
  type MarkDraft,
  type RosterEntry,
  type SessionType,
} from "@/lib/attendance";
import {
  approveSession,
  closeSession,
  correctRecord,
  deleteEmptySession,
  openSession,
  recordsOptions,
  reopenSession,
  reportRecordsOptions,
  reportSessionsOptions,
  saveMarks,
  sessionOptions,
  summaryOptions,
} from "@/lib/attendance-api";
import { errorKey } from "@/lib/errors";
import { fmtDate, fmtPercent, orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { hasPerm, hasPermIn, ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import { paginate } from "@/lib/school";
import {
  enrollmentsOptions,
  gradesOptions,
  personIdentifiersOptions,
  schoolPersonsOptions,
  sectionsOptions,
  staffOptions,
  studentsOptions,
  subjectsOptions,
} from "@/lib/school-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/org/attendance")({
  head: () => ({ meta: [{ title: "الحضور والغياب | مدرستي" }] }),
  component: AttendancePage,
});

const todayIso = () => localTodayIso();

function AttendancePage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("attendance.title")}
      subtitle={t("attendance.subtitle")}
      perm={ORG_PERMS.attendanceView}
    >
      {(orgId, membership) => (
        <Attendance orgId={orgId} orgName={localizedOrgName(membership, lang)} />
      )}
    </RequireOrg>
  );
}

function Attendance({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("sheet");
  const [sheetDirty, setSheetDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          // Unsaved marks live in Sheet; leaving the tab unmounts it.
          if (sheetDirty && next !== tab) setPendingTab(next);
          else setTab(next);
        }}
        className="space-y-5"
      >
        <TabsList className="print:hidden">
          <TabsTrigger value="sheet">{t("attendance.tabs.sheet")}</TabsTrigger>
          <TabsTrigger value="reports">{t("attendance.tabs.reports")}</TabsTrigger>
        </TabsList>
        <TabsContent value="sheet">
          <Sheet orgId={orgId} orgName={orgName} onDirtyChange={setSheetDirty} />
        </TabsContent>
        <TabsContent value="reports">
          <Reports orgId={orgId} orgName={orgName} />
        </TabsContent>
      </Tabs>
      <ConfirmAction
        open={pendingTab !== null}
        onOpenChange={(open) => !open && setPendingTab(null)}
        title={t("attendance.discardTitle")}
        body={t("attendance.discardBody")}
        confirmLabel={t("attendance.discard")}
        pending={false}
        onConfirm={() => {
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
        }}
      />
    </>
  );
}

function useSchoolNames(orgId: string) {
  const persons = useQuery(schoolPersonsOptions(orgId));
  const students = useQuery(studentsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const grades = useQuery(gradesOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const identifiers = useQuery(personIdentifiersOptions(orgId));
  const personById = useMemo(
    () => new Map((persons.data ?? []).map((p) => [p.id, p])),
    [persons.data],
  );
  const studentById = useMemo(
    () => new Map((students.data ?? []).map((s) => [s.id, s])),
    [students.data],
  );
  const sectionById = useMemo(
    () => new Map((sections.data ?? []).map((s) => [s.id, s])),
    [sections.data],
  );
  const gradeById = useMemo(
    () => new Map((grades.data ?? []).map((g) => [g.id, g])),
    [grades.data],
  );
  const branchById = useMemo(
    () => new Map((branches.data ?? []).map((b) => [b.id, b])),
    [branches.data],
  );
  const studentName = useCallback(
    (studentId: string) => {
      const student = studentById.get(studentId);
      return student ? (personById.get(student.person_id)?.full_name ?? "—") : "—";
    },
    [studentById, personById],
  );
  const studentNumber = useCallback(
    (studentId: string) => {
      const student = studentById.get(studentId);
      return student ? (identifiers.data?.get(student.person_id) ?? "—") : "—";
    },
    [studentById, identifiers.data],
  );
  const sectionLabel = (sectionId: string) => {
    const section = sectionById.get(sectionId);
    if (!section) return "—";
    const grade = gradeById.get(section.grade_level_id)?.name;
    return grade ? `${grade} · ${section.name}` : section.name;
  };
  const staffName = (staffId: string) => {
    const member = (staff.data ?? []).find((s) => s.id === staffId);
    return member ? (personById.get(member.person_id)?.full_name ?? "—") : "—";
  };
  const loading =
    persons.isLoading || students.isLoading || sections.isLoading || branches.isLoading;
  const error = persons.isError || students.isError || sections.isError || branches.isError;
  return {
    persons,
    students,
    staff,
    sections,
    grades,
    branches,
    studentName,
    studentNumber,
    sectionLabel,
    staffName,
    branchById,
    loading,
    error,
  };
}

function Sheet({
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
  const isDirty = dirtyIds.size > 0;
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
    setActionError(t(errorKey(error)));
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
    mutationFn: () => saveMarks(session.data?.id ?? "", marks),
    onSuccess: async () => {
      setNotice(t("attendance.saved"));
      setActionError(null);
      await invalidate();
    },
    onError: fail,
  });
  const transitionMutation = useMutation({
    mutationFn: async (kind: "close" | "approve") => {
      const id = session.data?.id ?? "";
      if (kind === "approve") return approveSession(id);
      // The DB close counts saved records only: persist local marks
      // first so nothing on screen is silently dropped.
      if (needsSaveBeforeClose(marks, roster)) await saveMarks(id, marks);
      return closeSession(id);
    },
    onSuccess: async () => {
      setConfirm(null);
      setNotice(t("attendance.saved"));
      setActionError(null);
      await invalidate();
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

          <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {(
              [
                ["total", totals.total],
                ["present", totals.present],
                ["absent", totals.absent],
                ["late", totals.late],
                ["excused", totals.excused],
                ["unmarked", totals.unmarked],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="px-3 py-2 text-center">
                <p className="text-xl font-bold tabular-nums">{value}</p>
                <p className="text-xs text-muted-foreground">{t(`attendance.totals.${key}`)}</p>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {t("attendance.rate")}:{" "}
            <span className="font-semibold tabular-nums">
              {totals.rate === null ? "—" : fmtPercent(totals.rate, lang, 1)}
            </span>{" "}
            <span className="print:hidden"> · {t("attendance.keyboardHint")}</span>
          </p>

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
                        <p className="font-medium">
                          {studentName(mark.studentId)}{" "}
                          {roster[index] && !roster[index].enrolled ? (
                            <Badge variant="outline">{t("attendance.notEnrolled")}</Badge>
                          ) : null}
                        </p>
                        <p className="text-xs tabular-nums text-muted-foreground" dir="ltr">
                          {studentNumber(mark.studentId)}
                        </p>
                      </TableCell>
                      <TableCell>
                        <span className="hidden font-semibold print:block">
                          {mark.status ? t(`attendance.status.${mark.status}`) : "—"}
                        </span>
                        <div
                          className="flex flex-wrap gap-1 print:hidden"
                          role="group"
                          aria-label={t("attendance.mark")}
                        >
                          {ATTENDANCE_STATUSES.map((status) => (
                            <Button
                              key={status}
                              type="button"
                              size="sm"
                              variant={mark.status === status ? "default" : "outline"}
                              disabled={!editable}
                              aria-pressed={mark.status === status}
                              className={cn(
                                "h-11 px-3",
                                mark.status === status && status === "absent" && "bg-destructive",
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
                          ))}
                        </div>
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

function ReopenDialog({
  sessionId,
  onClose,
  onDone,
}: {
  sessionId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => reopenSession(sessionId, reason.trim()),
    onSuccess: onDone,
    onError: (e) => setError(t(errorKey(e))),
  });
  const invalid = reason.trim().length < 3 || reason.trim().length > 500;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("attendance.confirm.reopenTitle")}</DialogTitle>
          <DialogDescription>{t("attendance.confirm.reopenBody")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <TextField
            id="reopen-reason"
            label={t("attendance.reopenReason")}
            value={reason}
            onChange={setReason}
            error={touched && invalid ? t("attendance.validation.reason") : undefined}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t("attendance.cancel")}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => {
              setTouched(true);
              if (!invalid) mutation.mutate();
            }}
          >
            {t("attendance.reopen")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CorrectionDialog({
  record,
  studentName,
  onClose,
  onDone,
}: {
  record: AttendanceRecord;
  studentName: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<AttendanceStatus>(record.status ?? "present");
  const [reason, setReason] = useState("");
  const [minutesLate, setMinutesLate] = useState(
    record.minutes_late ? String(record.minutes_late) : "",
  );
  const [note, setNote] = useState(record.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => correctRecord({ recordId: record.id, status, reason, minutesLate, note }),
    onSuccess: onDone,
    onError: (e) => setError(t(errorKey(e))),
  });
  const [touched, setTouched] = useState(false);
  const checks = validateCorrection({ status, reason, minutesLate, note });
  const reasonError = touched && checks.reason;
  const minutesError = touched && checks.minutes;
  const noteError = touched && checks.note;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("attendance.correctionTitle", { name: studentName })}</DialogTitle>
          <DialogDescription>{t("attendance.correctionHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <SelectField
            id="corr-status"
            label={t("attendance.mark")}
            value={status}
            onChange={(v) => setStatus(v as AttendanceStatus)}
            options={ATTENDANCE_STATUSES.map((s) => ({
              value: s,
              label: t(`attendance.status.${s}`),
            }))}
          />
          {status === "late" ? (
            <TextField
              id="corr-minutes"
              label={t("attendance.minutesLate")}
              type="number"
              value={minutesLate}
              onChange={setMinutesLate}
              error={minutesError ? t("attendance.validation.minutesLate") : undefined}
            />
          ) : null}
          <TextField
            id="corr-reason"
            label={t("attendance.correctionReason")}
            value={reason}
            onChange={setReason}
            error={reasonError ? t("attendance.validation.reason") : undefined}
          />
          <TextField
            id="corr-note"
            label={t("attendance.note")}
            value={note}
            onChange={setNote}
            error={noteError ? t("attendance.validation.noteTooLong") : undefined}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t("attendance.cancel")}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => {
              setTouched(true);
              if (!checks.reason && !checks.minutes && !checks.note) mutation.mutate();
            }}
          >
            {t("attendance.correct")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Reports({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const names = useSchoolNames(orgId);
  const account = useCtx();
  const issuedBy = account.data?.account?.display_name ?? account.data?.account?.email ?? undefined;
  const { studentName, studentNumber } = names;
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return localTodayIso(d);
  });
  const [to, setTo] = useState(todayIso());
  const [branchId, setBranchId] = useState("all");
  const [sectionId, setSectionId] = useState("all");
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const rangeError = validateReportRange(from, to);
  const filters = { from, to, branchId, sectionId };
  const summary = useQuery({ ...summaryOptions(orgId, filters), enabled: !rangeError });
  const sessions = useQuery({ ...reportSessionsOptions(orgId, filters), enabled: !rangeError });
  const sessionIds = useMemo(() => (sessions.data ?? []).map((s) => s.id), [sessions.data]);
  const records = useQuery(reportRecordsOptions(orgId, sessionIds));
  const sessionById = useMemo(
    () => new Map((sessions.data ?? []).map((s) => [s.id, s])),
    [sessions.data],
  );

  const absenceRows = useMemo(() => {
    const rows = (records.data ?? []).filter(
      (r) => r.status !== "present" && (status === "all" || r.status === status),
    );
    const q = query.trim().toLowerCase();
    return rows
      .filter(
        (r) =>
          !q ||
          studentName(r.student_id).toLowerCase().includes(q) ||
          studentNumber(r.student_id).toLowerCase().includes(q),
      )
      .sort((a, b) =>
        (sessionById.get(b.session_id)?.session_date ?? "").localeCompare(
          sessionById.get(a.session_id)?.session_date ?? "",
        ),
      );
  }, [records.data, status, query, sessionById, studentName, studentNumber]);
  const { pages, safePage, pageRows } = paginate(absenceRows, page, PAGE_SIZE);
  const summaryRows = sortSummary(summary.data ?? []);

  if (names.loading) return <LoadingState />;
  if (names.error) return <ErrorState title={t("attendance.loadError")} />;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 notebook-surface p-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
        <TextField
          id="rep-from"
          label={t("attendance.from")}
          type="date"
          value={from}
          onChange={setFrom}
        />
        <TextField
          id="rep-to"
          label={t("attendance.to")}
          type="date"
          value={to}
          onChange={setTo}
          error={rangeError ? t(`attendance.validation.${rangeError}`) : undefined}
        />
        <SelectField
          id="rep-branch"
          label={t("attendance.branch")}
          value={branchId}
          onChange={(v) => {
            setBranchId(v);
            setSectionId("all");
            setPage(1);
          }}
          options={[
            { value: "all", label: t("attendance.allBranches") },
            ...(names.branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        <SelectField
          id="rep-section"
          label={t("attendance.section")}
          value={sectionId}
          onChange={setSectionId}
          options={[
            { value: "all", label: t("attendance.allSections") },
            ...(names.sections.data ?? [])
              .filter((s) => branchId === "all" || s.branch_id === branchId)
              .map((s) => ({ value: s.id, label: names.sectionLabel(s.id) })),
          ]}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">{t("attendance.draftsExcluded")}</p>
        <span className="ms-auto">
          <PrintButton
            label={t("states.print")}
            disabled={
              Boolean(rangeError) ||
              summary.isLoading ||
              sessions.isLoading ||
              summary.isError ||
              sessions.isError ||
              records.isError ||
              (summaryRows.length === 0 && absenceRows.length === 0)
            }
          />
        </span>
      </div>
      {rangeError ? null : summary.isLoading || sessions.isLoading ? (
        <LoadingState />
      ) : summary.isError || sessions.isError || records.isError ? (
        <ErrorState
          title={t("attendance.loadError")}
          onRetry={() => {
            void summary.refetch();
            void sessions.refetch();
            void records.refetch();
          }}
        />
      ) : summaryRows.length === 0 && absenceRows.length === 0 ? (
        <EmptyState title={t("attendance.emptyReport")} hint={t("attendance.emptyReportHint")} />
      ) : (
        <>
          <PrintHeader
            title={t("attendance.tabs.reports")}
            organization={orgName}
            branch={
              branchId === "all"
                ? t("attendance.allBranches")
                : (names.branchById.get(branchId)?.name ?? "")
            }
            scope={[
              sectionId === "all" ? t("attendance.allSections") : names.sectionLabel(sectionId),
              `${fmtDate(from, lang)} – ${fmtDate(to, lang)}`,
              status === "all" ? t("attendance.allStatuses") : t(`attendance.status.${status}`),
            ].join(" · ")}
            issuedBy={issuedBy}
          />
          <h2 className="text-lg font-semibold">{t("attendance.summaryTitle")}</h2>
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("attendance.student")}</TableHead>
                  <TableHead>{t("attendance.status.present")}</TableHead>
                  <TableHead>{t("attendance.status.absent")}</TableHead>
                  <TableHead>{t("attendance.status.late")}</TableHead>
                  <TableHead>{t("attendance.status.excused")}</TableHead>
                  <TableHead>{t("attendance.rate")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summaryRows.map((row) => (
                  <TableRow key={row.student_id}>
                    <TableCell className="font-medium">{studentName(row.student_id)}</TableCell>
                    <TableCell className="tabular-nums">{row.present_count}</TableCell>
                    <TableCell className="tabular-nums">{row.absent_count}</TableCell>
                    <TableCell className="tabular-nums">{row.late_count}</TableCell>
                    <TableCell className="tabular-nums">{row.excused_count}</TableCell>
                    <TableCell className="tabular-nums">
                      {row.attendance_rate === null
                        ? "—"
                        : fmtPercent(row.attendance_rate, lang, 1)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>

          <h2 className="text-lg font-semibold">{t("attendance.absenceTitle")}</h2>
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <SearchBox
              value={query}
              label={t("attendance.searchStudent")}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
            />
            <FilterSelect
              value={status}
              label={t("attendance.mark")}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
              options={[
                { value: "all", label: t("attendance.allStatuses") },
                ...ATTENDANCE_STATUSES.filter((s) => s !== "present").map((s) => ({
                  value: s,
                  label: t(`attendance.status.${s}`),
                })),
              ]}
            />
          </div>
          {records.isLoading ? (
            <LoadingState />
          ) : absenceRows.length === 0 ? (
            <EmptyState
              title={t("attendance.emptyAbsence")}
              hint={t("attendance.emptyAbsenceHint")}
            />
          ) : (
            <>
              <div className="print:hidden">
                <TableCard>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("attendance.date")}</TableHead>
                        <TableHead>{t("attendance.student")}</TableHead>
                        <TableHead>{t("attendance.section")}</TableHead>
                        <TableHead>{t("attendance.mark")}</TableHead>
                        <TableHead>{t("attendance.note")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageRows.map((record) => {
                        const session = sessionById.get(record.session_id);
                        return (
                          <TableRow key={record.id}>
                            <TableCell className="tabular-nums">
                              {session?.session_date ?? "—"}
                              {session?.session_type === "period"
                                ? ` · ${t("attendance.period")} ${session.period_number}`
                                : ""}
                            </TableCell>
                            <TableCell className="font-medium">
                              {studentName(record.student_id)}
                            </TableCell>
                            <TableCell>
                              {session ? names.sectionLabel(session.class_section_id) : "—"}
                            </TableCell>
                            <TableCell>
                              <Badge variant={attendanceStatusVariant(record.status)}>
                                {record.status ? t(`attendance.status.${record.status}`) : "—"}
                                {record.status === "late" && record.minutes_late
                                  ? ` · ${record.minutes_late}`
                                  : ""}
                              </Badge>
                            </TableCell>
                            <TableCell>{record.note ?? "—"}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableCard>
                <Pagination page={safePage} pages={pages} onPage={setPage} />
              </div>
              <div className="hidden print:block">
                <TableCard>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("attendance.date")}</TableHead>
                        <TableHead>{t("attendance.student")}</TableHead>
                        <TableHead>{t("attendance.section")}</TableHead>
                        <TableHead>{t("attendance.mark")}</TableHead>
                        <TableHead>{t("attendance.note")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {absenceRows.map((record) => {
                        const session = sessionById.get(record.session_id);
                        return (
                          <TableRow key={record.id}>
                            <TableCell className="tabular-nums">
                              {session?.session_date ?? "—"}
                              {session?.session_type === "period"
                                ? ` · ${t("attendance.period")} ${session.period_number}`
                                : ""}
                            </TableCell>
                            <TableCell className="font-medium">
                              {studentName(record.student_id)}
                            </TableCell>
                            <TableCell>
                              {session ? names.sectionLabel(session.class_section_id) : "—"}
                            </TableCell>
                            <TableCell>
                              {record.status ? t(`attendance.status.${record.status}`) : "—"}
                              {record.status === "late" && record.minutes_late
                                ? ` · ${record.minutes_late}`
                                : ""}
                            </TableCell>
                            <TableCell>{record.note ?? "—"}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableCard>
              </div>
            </>
          )}
          <PrintFooter issuedBy={issuedBy} />
        </>
      )}
    </div>
  );
}

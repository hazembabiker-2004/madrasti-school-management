import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useCallback, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import {
  FilterSelect,
  Pagination,
  SchoolStatusBadge,
  SearchBox,
  SelectField,
  TableCard,
  TextField,
} from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorKey } from "@/lib/errors";
import { hasPerm, hasPermIn, ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import {
  ENROLLMENT_STATUSES,
  enrolledSectionError,
  enrolledSectionOptions,
  enrollmentTransitions,
  filterRows,
  paginate,
  sectionSeats,
  validateEnrollment,
  type Enrollment,
  type EnrollmentInput,
  type SchoolErrors,
} from "@/lib/school";
import {
  createEnrollment,
  enrollmentsOptions,
  gradesOptions,
  schoolPersonsOptions,
  sectionsOptions,
  setEnrollmentStatus,
  studentsOptions,
  termsOptions,
  yearsOptions,
} from "@/lib/school-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/enrollments")({
  head: () => ({ meta: [{ title: "التسجيل والقبول | مدرستي" }] }),
  component: EnrollmentsPage,
});

const EMPTY: EnrollmentInput = {
  studentId: "",
  academicYearId: "",
  academicTermId: "",
  classSectionId: "",
  status: "applied",
  notes: "",
};

function EnrollmentsPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("school.enrollmentsTitle")}
      subtitle={t("school.enrollmentsSubtitle")}
      perm={ORG_PERMS.enrollmentsView}
    >
      {(orgId) => <Enrollments orgId={orgId} />}
    </RequireOrg>
  );
}

function Enrollments({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const enrollments = useQuery(enrollmentsOptions(orgId));
  const students = useQuery(studentsOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));
  const years = useQuery(yearsOptions(orgId));
  const terms = useQuery(termsOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const grades = useQuery(gradesOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [year, setYear] = useState("all");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<{ enrollment: Enrollment; next: string } | null>(null);
  const [enrollSectionId, setEnrollSectionId] = useState("");
  const [enrollSectionErrorKey, setEnrollSectionErrorKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canManage = hasPerm(perms.rows, ORG_PERMS.enrollmentsManage);
  const personById = useMemo(
    () => new Map((persons.data ?? []).map((p) => [p.id, p])),
    [persons.data],
  );
  const studentById = useMemo(
    () => new Map((students.data ?? []).map((s) => [s.id, s])),
    [students.data],
  );
  const studentName = useCallback(
    (studentId: string) => {
      const student = studentById.get(studentId);
      return student
        ? (personById.get(student.person_id)?.full_name ?? t("school.none"))
        : t("school.none");
    },
    [studentById, personById, t],
  );
  const yearById = useMemo(() => new Map((years.data ?? []).map((y) => [y.id, y])), [years.data]);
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
  const sectionLabel = (sectionId: string | null) => {
    if (!sectionId) return t("school.none");
    const section = sectionById.get(sectionId);
    if (!section) return t("school.none");
    const grade = gradeById.get(section.grade_level_id)?.name;
    return grade ? `${grade} · ${section.name}` : section.name;
  };

  const filtered = useMemo(
    () =>
      filterRows(
        (enrollments.data ?? []).filter((e) => year === "all" || e.academic_year_id === year),
        query,
        status,
        (e) => [studentName(e.student_id)],
      ),
    [enrollments.data, query, status, year, studentName],
  );
  const { pages, safePage, pageRows } = paginate(filtered, page, PAGE_SIZE);
  const searching = Boolean(query) || status !== "all" || year !== "all";
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "school"] });

  const transitionMutation = useMutation({
    mutationFn: (args: { enrollment: Enrollment; next: string; classSectionId?: string }) => {
      if (args.next === "enrolled") {
        const sectionError = enrolledSectionError(
          args.enrollment,
          args.classSectionId ?? "",
          sections.data ?? [],
          enrollments.data ?? [],
        );
        if (sectionError) throw new Error(sectionError);
        return setEnrollmentStatus(
          args.enrollment.id,
          args.next,
          args.classSectionId || args.enrollment.class_section_id || undefined,
        );
      }
      return setEnrollmentStatus(args.enrollment.id, args.next);
    },
    onSuccess: async () => {
      setConfirm(null);
      setNotice(t("school.saved"));
      await invalidate();
    },
    onError: (error) => {
      setConfirm(null);
      setActionError(t(errorKey(error)));
    },
  });

  const eligibleStudents = (students.data ?? []).filter((s) => s.status !== "archived");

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

      <div className="flex flex-wrap items-center gap-3">
        <SearchBox
          value={query}
          label={t("school.searchEnrollments")}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
        />
        <FilterSelect
          value={year}
          label={t("school.colYear")}
          options={[
            { value: "all", label: t("school.allYears") },
            ...(years.data ?? []).map((y) => ({ value: y.id, label: y.name })),
          ]}
          onChange={(v) => {
            setYear(v);
            setPage(1);
          }}
        />
        <FilterSelect
          value={status}
          label={t("school.colStatus")}
          options={[
            { value: "all", label: t("school.allStatuses") },
            ...ENROLLMENT_STATUSES.map((s) => ({
              value: s,
              label: t(`school.enrollmentStatus.${s}`),
            })),
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        {canManage ? (
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("school.newEnrollment")}
          </Button>
        ) : null}
      </div>

      {enrollments.isLoading || students.isLoading || perms.loading ? (
        <LoadingState />
      ) : enrollments.isError ? (
        <ErrorState title={t("school.listError")} onRetry={() => void enrollments.refetch()} />
      ) : filtered.length === 0 ? (
        searching ? (
          <EmptyState title={t("school.emptySearch")} hint={t("school.emptySearchHint")} />
        ) : (
          <EmptyState
            title={t("school.emptyEnrollments")}
            hint={
              (years.data ?? []).length === 0
                ? t("school.needYearFirst")
                : eligibleStudents.length === 0
                  ? t("school.needStudentFirst")
                  : t("school.emptyEnrollmentsHint")
            }
            action={
              canManage && (years.data ?? []).length > 0 && eligibleStudents.length > 0 ? (
                <Button onClick={() => setCreating(true)}>{t("school.newEnrollment")}</Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("school.resultsCount", { count: filtered.length })}
          </p>
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("school.colStudent")}</TableHead>
                  <TableHead>{t("school.colYear")}</TableHead>
                  <TableHead>{t("school.colSection")}</TableHead>
                  <TableHead>{t("school.colBranch")}</TableHead>
                  <TableHead>{t("school.colAppliedAt")}</TableHead>
                  <TableHead>{t("school.colStatus")}</TableHead>
                  <TableHead>{t("school.colActions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((enrollment) => (
                  <TableRow key={enrollment.id}>
                    <TableCell className="font-semibold">
                      {studentName(enrollment.student_id)}
                    </TableCell>
                    <TableCell>
                      {yearById.get(enrollment.academic_year_id)?.name ?? t("school.none")}
                    </TableCell>
                    <TableCell>{sectionLabel(enrollment.class_section_id)}</TableCell>
                    <TableCell>
                      {branchById.get(enrollment.branch_id)?.name ?? t("school.none")}
                    </TableCell>
                    <TableCell>{enrollment.applied_at.slice(0, 10)}</TableCell>
                    <TableCell>
                      <SchoolStatusBadge status={enrollment.status} group="enrollmentStatus" />
                    </TableCell>
                    <TableCell>
                      {hasPermIn(perms.rows, ORG_PERMS.enrollmentsManage, enrollment.branch_id) ? (
                        <div className="flex flex-wrap gap-1">
                          {enrollmentTransitions(enrollment.status).map((next) => (
                            <Button
                              key={next}
                              variant={next === "enrolled" ? "default" : "ghost"}
                              size="sm"
                              onClick={() => {
                                setEnrollSectionId(
                                  enrolledSectionOptions(
                                    enrollment,
                                    sections.data ?? [],
                                    enrollments.data ?? [],
                                  ).some((section) => section.id === enrollment.class_section_id)
                                    ? (enrollment.class_section_id ?? "")
                                    : "",
                                );
                                setEnrollSectionErrorKey(null);
                                setConfirm({ enrollment, next });
                              }}
                            >
                              {t(`school.enrollmentStatus.${next}`)}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
          <Pagination page={safePage} pages={pages} onPage={setPage} />
        </>
      )}

      <EnrollmentDialog
        open={creating}
        students={eligibleStudents.map((s) => ({
          id: s.id,
          name: personById.get(s.person_id)?.full_name ?? s.id,
          branchId: s.branch_id,
        }))}
        years={years.data ?? []}
        terms={terms.data ?? []}
        sections={(sections.data ?? []).filter((s) => s.status === "active")}
        enrollments={enrollments.data ?? []}
        sectionLabel={(id) => sectionLabel(id)}
        onClose={() => setCreating(false)}
        onCreate={async (input) => {
          const student = studentById.get(input.studentId);
          if (!student) throw new Error("STUDENT_NOT_FOUND");
          await createEnrollment(orgId, ctx.data?.user_id ?? "", student.branch_id, input);
          setNotice(t("school.created"));
          await invalidate();
        }}
      />

      {confirm?.next === "enrolled" ? (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) setConfirm(null);
          }}
        >
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {t("school.transitionTitle", { status: t("school.enrollmentStatus.enrolled") })}
              </DialogTitle>
              <DialogDescription>{t("school.enrolledNeedsSection")}</DialogDescription>
            </DialogHeader>
            {sections.isLoading ? (
              <LoadingState />
            ) : sections.isError ? (
              <ErrorState title={t("school.listError")} onRetry={() => void sections.refetch()} />
            ) : (
              <div className="space-y-4">
                {enrolledSectionOptions(
                  confirm.enrollment,
                  sections.data ?? [],
                  enrollments.data ?? [],
                ).length === 0 ? (
                  <Alert variant="destructive">
                    <AlertDescription>{t("school.enrolledNoSection")}</AlertDescription>
                  </Alert>
                ) : (
                  <SelectField
                    id="enrollment-enrolled-section"
                    label={t("school.sectionField")}
                    value={enrollSectionId}
                    hint={t("school.enrolledSectionHint")}
                    error={
                      enrollSectionErrorKey
                        ? t(`school.validation.${enrollSectionErrorKey}`)
                        : undefined
                    }
                    options={enrolledSectionOptions(
                      confirm.enrollment,
                      sections.data ?? [],
                      enrollments.data ?? [],
                    ).map((section) => ({
                      value: section.id,
                      label: `${sectionLabel(section.id)} · ${t("school.colSeats")}: ${sectionSeats(section, enrollments.data ?? [])}`,
                    }))}
                    onChange={(v) => {
                      setEnrollSectionId(v);
                      setEnrollSectionErrorKey(null);
                    }}
                  />
                )}
                <p className="text-sm text-muted-foreground">{t("school.transitionBody")}</p>
              </div>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={transitionMutation.isPending}
                onClick={() => setConfirm(null)}
              >
                {t("school.cancel")}
              </Button>
              <Button
                type="button"
                disabled={
                  transitionMutation.isPending ||
                  sections.isLoading ||
                  sections.isError ||
                  !enrollSectionId
                }
                onClick={() => {
                  const sectionError = enrolledSectionError(
                    confirm.enrollment,
                    enrollSectionId,
                    sections.data ?? [],
                    enrollments.data ?? [],
                  );
                  if (sectionError) {
                    setEnrollSectionErrorKey(sectionError);
                    return;
                  }
                  transitionMutation.mutate({
                    ...confirm,
                    classSectionId: enrollSectionId,
                  });
                }}
              >
                {transitionMutation.isPending ? t("school.saving") : t("school.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : (
        <ConfirmAction
          open={confirm !== null}
          onOpenChange={(open) => {
            if (!open) setConfirm(null);
          }}
          title={t("school.transitionTitle", {
            status: confirm ? t(`school.enrollmentStatus.${confirm.next}`) : "",
          })}
          body={t("school.transitionBody")}
          confirmLabel={t("school.confirm")}
          pending={transitionMutation.isPending}
          onConfirm={() => {
            if (confirm) transitionMutation.mutate(confirm);
          }}
        />
      )}
    </div>
  );
}

function EnrollmentDialog({
  open,
  students,
  years,
  terms,
  sections,
  enrollments,
  sectionLabel,
  onClose,
  onCreate,
}: {
  open: boolean;
  students: { id: string; name: string; branchId: string }[];
  years: { id: string; name: string; is_current: boolean }[];
  terms: { id: string; name: string; academic_year_id: string }[];
  sections: {
    id: string;
    academic_year_id: string;
    branch_id: string;
    capacity: number;
    name: string;
    code: string;
    grade_level_id: string;
    organization_id: string;
    homeroom_staff_id: string | null;
    status: string;
    created_at: string;
  }[];
  enrollments: Enrollment[];
  sectionLabel: (id: string) => string;
  onClose: () => void;
  onCreate: (input: EnrollmentInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<EnrollmentInput>(EMPTY);
  const [errors, setErrors] = useState<SchoolErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seeded, setSeeded] = useState(false);

  if (open && !seeded) {
    setSeeded(true);
    setInput({
      ...EMPTY,
      academicYearId: years.find((y) => y.is_current)?.id ?? years[0]?.id ?? "",
    });
    setErrors({});
    setFormError(null);
  }
  if (!open && seeded) setSeeded(false);

  const set = <K extends keyof EnrollmentInput>(key: K, value: EnrollmentInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const err = (key: string) => (errors[key] ? t(`school.validation.${errors[key]}`) : undefined);
  const student = students.find((s) => s.id === input.studentId);
  const yearTerms = terms.filter((term) => term.academic_year_id === input.academicYearId);
  const yearSections = sections.filter(
    (s) =>
      s.academic_year_id === input.academicYearId && (!student || s.branch_id === student.branchId),
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateEnrollment(input, sections);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      await onCreate(input);
      onClose();
    } catch (error) {
      setFormError(t(errorKey(error)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("school.newEnrollment")}</DialogTitle>
          <DialogDescription>{t("school.enrollmentsSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          {years.length === 0 ? (
            <Alert variant="destructive">
              <AlertDescription>{t("school.needYearFirst")}</AlertDescription>
            </Alert>
          ) : null}
          {students.length === 0 ? (
            <Alert variant="destructive">
              <AlertDescription>{t("school.needStudentFirst")}</AlertDescription>
            </Alert>
          ) : null}
          <SelectField
            id="enrollment-student"
            label={t("school.studentField")}
            value={input.studentId}
            error={err("studentId")}
            options={students.map((s) => ({ value: s.id, label: s.name }))}
            onChange={(v) => {
              set("studentId", v);
              set("classSectionId", "");
            }}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              id="enrollment-year"
              label={t("school.yearField")}
              value={input.academicYearId}
              error={err("academicYearId")}
              options={years.map((y) => ({ value: y.id, label: y.name }))}
              onChange={(v) => {
                set("academicYearId", v);
                set("academicTermId", "");
                set("classSectionId", "");
              }}
            />
            <SelectField
              id="enrollment-term"
              label={t("school.termField")}
              value={input.academicTermId}
              options={[
                { value: "", label: t("school.none") },
                ...yearTerms.map((term) => ({ value: term.id, label: term.name })),
              ]}
              onChange={(v) => set("academicTermId", v)}
            />
          </div>
          <SelectField
            id="enrollment-section"
            label={t("school.sectionField")}
            value={input.classSectionId}
            error={err("classSectionId")}
            options={[
              { value: "", label: t("school.none") },
              ...yearSections.map((s) => ({
                value: s.id,
                label: `${sectionLabel(s.id)} · ${t("school.colSeats")}: ${sectionSeats(s, enrollments)}`,
              })),
            ]}
            onChange={(v) => set("classSectionId", v)}
          />
          <SelectField
            id="enrollment-status"
            label={t("school.statusField")}
            value={input.status}
            error={err("status")}
            options={["applied", "accepted", "waitlisted"].map((s) => ({
              value: s,
              label: t(`school.enrollmentStatus.${s}`),
            }))}
            onChange={(v) => set("status", v)}
          />
          <TextField
            id="enrollment-notes"
            label={t("school.notes")}
            value={input.notes}
            onChange={(v) => set("notes", v)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("school.cancel")}
            </Button>
            <Button type="submit" disabled={pending || years.length === 0 || students.length === 0}>
              {pending ? t("school.saving") : t("school.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

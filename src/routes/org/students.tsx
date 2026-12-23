import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Hash, Pencil, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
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
import { schemesOptions } from "@/lib/phase5-api";
import {
  filterRows,
  paginate,
  RELATIONSHIPS,
  STUDENT_STATUSES,
  validateStudent,
  type SchoolErrors,
  type Student,
  type StudentInput,
} from "@/lib/school";
import {
  createStudent,
  guardiansOptions,
  issueIdentifier,
  personIdentifiersOptions,
  schoolPersonsOptions,
  studentGuardiansOptions,
  studentsOptions,
  updatePerson,
  updateStudentRecord,
} from "@/lib/school-api";
import { PAGE_SIZE, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/students")({
  head: () => ({ meta: [{ title: "الطلاب | مدرستي" }] }),
  component: StudentsPage,
});

const EMPTY: StudentInput = {
  fullName: "",
  fullNameEn: "",
  branchId: "",
  gender: "",
  dateOfBirth: "",
  nationalId: "",
  phone: "",
  previousSchool: "",
  guardianName: "",
  guardianPhone: "",
  guardianEmail: "",
  relationship: "father",
  schemeId: "",
};

function StudentsPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("school.studentsTitle")}
      subtitle={t("school.studentsSubtitle")}
      perm={ORG_PERMS.studentsView}
    >
      {(orgId) => <Students orgId={orgId} />}
    </RequireOrg>
  );
}

function Students({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const students = useQuery(studentsOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));
  const guardians = useQuery(guardiansOptions(orgId));
  const links = useQuery(studentGuardiansOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const schemes = useQuery(schemesOptions(orgId));
  const identifiers = useQuery(personIdentifiersOptions(orgId));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [branch, setBranch] = useState("all");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Student | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<Student | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canManage = hasPerm(perms.rows, ORG_PERMS.studentsManage);
  const canGenerate = hasPerm(perms.rows, ORG_PERMS.registrationGenerate);
  const personById = useMemo(
    () => new Map((persons.data ?? []).map((p) => [p.id, p])),
    [persons.data],
  );
  const branchById = useMemo(
    () => new Map((branches.data ?? []).map((b) => [b.id, b])),
    [branches.data],
  );
  const primaryGuardian = useMemo(() => {
    const guardianById = new Map((guardians.data ?? []).map((g) => [g.id, g]));
    const map = new Map<string, string>();
    for (const link of links.data ?? []) {
      if (!link.is_primary) continue;
      const guardian = guardianById.get(link.guardian_id);
      const person = guardian ? personById.get(guardian.person_id) : undefined;
      if (person) map.set(link.student_id, person.full_name);
    }
    return map;
  }, [guardians.data, links.data, personById]);

  const filtered = useMemo(
    () =>
      filterRows(
        students.data ?? [],
        query,
        status,
        (s) => [
          personById.get(s.person_id)?.full_name,
          personById.get(s.person_id)?.full_name_en,
          identifiers.data?.get(s.person_id),
        ],
        (s) => s.branch_id,
        branch,
      ),
    [students.data, query, status, branch, personById, identifiers.data],
  );
  const { pages, safePage, pageRows } = paginate(filtered, page, PAGE_SIZE);
  const searching = Boolean(query) || status !== "all" || branch !== "all";
  const activeBranches = (branches.data ?? []).filter((b) => b.status === "active");
  const studentSchemes = (schemes.data ?? []).filter(
    (s) => s.entity_type === "student" && s.is_active,
  );

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "school"] });

  const archiveMutation = useMutation({
    mutationFn: (student: Student) =>
      updateStudentRecord(student, {
        branchId: student.branch_id,
        status: "archived",
        previousSchool: student.previous_school ?? "",
        notes: student.notes ?? "",
      }),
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

  const issueMutation = useMutation({
    mutationFn: (student: Student) => {
      const scheme = studentSchemes[0];
      if (!scheme) throw new Error("SCHEME_NOT_FOUND");
      return issueIdentifier(scheme.id, student.branch_id, student.person_id);
    },
    onSuccess: async (number) => {
      setNotice(t("school.numberIssued", { number }));
      await invalidate();
    },
    onError: (error) => setActionError(t(errorKey(error))),
  });

  const loading = students.isLoading || persons.isLoading || perms.loading;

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

      <div className="flex flex-wrap items-center gap-3 rounded-[1.75rem] border bg-card p-3 shadow-[var(--shadow-card)]">
        <SearchBox
          value={query}
          label={t("school.searchStudents")}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
        />
        <FilterSelect
          value={branch}
          label={t("school.colBranch")}
          options={[
            { value: "all", label: t("school.allBranches") },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
          onChange={(v) => {
            setBranch(v);
            setPage(1);
          }}
        />
        <FilterSelect
          value={status}
          label={t("school.colStatus")}
          options={[
            { value: "all", label: t("school.allStatuses") },
            ...STUDENT_STATUSES.map((s) => ({ value: s, label: t(`school.studentStatus.${s}`) })),
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        {canManage ? (
          <Button className="ms-auto min-h-11 rounded-xl px-5" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("school.newStudent")}
          </Button>
        ) : null}
      </div>

      {loading ? (
        <LoadingState />
      ) : students.isError ? (
        <ErrorState title={t("school.listError")} onRetry={() => void students.refetch()} />
      ) : filtered.length === 0 ? (
        searching ? (
          <EmptyState title={t("school.emptySearch")} hint={t("school.emptySearchHint")} />
        ) : (
          <EmptyState
            title={t("school.emptyStudents")}
            hint={
              activeBranches.length === 0
                ? t("school.needBranchFirst")
                : t("school.emptyStudentsHint")
            }
            action={
              canManage && activeBranches.length > 0 ? (
                <Button onClick={() => setCreating(true)}>{t("school.newStudent")}</Button>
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
            <Table scrollable>
              <TableHeader sticky>
                <TableRow>
                  <TableHead>{t("school.colStudent")}</TableHead>
                  <TableHead>{t("school.colRegistration")}</TableHead>
                  <TableHead>{t("school.colBranch")}</TableHead>
                  <TableHead>{t("school.colGuardian")}</TableHead>
                  <TableHead>{t("school.colStatus")}</TableHead>
                  <TableHead>{t("school.colActions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((student) => {
                  const person = personById.get(student.person_id);
                  const number = identifiers.data?.get(student.person_id);
                  const manageable = hasPermIn(
                    perms.rows,
                    ORG_PERMS.studentsManage,
                    student.branch_id,
                  );
                  return (
                    <TableRow key={student.id}>
                      <TableCell className="font-semibold">
                        {person?.full_name ?? t("school.none")}
                      </TableCell>
                      <TableCell>
                        {number ? (
                          <span dir="ltr" className="font-mono text-xs">
                            {number}
                          </span>
                        ) : (
                          t("school.none")
                        )}
                      </TableCell>
                      <TableCell>
                        {branchById.get(student.branch_id)?.name ?? t("school.none")}
                      </TableCell>
                      <TableCell>{primaryGuardian.get(student.id) ?? t("school.none")}</TableCell>
                      <TableCell>
                        <SchoolStatusBadge status={student.status} group="studentStatus" />
                      </TableCell>
                      <TableCell>
                        {manageable ? (
                          <div className="flex flex-wrap gap-1">
                            <Button variant="ghost" size="sm" onClick={() => setEditing(student)}>
                              <Pencil className="size-4" aria-hidden />
                              {t("school.edit")}
                            </Button>
                            {canGenerate && studentSchemes.length > 0 && !number ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={issueMutation.isPending}
                                onClick={() => issueMutation.mutate(student)}
                              >
                                <Hash className="size-4" aria-hidden />
                                {t("school.issueNumber")}
                              </Button>
                            ) : null}
                            {student.status !== "archived" ? (
                              <Button variant="ghost" size="sm" onClick={() => setConfirm(student)}>
                                <Archive className="size-4" aria-hidden />
                                {t("school.archive")}
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableCard>
          <Pagination page={safePage} pages={pages} onPage={setPage} />
        </>
      )}

      <StudentDialog
        open={creating || editing !== null}
        student={editing}
        person={editing ? (personById.get(editing.person_id) ?? null) : null}
        branches={activeBranches}
        schemes={canGenerate ? studentSchemes : []}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onCreate={async (input) => {
          await createStudent(orgId, input);
          setNotice(t("school.created"));
          await invalidate();
        }}
        onUpdate={async (input) => {
          if (!editing) return;
          await updatePerson(editing.person_id, {
            fullName: input.fullName,
            fullNameEn: input.fullNameEn,
            phone: input.phone,
            gender: input.gender,
            dateOfBirth: input.dateOfBirth,
            nationalId: input.nationalId,
          });
          await updateStudentRecord(editing, {
            branchId: input.branchId,
            status: editing.status,
            previousSchool: input.previousSchool,
            notes: editing.notes ?? "",
          });
          setNotice(t("school.saved"));
          await invalidate();
        }}
      />

      <ConfirmAction
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={t("school.archiveTitle", {
          name: confirm ? (personById.get(confirm.person_id)?.full_name ?? "") : "",
        })}
        body={t("school.archiveBody")}
        confirmLabel={t("school.archive")}
        pending={archiveMutation.isPending}
        onConfirm={() => {
          if (confirm) archiveMutation.mutate(confirm);
        }}
      />
    </div>
  );
}

function StudentDialog({
  open,
  student,
  person,
  branches,
  schemes,
  onClose,
  onCreate,
  onUpdate,
}: {
  open: boolean;
  student: Student | null;
  person: {
    full_name: string;
    full_name_en: string | null;
    phone: string | null;
    gender: string | null;
    date_of_birth: string | null;
    national_id: string | null;
  } | null;
  branches: { id: string; name: string }[];
  schemes: { id: string; name: string }[];
  onClose: () => void;
  onCreate: (input: StudentInput) => Promise<void>;
  onUpdate: (input: StudentInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<StudentInput>(EMPTY);
  const [errors, setErrors] = useState<SchoolErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (student?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(
        student
          ? {
              ...EMPTY,
              fullName: person?.full_name ?? "",
              fullNameEn: person?.full_name_en ?? "",
              branchId: student.branch_id,
              gender: person?.gender ?? "",
              dateOfBirth: person?.date_of_birth ?? "",
              nationalId: person?.national_id ?? "",
              phone: person?.phone ?? "",
              previousSchool: student.previous_school ?? "",
            }
          : { ...EMPTY, branchId: branches[0]?.id ?? "", schemeId: schemes[0]?.id ?? "" },
      );
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof StudentInput>(key: K, value: StudentInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const err = (key: string) => (errors[key] ? t(`school.validation.${errors[key]}`) : undefined);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateStudent(input, new Date().toISOString().slice(0, 10));
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      if (student) await onUpdate(input);
      else await onCreate(input);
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
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-[1.75rem] p-5 sm:max-w-xl sm:p-6">
        <DialogHeader>
          <DialogTitle>{student ? t("school.editStudent") : t("school.newStudent")}</DialogTitle>
          <DialogDescription>{t("school.studentsSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          {branches.length === 0 ? (
            <Alert variant="destructive">
              <AlertDescription>{t("school.needBranchFirst")}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="student-name"
              label={t("school.fullName")}
              value={input.fullName}
              error={err("fullName")}
              onChange={(v) => set("fullName", v)}
            />
            <TextField
              id="student-name-en"
              label={t("school.nameEn")}
              value={input.fullNameEn}
              onChange={(v) => set("fullNameEn", v)}
            />
            <SelectField
              id="student-branch"
              label={t("school.branchField")}
              value={input.branchId}
              error={err("branchId")}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
              onChange={(v) => set("branchId", v)}
            />
            <SelectField
              id="student-gender"
              label={t("school.genderField")}
              value={input.gender}
              options={[
                { value: "", label: t("school.none") },
                { value: "male", label: t("school.gender.male") },
                { value: "female", label: t("school.gender.female") },
              ]}
              onChange={(v) => set("gender", v)}
            />
            <TextField
              id="student-dob"
              type="date"
              label={t("school.dateOfBirth")}
              value={input.dateOfBirth}
              error={err("dateOfBirth")}
              onChange={(v) => set("dateOfBirth", v)}
            />
            <TextField
              id="student-national"
              label={t("school.nationalId")}
              value={input.nationalId}
              dir="ltr"
              onChange={(v) => set("nationalId", v)}
            />
            <TextField
              id="student-phone"
              label={t("school.phone")}
              value={input.phone}
              dir="ltr"
              onChange={(v) => set("phone", v)}
            />
            <TextField
              id="student-previous"
              label={t("school.previousSchool")}
              value={input.previousSchool}
              onChange={(v) => set("previousSchool", v)}
            />
          </div>

          {!student ? (
            <>
              <p className="pt-2 text-sm font-semibold">{t("school.guardianSection")}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  id="guardian-name"
                  label={t("school.guardianName")}
                  value={input.guardianName}
                  error={err("guardianName")}
                  onChange={(v) => set("guardianName", v)}
                />
                <SelectField
                  id="guardian-relationship"
                  label={t("school.relationshipField")}
                  value={input.relationship}
                  options={RELATIONSHIPS.map((r) => ({
                    value: r,
                    label: t(`school.relationship.${r}`),
                  }))}
                  onChange={(v) => set("relationship", v)}
                />
                <TextField
                  id="guardian-phone"
                  label={t("school.guardianPhone")}
                  value={input.guardianPhone}
                  dir="ltr"
                  onChange={(v) => set("guardianPhone", v)}
                />
                <TextField
                  id="guardian-email"
                  type="email"
                  label={t("school.guardianEmail")}
                  value={input.guardianEmail}
                  dir="ltr"
                  error={err("guardianEmail")}
                  onChange={(v) => set("guardianEmail", v)}
                />
              </div>
              {schemes.length > 0 ? (
                <SelectField
                  id="student-scheme"
                  label={t("school.schemeField")}
                  value={input.schemeId}
                  hint={t("school.schemeHint")}
                  options={[
                    { value: "", label: t("school.noScheme") },
                    ...schemes.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                  onChange={(v) => set("schemeId", v)}
                />
              ) : null}
            </>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("school.cancel")}
            </Button>
            <Button type="submit" disabled={pending || branches.length === 0}>
              {pending ? t("school.saving") : student ? t("school.save") : t("school.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

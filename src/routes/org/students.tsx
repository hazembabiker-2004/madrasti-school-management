import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Hash, Pencil, Plus, Users } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorKey } from "@/lib/errors";
import { focusFirstError } from "@/lib/form-focus";
import { hasPerm, hasPermIn, ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import { schemesOptions } from "@/lib/phase5-api";
import {
  filterRows,
  guardianLinkCandidates,
  paginate,
  RELATIONSHIPS,
  STUDENT_STATUSES,
  validateGuardianLink,
  validateStudent,
  type Guardian,
  type GuardianLinkInput,
  type SchoolErrors,
  type SchoolPerson,
  type Student,
  type StudentGuardian,
  type StudentInput,
} from "@/lib/school";
import {
  createStudent,
  guardiansOptions,
  issueIdentifier,
  linkGuardian,
  personIdentifiersOptions,
  schoolPersonsOptions,
  studentGuardiansOptions,
  studentsOptions,
  unlinkGuardian,
  updateGuardianLink,
  updatePerson,
  updateStudentRecord,
} from "@/lib/school-api";
import { PAGE_SIZE, useCtx, useOrgPerms } from "@/lib/session";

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
  const ctx = useCtx();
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
  const [guardianStudent, setGuardianStudent] = useState<Student | null>(null);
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

  const loading =
    students.isLoading ||
    persons.isLoading ||
    guardians.isLoading ||
    links.isLoading ||
    perms.loading;
  const listError = students.isError || persons.isError || guardians.isError || links.isError;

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
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("school.newStudent")}
          </Button>
        ) : null}
      </div>

      {loading ? (
        <LoadingState />
      ) : listError ? (
        <ErrorState
          title={t("school.listError")}
          onRetry={() => {
            void students.refetch();
            void persons.refetch();
            void guardians.refetch();
            void links.refetch();
          }}
        />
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
            <Table>
              <TableHeader>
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
                        <div className="flex flex-wrap gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setGuardianStudent(student)}
                          >
                            <Users className="size-4" aria-hidden />
                            {t("school.guardians")}
                          </Button>
                          {manageable ? (
                            <>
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
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setConfirm(student)}
                                >
                                  <Archive className="size-4" aria-hidden />
                                  {t("school.archive")}
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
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

      <GuardianLinksDialog
        student={guardianStudent}
        studentName={
          guardianStudent
            ? (personById.get(guardianStudent.person_id)?.full_name ?? t("school.none"))
            : ""
        }
        guardians={guardians.data ?? []}
        links={links.data ?? []}
        personById={personById}
        canManage={
          guardianStudent
            ? hasPermIn(perms.rows, ORG_PERMS.studentsManage, guardianStudent.branch_id)
            : false
        }
        loading={guardians.isLoading || links.isLoading || persons.isLoading}
        error={guardians.isError || links.isError || persons.isError}
        onRetry={() => {
          void guardians.refetch();
          void links.refetch();
          void persons.refetch();
        }}
        onClose={() => setGuardianStudent(null)}
        onLink={async (input) => {
          if (!guardianStudent) return;
          await linkGuardian(
            orgId,
            ctx.data?.user_id ?? "",
            guardianStudent.id,
            input,
            links.data ?? [],
          );
          setNotice(t("school.guardianLinked"));
          await invalidate();
        }}
        onUpdate={async (link, input) => {
          await updateGuardianLink(link, input, links.data ?? []);
          setNotice(t("school.saved"));
          await invalidate();
        }}
        onUnlink={async (link) => {
          await unlinkGuardian(link.id);
          setNotice(t("school.guardianUnlinked"));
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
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
              error={err("fullNameEn")}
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
            {!student ? (
              <>
                <SelectField
                  id="student-gender"
                  label={t("school.genderField")}
                  value={input.gender}
                  error={err("gender")}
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
                  autoComplete="off"
                  error={err("dateOfBirth")}
                  onChange={(v) => set("dateOfBirth", v)}
                />
                <TextField
                  id="student-national"
                  label={t("school.nationalId")}
                  value={input.nationalId}
                  dir="ltr"
                  autoComplete="off"
                  hint={t("school.privacyHint")}
                  error={err("nationalId")}
                  onChange={(v) => set("nationalId", v)}
                />
              </>
            ) : null}
            <TextField
              id="student-phone"
              label={t("school.phone")}
              value={input.phone}
              dir="ltr"
              autoComplete="off"
              error={err("phone")}
              onChange={(v) => set("phone", v)}
            />
            <TextField
              id="student-previous"
              label={t("school.previousSchool")}
              value={input.previousSchool}
              error={err("previousSchool")}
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
                  error={err("relationship")}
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
                  autoComplete="off"
                  error={err("guardianPhone")}
                  onChange={(v) => set("guardianPhone", v)}
                />
                <TextField
                  id="guardian-email"
                  type="email"
                  label={t("school.guardianEmail")}
                  value={input.guardianEmail}
                  dir="ltr"
                  autoComplete="off"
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

const EMPTY_LINK: GuardianLinkInput = {
  guardianId: "",
  relationship: "father",
  isPrimary: false,
  canPickup: true,
  livesWith: false,
};

function LinkFlags({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: GuardianLinkInput;
  onChange: (value: GuardianLinkInput) => void;
}) {
  const { t } = useTranslation();
  const flags = [
    { key: "isPrimary", label: t("school.guardianPrimary") },
    { key: "canPickup", label: t("school.guardianCanPickup") },
    { key: "livesWith", label: t("school.guardianLivesWith") },
  ] as const;
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2">
      {flags.map((flag) => (
        <div key={flag.key} className="flex items-center gap-2">
          <Checkbox
            id={`${idPrefix}-${flag.key}`}
            checked={value[flag.key]}
            onCheckedChange={(v) => onChange({ ...value, [flag.key]: v === true })}
          />
          <Label htmlFor={`${idPrefix}-${flag.key}`}>{flag.label}</Label>
        </div>
      ))}
    </div>
  );
}

function GuardianLinksDialog({
  student,
  studentName,
  guardians,
  links,
  personById,
  canManage,
  loading,
  error,
  onRetry,
  onClose,
  onLink,
  onUpdate,
  onUnlink,
}: {
  student: Student | null;
  studentName: string;
  guardians: Guardian[];
  links: StudentGuardian[];
  personById: Map<string, SchoolPerson>;
  canManage: boolean;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onClose: () => void;
  onLink: (input: GuardianLinkInput) => Promise<void>;
  onUpdate: (link: StudentGuardian, input: GuardianLinkInput) => Promise<void>;
  onUnlink: (link: StudentGuardian) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [linkInput, setLinkInput] = useState<GuardianLinkInput>(EMPTY_LINK);
  const [linkErrors, setLinkErrors] = useState<SchoolErrors>({});
  const [editing, setEditing] = useState<StudentGuardian | null>(null);
  const [editInput, setEditInput] = useState<GuardianLinkInput>(EMPTY_LINK);
  const [editErrors, setEditErrors] = useState<SchoolErrors>({});
  const [confirmUnlink, setConfirmUnlink] = useState<StudentGuardian | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = student?.id ?? null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    setLinkInput(EMPTY_LINK);
    setLinkErrors({});
    setEditing(null);
    setEditErrors({});
    setConfirmUnlink(null);
    setFormError(null);
  }

  const guardianById = useMemo(() => new Map(guardians.map((g) => [g.id, g])), [guardians]);
  const guardianName = (guardianId: string) => {
    const guardian = guardianById.get(guardianId);
    return guardian
      ? (personById.get(guardian.person_id)?.full_name ?? t("school.none"))
      : t("school.none");
  };
  const guardianPhone = (guardianId: string) => {
    const guardian = guardianById.get(guardianId);
    return guardian ? (personById.get(guardian.person_id)?.phone ?? null) : null;
  };
  const studentLinks = student ? links.filter((l) => l.student_id === student.id) : [];
  const candidates = student ? guardianLinkCandidates(guardians, links, student.id) : [];
  const err = (errors: SchoolErrors, key: string) =>
    errors[key] ? t(`school.validation.${errors[key]}`) : undefined;

  async function run(action: () => Promise<void>, after: () => void) {
    setPending(true);
    setFormError(null);
    try {
      await action();
      after();
    } catch (e) {
      setFormError(t(errorKey(e)));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={student !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("school.guardianLinksTitle", { name: studentName })}</DialogTitle>
          <DialogDescription>{t("school.guardianLinksSubtitle")}</DialogDescription>
        </DialogHeader>
        {formError ? (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}
        {loading ? (
          <LoadingState />
        ) : error ? (
          <ErrorState title={t("school.listError")} onRetry={onRetry} />
        ) : (
          <div className="space-y-5">
            {studentLinks.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("school.guardianLinksEmpty")}</p>
            ) : (
              <ul className="space-y-3">
                {studentLinks.map((link) => (
                  <li key={link.id} className="notebook-surface space-y-2 p-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-semibold">{guardianName(link.guardian_id)}</span>
                      <span className="text-sm text-muted-foreground">
                        {t(`school.relationship.${link.relationship}`)}
                      </span>
                      {guardianPhone(link.guardian_id) ? (
                        <span dir="ltr" className="text-sm text-muted-foreground">
                          {guardianPhone(link.guardian_id)}
                        </span>
                      ) : null}
                      {link.is_primary ? (
                        <span className="text-sm font-medium">{t("school.guardianPrimary")}</span>
                      ) : null}
                      {link.can_pickup ? (
                        <span className="text-sm text-muted-foreground">
                          {t("school.guardianCanPickup")}
                        </span>
                      ) : null}
                      {link.lives_with ? (
                        <span className="text-sm text-muted-foreground">
                          {t("school.guardianLivesWith")}
                        </span>
                      ) : null}
                    </div>
                    {canManage ? (
                      <div className="flex flex-wrap gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => {
                            setEditing(link);
                            setEditInput({
                              guardianId: link.guardian_id,
                              relationship: link.relationship,
                              isPrimary: link.is_primary,
                              canPickup: link.can_pickup,
                              livesWith: link.lives_with,
                            });
                            setEditErrors({});
                            setConfirmUnlink(null);
                          }}
                        >
                          <Pencil className="size-4" aria-hidden />
                          {t("school.edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => {
                            setConfirmUnlink(link);
                            setEditing(null);
                          }}
                        >
                          {t("school.guardianUnlink")}
                        </Button>
                      </div>
                    ) : null}
                    {canManage && editing?.id === link.id ? (
                      <form
                        className="space-y-3"
                        noValidate
                        onSubmit={(event) => {
                          event.preventDefault();
                          const fieldErrors = validateGuardianLink(editInput);
                          setEditErrors(fieldErrors);
                          if (Object.keys(fieldErrors).length > 0) {
                            focusFirstError(fieldErrors, {
                              relationship: `guardian-edit-relationship-${link.id}`,
                            });
                            return;
                          }
                          void run(
                            () => onUpdate(link, editInput),
                            () => setEditing(null),
                          );
                        }}
                      >
                        <SelectField
                          id={`guardian-edit-relationship-${link.id}`}
                          label={t("school.relationshipField")}
                          value={editInput.relationship}
                          error={err(editErrors, "relationship")}
                          options={RELATIONSHIPS.map((r) => ({
                            value: r,
                            label: t(`school.relationship.${r}`),
                          }))}
                          onChange={(v) => setEditInput({ ...editInput, relationship: v })}
                        />
                        <LinkFlags
                          idPrefix={`guardian-edit-${link.id}`}
                          value={editInput}
                          onChange={setEditInput}
                        />
                        <div className="flex gap-2">
                          <Button type="submit" size="sm" disabled={pending}>
                            {pending ? t("school.saving") : t("school.save")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={pending}
                            onClick={() => setEditing(null)}
                          >
                            {t("school.cancel")}
                          </Button>
                        </div>
                      </form>
                    ) : null}
                    {canManage && confirmUnlink?.id === link.id ? (
                      <div className="space-y-2">
                        <p className="text-sm font-semibold">
                          {t("school.guardianUnlinkTitle", {
                            name: guardianName(link.guardian_id),
                          })}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {t("school.guardianUnlinkBody")}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={pending}
                            onClick={() =>
                              void run(
                                () => onUnlink(link),
                                () => setConfirmUnlink(null),
                              )
                            }
                          >
                            {pending ? t("school.saving") : t("school.guardianUnlink")}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pending}
                            onClick={() => setConfirmUnlink(null)}
                          >
                            {t("school.cancel")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            {canManage ? (
              <form
                className="space-y-3"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  const fieldErrors = validateGuardianLink(linkInput);
                  setLinkErrors(fieldErrors);
                  if (Object.keys(fieldErrors).length > 0) {
                    focusFirstError(fieldErrors, {
                      guardianId: "guardian-link-guardian",
                      relationship: "guardian-link-relationship",
                    });
                    return;
                  }
                  void run(
                    () => onLink(linkInput),
                    () => setLinkInput(EMPTY_LINK),
                  );
                }}
              >
                <p className="text-sm font-semibold">{t("school.guardianLinkExisting")}</p>
                <p className="text-sm text-muted-foreground">
                  {t("school.guardianLinkExistingHint")}
                </p>
                {candidates.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("school.guardianNoCandidates")}
                  </p>
                ) : (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <SelectField
                        id="guardian-link-guardian"
                        label={t("school.guardianField")}
                        value={linkInput.guardianId}
                        error={err(linkErrors, "guardianId")}
                        options={candidates.map((g) => ({
                          value: g.id,
                          // Same-name guardians are told apart by phone,
                          // then occupation, then a short id tail.
                          label: [
                            guardianName(g.id),
                            guardianPhone(g.id) ?? g.occupation ?? g.id.slice(0, 8),
                          ].join(" · "),
                        }))}
                        onChange={(v) => setLinkInput({ ...linkInput, guardianId: v })}
                      />
                      <SelectField
                        id="guardian-link-relationship"
                        label={t("school.relationshipField")}
                        value={linkInput.relationship}
                        error={err(linkErrors, "relationship")}
                        options={RELATIONSHIPS.map((r) => ({
                          value: r,
                          label: t(`school.relationship.${r}`),
                        }))}
                        onChange={(v) => setLinkInput({ ...linkInput, relationship: v })}
                      />
                    </div>
                    <LinkFlags idPrefix="guardian-link" value={linkInput} onChange={setLinkInput} />
                    <Button type="submit" disabled={pending}>
                      {pending ? t("school.saving") : t("school.guardianLink")}
                    </Button>
                  </>
                )}
              </form>
            ) : null}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t("school.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Hash, Pencil, Plus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { runWithUndo } from "@/components/app/undo-store";
import { RequireOrg } from "@/components/org/RequireOrg";
import {
  FilterSelect,
  Pagination,
  SchoolStatusBadge,
  SearchBox,
  TableCard,
} from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import { filterRows, paginate, STUDENT_STATUSES, type Student } from "@/lib/school";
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
import { FamilyAdmin } from "@/components/family/FamilyAdmin";
import { GuardianLinksDialog } from "@/components/org/students/guardian-links";
import { StudentDialog } from "@/components/org/students/student-dialog";

export const Route = createFileRoute("/org/students")({
  head: () => ({ meta: [{ title: "الطلاب | مدرستي" }] }),
  component: StudentsPage,
});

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

  // Reversible archive: immediate, with shell undo back to the exact
  // previous status instead of a confirmation dialog.
  const archiveStudent = (student: Student) => {
    const setStatus = (status: string) =>
      updateStudentRecord(student, {
        branchId: student.branch_id,
        status,
        previousSchool: student.previous_school ?? "",
        notes: student.notes ?? "",
      });
    void runWithUndo({
      label: t("ux.undo.archived", {
        name: personById.get(student.person_id)?.full_name ?? "",
      }),
      actionLabel: t("ux.undo.action"),
      run: async () => {
        await setStatus("archived");
      },
      reverse: async () => {
        await setStatus(student.status);
      },
      onDone: async () => {
        setActionError(null);
        await invalidate();
      },
    }).catch((error: unknown) => setActionError(t(errorKey(error))));
  };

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

      {canManage ? (
        <FamilyAdmin
          orgId={orgId}
          students={students.data ?? []}
          guardians={guardians.data ?? []}
          personById={personById}
        />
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
                                  onClick={() => archiveStudent(student)}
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
    </div>
  );
}

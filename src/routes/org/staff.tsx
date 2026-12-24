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
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { branchesOptions, departmentsOptions } from "@/lib/org-api";
import { schemesOptions } from "@/lib/phase5-api";
import {
  filterRows,
  paginate,
  STAFF_STATUSES,
  STAFF_TYPES,
  validateStaff,
  type SchoolErrors,
  type StaffInput,
  type StaffMember,
} from "@/lib/school";
import {
  createStaff,
  issueIdentifier,
  personIdentifiersOptions,
  schoolPersonsOptions,
  staffOptions,
  updatePerson,
  updateStaffRecord,
} from "@/lib/school-api";
import { PAGE_SIZE, useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/staff")({
  head: () => ({ meta: [{ title: "المعلمون والموظفون | مدرستي" }] }),
  component: StaffPage,
});

const EMPTY: StaffInput = {
  fullName: "",
  fullNameEn: "",
  branchId: "",
  departmentId: "",
  staffType: "teacher",
  gender: "",
  phone: "",
  email: "",
  hireDate: "",
  qualification: "",
  specialization: "",
  schemeId: "",
};

function StaffPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("school.staffTitle")}
      subtitle={t("school.staffSubtitle")}
      perm={ORG_PERMS.staffView}
    >
      {(orgId) => <Staff orgId={orgId} />}
    </RequireOrg>
  );
}

function Staff({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const staff = useQuery(staffOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const departments = useQuery(departmentsOptions(orgId));
  const schemes = useQuery(schemesOptions(orgId));
  const identifiers = useQuery(personIdentifiersOptions(orgId));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [branch, setBranch] = useState("all");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<StaffMember | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canManage = hasPerm(perms.rows, ORG_PERMS.staffManage);
  const canGenerate = hasPerm(perms.rows, ORG_PERMS.registrationGenerate);
  const personById = useMemo(
    () => new Map((persons.data ?? []).map((p) => [p.id, p])),
    [persons.data],
  );
  const branchById = useMemo(
    () => new Map((branches.data ?? []).map((b) => [b.id, b])),
    [branches.data],
  );
  const departmentById = useMemo(
    () => new Map((departments.data ?? []).map((d) => [d.id, d])),
    [departments.data],
  );
  const staffSchemes = (schemes.data ?? []).filter((s) => s.entity_type === "staff" && s.is_active);

  const filtered = useMemo(
    () =>
      filterRows(
        staff.data ?? [],
        query,
        status,
        (m) => [
          personById.get(m.person_id)?.full_name,
          personById.get(m.person_id)?.full_name_en,
          m.specialization,
          identifiers.data?.get(m.person_id),
        ],
        (m) => m.branch_id,
        branch,
      ),
    [staff.data, query, status, branch, personById, identifiers.data],
  );
  const { pages, safePage, pageRows } = paginate(filtered, page, PAGE_SIZE);
  const searching = Boolean(query) || status !== "all" || branch !== "all";
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "school"] });

  const archiveMutation = useMutation({
    mutationFn: (member: StaffMember) =>
      updateStaffRecord(member, {
        branchId: member.branch_id ?? "",
        departmentId: member.department_id ?? "",
        staffType: member.staff_type,
        status: "archived",
        hireDate: member.hire_date ?? "",
        qualification: member.qualification ?? "",
        specialization: member.specialization ?? "",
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
    mutationFn: (member: StaffMember) => {
      const scheme = staffSchemes[0];
      if (!scheme) throw new Error("SCHEME_NOT_FOUND");
      return issueIdentifier(scheme.id, member.branch_id, member.person_id);
    },
    onSuccess: async (number) => {
      setNotice(t("school.numberIssued", { number }));
      await invalidate();
    },
    onError: (error) => setActionError(t(errorKey(error))),
  });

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
          label={t("school.searchStaff")}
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
            ...STAFF_STATUSES.map((s) => ({ value: s, label: t(`school.staffStatus.${s}`) })),
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        {canManage ? (
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("school.newStaff")}
          </Button>
        ) : null}
      </div>

      {staff.isLoading || persons.isLoading || perms.loading ? (
        <LoadingState />
      ) : staff.isError ? (
        <ErrorState title={t("school.listError")} onRetry={() => void staff.refetch()} />
      ) : filtered.length === 0 ? (
        searching ? (
          <EmptyState title={t("school.emptySearch")} hint={t("school.emptySearchHint")} />
        ) : (
          <EmptyState
            title={t("school.emptyStaff")}
            hint={t("school.emptyStaffHint")}
            action={
              canManage ? (
                <Button onClick={() => setCreating(true)}>{t("school.newStaff")}</Button>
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
                  <TableHead>{t("school.colName")}</TableHead>
                  <TableHead>{t("school.colRegistration")}</TableHead>
                  <TableHead>{t("school.colType")}</TableHead>
                  <TableHead>{t("school.colBranch")}</TableHead>
                  <TableHead>{t("school.colDepartment")}</TableHead>
                  <TableHead>{t("school.colSpecialization")}</TableHead>
                  <TableHead>{t("school.colStatus")}</TableHead>
                  <TableHead>{t("school.colActions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((member) => {
                  const person = personById.get(member.person_id);
                  const number = identifiers.data?.get(member.person_id);
                  return (
                    <TableRow key={member.id}>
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
                      <TableCell>{t(`school.staffType.${member.staff_type}`)}</TableCell>
                      <TableCell>
                        {member.branch_id
                          ? (branchById.get(member.branch_id)?.name ?? t("school.none"))
                          : t("school.none")}
                      </TableCell>
                      <TableCell>
                        {member.department_id
                          ? (departmentById.get(member.department_id)?.name ?? t("school.none"))
                          : t("school.none")}
                      </TableCell>
                      <TableCell>{member.specialization ?? t("school.none")}</TableCell>
                      <TableCell>
                        <SchoolStatusBadge status={member.status} group="staffStatus" />
                      </TableCell>
                      <TableCell>
                        {canManage ? (
                          <div className="flex flex-wrap gap-1">
                            <Button variant="ghost" size="sm" onClick={() => setEditing(member)}>
                              <Pencil className="size-4" aria-hidden />
                              {t("school.edit")}
                            </Button>
                            {canGenerate && staffSchemes.length > 0 && !number ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={issueMutation.isPending}
                                onClick={() => issueMutation.mutate(member)}
                              >
                                <Hash className="size-4" aria-hidden />
                                {t("school.issueNumber")}
                              </Button>
                            ) : null}
                            {member.status !== "archived" ? (
                              <Button variant="ghost" size="sm" onClick={() => setConfirm(member)}>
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

      <StaffDialog
        open={creating || editing !== null}
        member={editing}
        person={editing ? (personById.get(editing.person_id) ?? null) : null}
        branches={(branches.data ?? []).filter((b) => b.status === "active")}
        departments={(departments.data ?? []).filter((d) => d.status === "active")}
        schemes={canGenerate ? staffSchemes : []}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onCreate={async (input) => {
          await createStaff(orgId, input);
          setNotice(t("school.created"));
          await invalidate();
        }}
        onUpdate={async (input, status) => {
          if (!editing) return;
          await updatePerson(editing.person_id, {
            fullName: input.fullName,
            fullNameEn: input.fullNameEn,
            phone: input.phone,
          });
          await updateStaffRecord(editing, {
            branchId: input.branchId,
            departmentId: input.departmentId,
            staffType: input.staffType,
            status,
            hireDate: input.hireDate,
            qualification: input.qualification,
            specialization: input.specialization,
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

function StaffDialog({
  open,
  member,
  person,
  branches,
  departments,
  schemes,
  onClose,
  onCreate,
  onUpdate,
}: {
  open: boolean;
  member: StaffMember | null;
  person: {
    full_name: string;
    full_name_en: string | null;
    phone: string | null;
  } | null;
  branches: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  schemes: { id: string; name: string }[];
  onClose: () => void;
  onCreate: (input: StaffInput) => Promise<void>;
  onUpdate: (input: StaffInput, status: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<StaffInput>(EMPTY);
  const [status, setStatus] = useState("active");
  const [errors, setErrors] = useState<SchoolErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const seedKey = open ? (member?.id ?? "new") : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (open) {
      setInput(
        member
          ? {
              ...EMPTY,
              fullName: person?.full_name ?? "",
              fullNameEn: person?.full_name_en ?? "",
              branchId: member.branch_id ?? "",
              departmentId: member.department_id ?? "",
              staffType: member.staff_type,
              phone: person?.phone ?? "",
              hireDate: member.hire_date ?? "",
              qualification: member.qualification ?? "",
              specialization: member.specialization ?? "",
            }
          : { ...EMPTY, branchId: branches[0]?.id ?? "", schemeId: schemes[0]?.id ?? "" },
      );
      setStatus(member?.status ?? "active");
      setErrors({});
      setFormError(null);
    }
  }

  const set = <K extends keyof StaffInput>(key: K, value: StaffInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));
  const err = (key: string) => (errors[key] ? t(`school.validation.${errors[key]}`) : undefined);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateStaff(input);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      if (member) await onUpdate(input, status);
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
          <DialogTitle>{member ? t("school.editStaff") : t("school.newStaff")}</DialogTitle>
          <DialogDescription>{t("school.staffSubtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="staff-name"
              label={t("school.fullName")}
              value={input.fullName}
              error={err("fullName")}
              onChange={(v) => set("fullName", v)}
            />
            <TextField
              id="staff-name-en"
              label={t("school.nameEn")}
              value={input.fullNameEn}
              error={err("fullNameEn")}
              onChange={(v) => set("fullNameEn", v)}
            />
            <SelectField
              id="staff-type"
              label={t("school.staffTypeField")}
              value={input.staffType}
              error={err("staffType")}
              options={STAFF_TYPES.map((s) => ({ value: s, label: t(`school.staffType.${s}`) }))}
              onChange={(v) => set("staffType", v)}
            />
            <SelectField
              id="staff-branch"
              label={t("school.branchField")}
              value={input.branchId}
              options={[
                { value: "", label: t("school.none") },
                ...branches.map((b) => ({ value: b.id, label: b.name })),
              ]}
              onChange={(v) => set("branchId", v)}
            />
            <SelectField
              id="staff-department"
              label={t("school.departmentField")}
              value={input.departmentId}
              options={[
                { value: "", label: t("school.none") },
                ...departments.map((d) => ({ value: d.id, label: d.name })),
              ]}
              onChange={(v) => set("departmentId", v)}
            />
            {!member ? (
              <SelectField
                id="staff-gender"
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
            ) : null}
            <TextField
              id="staff-phone"
              label={t("school.phone")}
              value={input.phone}
              dir="ltr"
              autoComplete="off"
              hint={t("school.privacyHint")}
              error={err("phone")}
              onChange={(v) => set("phone", v)}
            />
            {!member ? (
              <TextField
                id="staff-email"
                type="email"
                label={t("school.email")}
                value={input.email}
                dir="ltr"
                autoComplete="off"
                error={err("email")}
                onChange={(v) => set("email", v)}
              />
            ) : null}
            <TextField
              id="staff-hire"
              type="date"
              label={t("school.hireDate")}
              value={input.hireDate}
              error={err("hireDate")}
              onChange={(v) => set("hireDate", v)}
            />
            <TextField
              id="staff-qualification"
              label={t("school.qualification")}
              value={input.qualification}
              error={err("qualification")}
              onChange={(v) => set("qualification", v)}
            />
            <TextField
              id="staff-specialization"
              label={t("school.specialization")}
              value={input.specialization}
              error={err("specialization")}
              onChange={(v) => set("specialization", v)}
            />
            {member ? (
              <SelectField
                id="staff-status"
                label={t("school.statusField")}
                value={status}
                options={STAFF_STATUSES.map((s) => ({
                  value: s,
                  label: t(`school.staffStatus.${s}`),
                }))}
                onChange={setStatus}
              />
            ) : null}
          </div>
          {!member && schemes.length > 0 ? (
            <SelectField
              id="staff-scheme"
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
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("school.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("school.saving") : member ? t("school.save") : t("school.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

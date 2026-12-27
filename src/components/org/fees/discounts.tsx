import { useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/app/states";
import { runWithUndo } from "@/components/app/undo-store";
import { SelectField, TableCard, TextField } from "@/components/school/shared";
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
import { isFinanceDraftDirty, validateDiscount, type StudentDiscount } from "@/lib/finance";
import { saveDiscount, setDiscountStatus } from "@/lib/finance-api";
import {
  type Ctx,
  money,
  percent,
  statusVariant,
  useDirtyGuard,
} from "@/components/org/fees/helpers";

export function DiscountsTab({
  ctx,
  discounts,
  students,
  years,
}: {
  ctx: Ctx;
  discounts: StudentDiscount[];
  students: { id: string }[];
  years: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<StudentDiscount | "new" | null>(null);
  const [error, setError] = useState("");
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => setDiscountStatus(id, status),
    onSuccess: ctx.invalidate,
    onError: (e) => setError(t(errorKey(e))),
  });
  return (
    <div className="space-y-4">
      {ctx.canManage ? (
        <div className="flex print:hidden">
          <Button className="ms-auto" onClick={() => setEditing("new")}>
            <Plus className="me-2 size-4" />
            {t("finance.addDiscount")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {discounts.length === 0 ? (
        <EmptyState title={t("finance.noDiscounts")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("finance.columns.student")}</TableHead>
                <TableHead>{t("finance.year")}</TableHead>
                <TableHead>{t("finance.columns.kind")}</TableHead>
                <TableHead>{t("finance.columns.value")}</TableHead>
                <TableHead>{t("finance.columns.reason")}</TableHead>
                <TableHead>{t("finance.columns.status")}</TableHead>
                <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {discounts.map((discount) => (
                <TableRow key={discount.id}>
                  <TableCell className="font-medium">
                    {ctx.studentName.get(discount.student_id) ?? ""}
                  </TableCell>
                  <TableCell>
                    {discount.academic_year_id
                      ? (years.find((y) => y.id === discount.academic_year_id)?.name ?? "")
                      : t("finance.allYears")}
                  </TableCell>
                  <TableCell>{t(`finance.discountKind.${discount.kind}`)}</TableCell>
                  <TableCell className="tabular-nums">
                    {discount.kind === "percent"
                      ? percent(ctx, discount.value)
                      : money(ctx, discount.value)}
                  </TableCell>
                  <TableCell>{discount.reason}</TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(discount.status)}>
                      {t(`timetable.roomStatus.${discount.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="print:hidden">
                    {ctx.canManage && discount.status !== "archived" ? (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" onClick={() => setEditing(discount)}>
                          {t("finance.editDiscount")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setStatus.mutate({
                              id: discount.id,
                              status: discount.status === "active" ? "inactive" : "active",
                            })
                          }
                        >
                          {discount.status === "active"
                            ? t("finance.deactivate")
                            : t("finance.reactivate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={setStatus.isPending}
                          onClick={() => {
                            void runWithUndo({
                              label: t("ux.undo.archived", {
                                name: ctx.studentName.get(discount.student_id) ?? "",
                              }),
                              actionLabel: t("ux.undo.action"),
                              run: () => setDiscountStatus(discount.id, "archived"),
                              reverse: () => setDiscountStatus(discount.id, discount.status),
                              onDone: ctx.invalidate,
                            }).catch((e: unknown) => setError(t(errorKey(e))));
                          }}
                        >
                          {t("finance.archive")}
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {editing ? (
        <DiscountDialog
          ctx={ctx}
          discount={editing === "new" ? null : editing}
          students={students}
          years={years}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

export function DiscountDialog({
  ctx,
  discount,
  students,
  years,
  onClose,
}: {
  ctx: Ctx;
  discount: StudentDiscount | null;
  students: { id: string }[];
  years: { id: string; name: string }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [studentId, setStudentId] = useState(discount?.student_id ?? "");
  const [yearId, setYearId] = useState(discount?.academic_year_id ?? "");
  const [kind, setKind] = useState(discount?.kind ?? "percent");
  const [value, setValue] = useState(discount ? String(discount.value) : "");
  const [reason, setReason] = useState(discount?.reason ?? "");
  const [error, setError] = useState("");
  const errors = validateDiscount({ kind, value, reason });
  const dirty = isFinanceDraftDirty(
    { studentId, yearId, kind, value, reason },
    {
      studentId: discount?.student_id ?? "",
      yearId: discount?.academic_year_id ?? "",
      kind: discount?.kind ?? "percent",
      value: discount ? String(discount.value) : "",
      reason: discount?.reason ?? "",
    },
  );
  const save = useMutation({
    mutationFn: () =>
      saveDiscount(ctx.orgId, discount?.id ?? null, { studentId, yearId, kind, value, reason }),
    onSuccess: () => {
      ctx.invalidate();
      onClose();
    },
    onError: (e) => setError(t(errorKey(e))),
  });
  const guard = useDirtyGuard(dirty, save.isPending, onClose);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {discount ? t("finance.editDiscount") : t("finance.addDiscount")}
            </DialogTitle>
            <DialogDescription>{t("finance.subtitle")}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
            {discount ? (
              // The RPC refuses a student change on edit, so the student
              // is shown as a fixed name — never an editable selector
              // that only fails at save time.
              <div className="space-y-2">
                <Label htmlFor="disc-student-fixed">{t("finance.student")}</Label>
                <p
                  id="disc-student-fixed"
                  aria-readonly="true"
                  className="flex min-h-10 items-center rounded-md border border-input bg-muted/50 px-3 text-sm font-medium"
                >
                  {ctx.studentName.get(discount.student_id) ?? ""}
                </p>
              </div>
            ) : (
              <SelectField
                id="disc-student"
                label={t("finance.student")}
                value={studentId}
                onChange={setStudentId}
                options={students.map((s) => ({
                  value: s.id,
                  label: ctx.studentName.get(s.id) ?? s.id,
                }))}
              />
            )}
            <SelectField
              id="disc-year"
              label={t("finance.yearOptional")}
              value={yearId}
              onChange={setYearId}
              options={[
                { value: "", label: t("finance.allYears") },
                ...years.map((y) => ({ value: y.id, label: y.name })),
              ]}
            />
            <SelectField
              id="disc-kind"
              label={t("finance.columns.kind")}
              value={kind}
              onChange={setKind}
              options={["percent", "fixed"].map((k) => ({
                value: k,
                label: t(`finance.discountKind.${k}`),
              }))}
            />
            <TextField
              id="disc-value"
              label={t("finance.columns.value")}
              type="number"
              value={value}
              onChange={setValue}
              error={errors["value"] ? t("finance.validation.invalid") : undefined}
            />
            <TextField
              id="disc-reason"
              label={t("finance.columns.reason")}
              value={reason}
              onChange={setReason}
              error={errors["reason"] ? t("finance.validation.reasonRequired") : undefined}
            />
          </fieldset>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            <Button
              disabled={save.isPending || !dirty || !studentId || Object.keys(errors).length > 0}
              onClick={() => save.mutate()}
            >
              {t("finance.saveDiscount")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

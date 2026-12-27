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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorKey } from "@/lib/errors";
import { FEE_CATEGORIES, isFinanceDraftDirty, validateFeeItem, type FeeItem } from "@/lib/finance";
import { saveFeeItem, setFeeItemStatus } from "@/lib/finance-api";
import { type Ctx, money, statusVariant, useDirtyGuard } from "@/components/org/fees/helpers";

export function ItemsTab({
  ctx,
  items,
  branches,
  gradeLevels,
  years,
}: {
  ctx: Ctx;
  items: FeeItem[];
  branches: { id: string; name: string }[];
  gradeLevels: { id: string; name: string }[];
  years: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<FeeItem | "new" | null>(null);
  const [error, setError] = useState("");
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => setFeeItemStatus(id, status),
    onSuccess: ctx.invalidate,
    onError: (e) => setError(t(errorKey(e))),
  });
  return (
    <div className="space-y-4">
      {ctx.canManage ? (
        <div className="flex print:hidden">
          <Button className="ms-auto" onClick={() => setEditing("new")}>
            <Plus className="me-2 size-4" />
            {t("finance.addItem")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {items.length === 0 ? (
        <EmptyState title={t("finance.noItems")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("finance.columns.name")}</TableHead>
                <TableHead>{t("finance.columns.code")}</TableHead>
                <TableHead>{t("finance.itemCategory")}</TableHead>
                <TableHead>{t("finance.columns.branch")}</TableHead>
                <TableHead>{t("finance.year")}</TableHead>
                <TableHead>{t("finance.columns.amount")}</TableHead>
                <TableHead>{t("finance.columns.status")}</TableHead>
                <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">{item.name}</TableCell>
                  <TableCell>{item.code}</TableCell>
                  <TableCell>{t(`finance.category.${item.category}`)}</TableCell>
                  <TableCell>
                    {item.branch_id
                      ? (ctx.branchName.get(item.branch_id) ?? "")
                      : t("finance.allBranches")}
                  </TableCell>
                  <TableCell>
                    {item.academic_year_id
                      ? (years.find((y) => y.id === item.academic_year_id)?.name ?? "")
                      : t("finance.allYears")}
                  </TableCell>
                  <TableCell className="tabular-nums">{money(ctx, item.amount)}</TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(item.status)}>
                      {t(`timetable.roomStatus.${item.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="print:hidden">
                    {ctx.canManage && item.status !== "archived" ? (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" onClick={() => setEditing(item)}>
                          {t("finance.editItem")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setStatus.mutate({
                              id: item.id,
                              status: item.status === "active" ? "inactive" : "active",
                            })
                          }
                        >
                          {item.status === "active"
                            ? t("finance.deactivate")
                            : t("finance.reactivate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={setStatus.isPending}
                          onClick={() => {
                            // Reversible archive: immediate, with shell undo
                            // back to the exact previous status.
                            void runWithUndo({
                              label: t("ux.undo.archived", { name: item.name }),
                              actionLabel: t("ux.undo.action"),
                              run: () => setFeeItemStatus(item.id, "archived"),
                              reverse: () => setFeeItemStatus(item.id, item.status),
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
        <ItemDialog
          ctx={ctx}
          item={editing === "new" ? null : editing}
          branches={branches}
          gradeLevels={gradeLevels}
          years={years}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

export function ItemDialog({
  ctx,
  item,
  branches,
  gradeLevels,
  years,
  onClose,
}: {
  ctx: Ctx;
  item: FeeItem | null;
  branches: { id: string; name: string }[];
  gradeLevels: { id: string; name: string }[];
  years: { id: string; name: string }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [category, setCategory] = useState(item?.category ?? "tuition");
  const [amount, setAmount] = useState(item ? String(item.amount) : "");
  const [branchId, setBranchId] = useState(item?.branch_id ?? "");
  const [gradeLevelId, setGradeLevelId] = useState(item?.grade_level_id ?? "");
  const [yearId, setYearId] = useState(item?.academic_year_id ?? "");
  const [error, setError] = useState("");
  const errors = validateFeeItem({ name, code, category, amount });
  const dirty = isFinanceDraftDirty(
    { name, code, category, amount, branchId, gradeLevelId, yearId },
    {
      name: item?.name ?? "",
      code: item?.code ?? "",
      category: item?.category ?? "tuition",
      amount: item ? String(item.amount) : "",
      branchId: item?.branch_id ?? "",
      gradeLevelId: item?.grade_level_id ?? "",
      yearId: item?.academic_year_id ?? "",
    },
  );
  const save = useMutation({
    mutationFn: () =>
      saveFeeItem(ctx.orgId, item?.id ?? null, {
        branchId,
        gradeLevelId,
        yearId,
        name,
        code,
        category,
        amount,
      }),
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
            <DialogTitle>{item ? t("finance.editItem") : t("finance.addItem")}</DialogTitle>
            <DialogDescription>{t("finance.subtitle")}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="fee-name"
              label={t("finance.itemName")}
              value={name}
              onChange={setName}
              error={errors["name"] ? t("finance.validation.required") : undefined}
            />
            <TextField
              id="fee-code"
              label={t("finance.itemCode")}
              value={code}
              onChange={setCode}
              error={errors["code"] ? t("finance.validation.invalid") : undefined}
            />
            <SelectField
              id="fee-cat"
              label={t("finance.itemCategory")}
              value={category}
              onChange={setCategory}
              options={FEE_CATEGORIES.map((c) => ({ value: c, label: t(`finance.category.${c}`) }))}
            />
            <TextField
              id="fee-amount"
              label={t("finance.itemAmount")}
              type="number"
              value={amount}
              onChange={setAmount}
              error={errors["amount"] ? t("finance.validation.invalid") : undefined}
            />
            <SelectField
              id="fee-branch"
              label={t("finance.branchOptional")}
              value={branchId}
              onChange={setBranchId}
              options={[
                { value: "", label: t("finance.allBranches") },
                ...branches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
            <SelectField
              id="fee-grade"
              label={t("finance.gradeOptional")}
              value={gradeLevelId}
              onChange={setGradeLevelId}
              options={[
                { value: "", label: t("finance.allBranches") },
                ...gradeLevels.map((g) => ({ value: g.id, label: g.name })),
              ]}
            />
            <SelectField
              id="fee-year"
              label={t("finance.yearOptional")}
              value={yearId}
              onChange={setYearId}
              options={[
                { value: "", label: t("finance.allYears") },
                ...years.map((y) => ({ value: y.id, label: y.name })),
              ]}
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
              disabled={save.isPending || !dirty || Object.keys(errors).length > 0}
              onClick={() => save.mutate()}
            >
              {t("finance.saveItem")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

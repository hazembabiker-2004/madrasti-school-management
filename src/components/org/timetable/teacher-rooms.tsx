import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DoorOpen, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, LoadingState } from "@/components/app/states";
import { ConfirmAction } from "@/components/org/shared";
import { SelectField, TableCard, TextField } from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import { staffOptions } from "@/lib/school-api";
import { STAFF_TYPES } from "@/lib/school";
import { useOrgPerms } from "@/lib/session";
import {
  isRoomDraftDirty,
  nextLesson,
  teacherLoad,
  teacherPickerRows,
  validateRoom,
  type RoomDraft,
  type TimetableEntry,
  type TimetableRoom,
} from "@/lib/timetable";
import { saveRoom, setRoomStatus } from "@/lib/timetable-api";
import { cn } from "@/lib/utils";
import { type Lookups } from "@/components/org/timetable/helpers";
import { WeekGrid } from "@/components/org/timetable/week-grid";

export function TeacherGrid({
  orgId,
  orgName,
  termId,
  teacherId,
  setTeacherId,
  branchName,
  branches,
  printMeta,
  entries,
  entriesPending,
  lookups,
  issuedBy,
}: {
  orgId: string;
  orgName: string;
  termId: string;
  teacherId: string;
  setTeacherId: (value: string) => void;
  branchName: Map<string, string>;
  branches: { id: string; name: string }[];
  printMeta: string;
  entries: TimetableEntry[];
  entriesPending: boolean;
  lookups: Lookups;
  issuedBy?: string | undefined;
}) {
  const { t } = useTranslation();
  const staff = useQuery(staffOptions(orgId));
  const [typeFilter, setTypeFilter] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const mine = entries.filter((e) => e.teacher_staff_id === teacherId);
  const teacher = (staff.data ?? []).find((row) => row.id === teacherId);
  const load = teacherLoad(mine);
  const now = new Date();
  const todayDay = now.getDay();
  const upcoming = nextLesson(mine, todayDay, now.getHours() * 60 + now.getMinutes());
  const dayNames = t("timetable.days", { returnObjects: true }) as string[];
  const teacherBranches = [
    ...new Set(
      mine
        .map((entry) => branchName.get(entry.branch_id))
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  const branchLabel = teacher
    ? teacher.branch_id
      ? (branchName.get(teacher.branch_id) ?? "")
      : t("timetable.orgWide")
    : "";
  const printBranches = teacherBranches.length ? teacherBranches.join(" · ") : branchLabel;
  const pickerRows = teacherPickerRows(staff.data ?? [], entries, {
    type: typeFilter,
    branchId: branchFilter,
    selectedId: teacherId,
  });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 print:hidden sm:grid-cols-3">
        <SelectField
          id="tt-teacher-type"
          label={t("school.staffTypeField")}
          value={typeFilter}
          onChange={setTypeFilter}
          options={[
            { value: "", label: t("timetable.allTypes") },
            ...STAFF_TYPES.map((type) => ({
              value: type,
              label: t(`school.staffType.${type}`),
            })),
          ]}
        />
        <SelectField
          id="tt-teacher-branch"
          label={t("timetable.branch")}
          value={branchFilter}
          onChange={setBranchFilter}
          options={[
            { value: "", label: t("timetable.allBranches") },
            ...branches.map((branch) => ({ value: branch.id, label: branch.name })),
          ]}
        />
        <SelectField
          id="tt-teacher-view"
          label={t("timetable.teacher")}
          value={teacherId}
          onChange={setTeacherId}
          options={pickerRows.map((row) => ({
            value: row.id,
            label: `${lookups.teacherName.get(row.id) ?? row.id.slice(0, 8)} · ${t(
              `school.staffType.${row.staff_type}`,
            )} · ${
              row.branch_id ? (branchName.get(row.branch_id) ?? "") : t("timetable.orgWide")
            }${row.status !== "active" ? ` ${t("timetable.inactiveSuffix")}` : ""}`,
          }))}
        />
      </div>
      {!termId ? (
        <EmptyState title={t("timetable.noTerm")} />
      ) : !teacherId ? (
        <EmptyState title={t("timetable.chooseTeacher")} />
      ) : entriesPending ? (
        <LoadingState />
      ) : mine.length === 0 ? (
        <EmptyState title={t("timetable.noEntries")} />
      ) : (
        <div className="print-landscape space-y-4">
          <PrintHeader
            title={t("timetable.title")}
            organization={orgName}
            branch={printBranches}
            scope={`${lookups.teacherName.get(teacherId) ?? ""} · ${printMeta} · ${t(
              "timetable.loadWeekly",
              { count: load.total },
            )}`}
            issuedBy={issuedBy}
          />
          <div className="notebook-surface space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              <Badge variant="secondary">{t("timetable.loadWeekly", { count: load.total })}</Badge>
              <Badge variant="outline">
                {t("timetable.teachingDays", { count: load.teachingDays })}
              </Badge>
              <Badge variant="outline">
                {t("timetable.freePeriods", { count: load.freePeriods })}
              </Badge>
              <Badge variant="outline">
                {t("timetable.todayLessons", { count: load.perDay[todayDay] ?? 0 })}
              </Badge>
              <Badge variant="outline">
                {upcoming
                  ? t("timetable.nextLesson", {
                      subject: lookups.subjectName.get(upcoming.entry.subject_id) ?? "—",
                      day: dayNames[upcoming.entry.day_of_week],
                      period: t("timetable.period", { n: upcoming.entry.period }),
                    })
                  : t("timetable.noNextLesson")}
              </Badge>
            </div>
            <div
              className="flex flex-wrap gap-2"
              aria-label={t("timetable.loadWeekly", { count: load.total })}
            >
              {load.perDay.map((count, day) =>
                // Weekend badges only when taught then (or today).
                day >= 5 && count === 0 && day !== todayDay ? null : (
                  <Badge
                    key={day}
                    variant={day === todayDay ? "default" : count ? "secondary" : "outline"}
                    className="tabular-nums"
                  >
                    {dayNames[day]}: {count}
                    {day === todayDay ? ` · ${t("timetable.today")}` : ""}
                  </Badge>
                ),
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{t("timetable.gaps")}: </span>
              {load.gaps.length
                ? load.gaps
                    .map((gap) =>
                      t("timetable.gapDay", {
                        day: dayNames[gap.day],
                        periods: gap.periods.join("، "),
                      }),
                    )
                    .join(" · ")
                : t("timetable.noGaps")}
            </p>
          </div>
          <WeekGrid entries={mine} lookups={lookups} showSection canManage={false} />
          <PrintFooter issuedBy={issuedBy} />
        </div>
      )}
    </div>
  );
}

export function Rooms({
  orgId,
  orgName,
  rooms,
  usage,
  pending,
  issuedBy,
}: {
  orgId: string;
  orgName: string;
  rooms: TimetableRoom[];
  usage: Map<string, number>;
  pending: boolean;
  issuedBy?: string | undefined;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const branches = useQuery(branchesOptions(orgId));
  const [dialog, setDialog] = useState<(RoomDraft & { initial: RoomDraft }) | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [statusRoom, setStatusRoom] = useState<{ room: TimetableRoom; status: string } | null>(
    null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const branchName = new Map((branches.data ?? []).map((b) => [b.id, b.name]));
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "timetable"] });
  const save = useMutation({
    mutationFn: () =>
      saveRoom(orgId, dialog?.id ?? null, {
        branchId: dialog?.branchId as string,
        name: dialog?.name as string,
        code: dialog?.code as string,
        capacity: dialog?.capacity as string,
      }),
    onSuccess: async () => {
      setDialog(null);
      setActionError(null);
      await invalidate();
    },
    onError: (e) => setActionError(errorKey(e)),
  });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => setRoomStatus(id, status),
    onSuccess: async () => {
      setStatusRoom(null);
      setActionError(null);
      await invalidate();
    },
    onError: (e) => setActionError(errorKey(e)),
  });
  const errors = dialog ? validateRoom(dialog) : {};
  const canManageAny = hasPerm(perms.rows, ORG_PERMS.timetableManage);
  const dialogDirty = dialog ? isRoomDraftDirty(dialog, dialog.initial) : false;
  useEffect(() => {
    if (!dialogDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dialogDirty]);
  const requestCloseDialog = () => {
    if (save.isPending) return;
    if (dialogDirty) setConfirmDiscard(true);
    else setDialog(null);
  };

  if (pending) return <LoadingState />;
  return (
    <div className="space-y-4">
      <PrintHeader
        title={t("timetable.roomsTitle")}
        organization={orgName}
        branch={t("timetable.allBranches")}
        scope={t("timetable.title")}
        issuedBy={issuedBy}
      />
      <div className="flex items-center justify-between print:hidden">
        <h3 className="flex items-center gap-2 font-semibold">
          <DoorOpen className="size-5" />
          {t("timetable.roomsTitle")}
        </h3>
        {canManageAny ? (
          <Button
            onClick={() => {
              const draft: RoomDraft = {
                id: null,
                branchId: "",
                name: "",
                code: "",
                capacity: "",
              };
              setDialog({ ...draft, initial: draft });
            }}
          >
            <Plus className="me-2 size-4" />
            {t("timetable.addRoom")}
          </Button>
        ) : null}
      </div>
      {actionError ? (
        <Alert variant="destructive">
          <AlertDescription>{t(actionError)}</AlertDescription>
        </Alert>
      ) : null}
      {rooms.length === 0 ? (
        <EmptyState title={t("timetable.noRooms")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("timetable.roomName")}</TableHead>
                <TableHead>{t("timetable.roomCode")}</TableHead>
                <TableHead>{t("timetable.branch")}</TableHead>
                <TableHead>{t("timetable.roomCapacity")}</TableHead>
                <TableHead />
                <TableHead className="print:hidden" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rooms.map((room) => {
                const canManage = hasPermIn(perms.rows, ORG_PERMS.timetableManage, room.branch_id);
                return (
                  <TableRow key={room.id} className={cn(room.status !== "active" && "opacity-60")}>
                    <TableCell className="font-medium">
                      {room.name}
                      {(usage.get(room.id) ?? 0) > 0 ? (
                        <Badge variant="outline" className="ms-2">
                          {t("timetable.roomUsageLabel", { count: usage.get(room.id) })}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell dir="ltr" className="text-start">
                      {room.code}
                    </TableCell>
                    <TableCell>{branchName.get(room.branch_id) ?? "—"}</TableCell>
                    <TableCell>{room.capacity ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant={room.status === "active" ? "secondary" : "outline"}>
                        {t(`timetable.roomStatus.${room.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="print:hidden">
                      {canManage && room.status !== "archived" ? (
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11"
                            onClick={() => {
                              const draft: RoomDraft = {
                                id: room.id,
                                branchId: room.branch_id,
                                name: room.name,
                                code: room.code,
                                capacity: room.capacity?.toString() ?? "",
                              };
                              setDialog({ ...draft, initial: draft });
                            }}
                          >
                            {t("timetable.editRoom")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11"
                            disabled={setStatus.isPending}
                            onClick={() =>
                              room.status === "active"
                                ? setStatusRoom({ room, status: "inactive" })
                                : setStatus.mutate({ id: room.id, status: "active" })
                            }
                          >
                            {t(
                              room.status === "active"
                                ? "timetable.deactivate"
                                : "timetable.reactivate",
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11"
                            disabled={setStatus.isPending}
                            onClick={() => setStatusRoom({ room, status: "archived" })}
                          >
                            {t("timetable.archive")}
                          </Button>
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      <PrintFooter issuedBy={issuedBy} />
      <Dialog open={Boolean(dialog)} onOpenChange={(open) => !open && requestCloseDialog()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.id ? t("timetable.editRoom") : t("timetable.addRoom")}
            </DialogTitle>
            {dialogDirty ? <Badge variant="outline">{t("timetable.unsavedChanges")}</Badge> : null}
          </DialogHeader>
          {dialog ? (
            <fieldset disabled={save.isPending} className="space-y-4">
              <SelectField
                id="room-branch"
                label={t("timetable.branch")}
                value={dialog.branchId}
                onChange={(v) => setDialog({ ...dialog, branchId: v })}
                options={(branches.data ?? [])
                  .filter(
                    (b) =>
                      b.id === dialog.branchId ||
                      hasPermIn(perms.rows, ORG_PERMS.timetableManage, b.id),
                  )
                  .map((b) => ({ value: b.id, label: b.name }))}
                error={
                  errors["branchId"] ? t(`timetable.validation.${errors["branchId"]}`) : undefined
                }
              />
              <TextField
                id="room-name"
                label={t("timetable.roomName")}
                value={dialog.name}
                onChange={(v) => setDialog({ ...dialog, name: v })}
                error={errors["name"] ? t(`timetable.validation.${errors["name"]}`) : undefined}
              />
              <TextField
                id="room-code"
                label={t("timetable.roomCode")}
                dir="ltr"
                value={dialog.code}
                onChange={(v) => setDialog({ ...dialog, code: v.toUpperCase() })}
                error={errors["code"] ? t(`timetable.validation.${errors["code"]}`) : undefined}
              />
              <TextField
                id="room-capacity"
                label={t("timetable.roomCapacity")}
                type="number"
                value={dialog.capacity}
                onChange={(v) => setDialog({ ...dialog, capacity: v })}
                error={
                  errors["capacity"] ? t(`timetable.validation.${errors["capacity"]}`) : undefined
                }
              />
              {actionError ? (
                <Alert variant="destructive">
                  <AlertDescription>{t(actionError)}</AlertDescription>
                </Alert>
              ) : null}
            </fieldset>
          ) : null}
          <DialogFooter>
            <Button
              disabled={save.isPending || !dialogDirty || Object.keys(errors).length > 0}
              onClick={() => save.mutate()}
            >
              {t("timetable.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmAction
        open={Boolean(statusRoom)}
        onOpenChange={(open) => !open && setStatusRoom(null)}
        title={t(statusRoom?.status === "archived" ? "timetable.archive" : "timetable.deactivate")}
        body={
          statusRoom && (usage.get(statusRoom.room.id) ?? 0) > 0
            ? t("timetable.roomInUseWarning", { count: usage.get(statusRoom.room.id) })
            : t(
                statusRoom?.status === "archived"
                  ? "timetable.archiveConfirm"
                  : "timetable.deactivateConfirm",
              )
        }
        confirmLabel={t(
          statusRoom?.status === "archived" ? "timetable.archive" : "timetable.deactivate",
        )}
        pending={setStatus.isPending}
        onConfirm={() =>
          statusRoom && setStatus.mutate({ id: statusRoom.room.id, status: statusRoom.status })
        }
      />
      <ConfirmAction
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={t("timetable.discardTitle")}
        body={t("timetable.discardConfirm")}
        confirmLabel={t("timetable.discardTitle")}
        onConfirm={() => {
          setConfirmDiscard(false);
          setDialog(null);
        }}
      />
    </div>
  );
}

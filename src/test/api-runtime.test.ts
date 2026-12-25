// API runtime wave (isolated, no network): every *-api module that the
// suite previously only read statically (grades, notifications, timetable,
// users, org, platform, phase5, school) driven against an in-memory fake
// of the Supabase client / phase-db bridge. Asserts RPC argument mapping
// (trimming, null-coalescing, conditional omission), query-builder writes,
// and error unwrapping — the paths a browser session would execute.
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  type Result = { data: unknown; error: { message: string } | null };
  const state = {
    rpcCalls: [] as { name: string; args: Record<string, unknown> | undefined }[],
    rpcChains: [] as { name: string; orders: string[]; ranges: [number, number][] }[],
    rpcResults: new Map<string, Result>(),
    fromCalls: [] as {
      table: string;
      op: string;
      values: unknown;
      filters: [string, unknown][];
      select: string | undefined;
      orders: string[];
      ranges: [number, number][];
    }[],
    tableRows: new Map<string, Record<string, unknown>[]>(),
    tableError: null as { message: string } | null,
  };

  // Set-returning RPCs are paged with .order().range() (SUPA-G4-06), so
  // the fake rpc returns a thenable builder that records the chain and
  // slices array results by the requested range, like PostgREST.
  function rpc(name: string, args?: Record<string, unknown>) {
    state.rpcCalls.push({ name, args });
    const chain = { name, orders: [] as string[], ranges: [] as [number, number][] };
    state.rpcChains.push(chain);
    const result = (): Result => {
      const base = state.rpcResults.get(name) ?? { data: null, error: null };
      const range = chain.ranges.at(-1);
      if (range && Array.isArray(base.data)) {
        return { data: base.data.slice(range[0], range[1] + 1), error: base.error };
      }
      return base;
    };
    const builder: Record<string, unknown> = {};
    builder["order"] = (column: string) => {
      chain.orders.push(column);
      return builder;
    };
    builder["range"] = (from: number, to: number) => {
      chain.ranges.push([from, to]);
      return builder;
    };
    builder["then"] = (
      onFulfilled: (value: Result) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(result()).then(onFulfilled, onRejected);
    return builder;
  }

  function from(table: string) {
    const call = {
      table,
      op: "select",
      values: undefined as unknown,
      filters: [] as [string, unknown][],
      select: undefined as string | undefined,
      orders: [] as string[],
      ranges: [] as [number, number][],
    };
    state.fromCalls.push(call);
    const rows = () => state.tableRows.get(table) ?? [{ id: `${table}-1` }];
    const result = (): Result => {
      if (state.tableError) return { data: null, error: state.tableError };
      const range = call.ranges.at(-1);
      return { data: range ? rows().slice(range[0], range[1] + 1) : rows(), error: null };
    };
    const builder: Record<string, unknown> = {};
    for (const op of ["insert", "update", "upsert", "delete"]) {
      builder[op] = (values?: unknown) => {
        call.op = op;
        call.values = values;
        return builder;
      };
    }
    builder["select"] = (columns?: string) => {
      call.select = columns;
      return builder;
    };
    for (const filter of ["eq", "neq", "in", "is", "not", "gte", "lte", "ilike", "or"]) {
      builder[filter] = (column: string, value: unknown) => {
        call.filters.push([column, value]);
        return builder;
      };
    }
    builder["order"] = (column: string) => {
      call.orders.push(column);
      return builder;
    };
    builder["range"] = (from: number, to: number) => {
      call.ranges.push([from, to]);
      return builder;
    };
    builder["limit"] = () => builder;
    builder["single"] = () =>
      Promise.resolve(
        state.tableError
          ? { data: null, error: state.tableError }
          : { data: rows()[0] ?? null, error: null },
      );
    builder["maybeSingle"] = builder["single"];
    builder["then"] = (
      onFulfilled: (value: Result) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(result()).then(onFulfilled, onRejected);
    return builder;
  }

  return { state, rpc, from };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: fake.rpc, from: fake.from, auth: {}, storage: { from: vi.fn() } },
}));
vi.mock("@/lib/phase-db", () => ({ db: { rpc: fake.rpc, from: fake.from } }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  useNavigate: () => async () => undefined,
}));

import {
  approveAssessment,
  closeAssessment,
  correctScore,
  createAssessment,
  publishAssessment,
  reopenAssessment,
  resultsOptions,
  saveScores,
} from "@/lib/grades-api";
import {
  advancedReportOptions,
  clampNotificationsLimit,
  exportAdvancedReport,
  generateDueInvoiceNotifications,
  globalSearchOptions,
  markAllNotificationsRead,
  notificationsOptions,
  sendBroadcast,
  setNotificationState,
  unreadNotificationsOptions,
} from "@/lib/notifications-api";
import {
  entriesOptions,
  entryNote,
  moveEntry,
  removeEntry,
  roomsOptions,
  saveEntry,
  saveRoom,
  setRoomStatus,
} from "@/lib/timetable-api";
import {
  addOverride,
  assignRole,
  createRole,
  deleteRole,
  inviteMember,
  removeOverride,
  removeRoleAssignment,
  setBranchAccess,
  setDepartmentAccess,
  setMembershipStatus,
  setRolePermission,
  updateRole,
} from "@/lib/users-api";
import {
  createBranch,
  createDepartment,
  updateBranch,
  updateOrganization,
  updateOrganizationSettings,
} from "@/lib/org-api";
import { assignSubscription, createOrganization, setOrganizationStatus } from "@/lib/platform-api";
import {
  assignManualIdentifier,
  createRegistrationCode,
  generateIdentifier,
  schemesOptions,
  sequencesOptions,
  setOrganizationFeature,
} from "@/lib/phase5-api";
import { summaryOptions } from "@/lib/attendance-api";
import { createEnrollment, createStaff, createStudent, issueIdentifier } from "@/lib/school-api";

async function runQueryFn<T>(options: { queryFn?: unknown }): Promise<T> {
  if (typeof options.queryFn !== "function") throw new Error("queryFn missing");
  return (options.queryFn as (ctx: unknown) => Promise<T>)({
    queryKey: [],
    signal: new AbortController().signal,
    meta: undefined,
    pageParam: undefined,
    direction: "forward",
    client: new QueryClient(),
  });
}

const lastRpc = () => fake.state.rpcCalls.at(-1);
const lastFrom = () => fake.state.fromCalls.at(-1);

beforeEach(() => {
  fake.state.rpcCalls = [];
  fake.state.rpcChains = [];
  fake.state.rpcResults.clear();
  fake.state.fromCalls = [];
  fake.state.tableRows.clear();
  fake.state.tableError = null;
});

describe("grades-api runtime", () => {
  it("createAssessment trims title and nulls an empty teacher", async () => {
    fake.state.rpcResults.set("create_grade_assessment", { data: "asm-1", error: null });
    const id = await createAssessment({
      orgId: "org-1",
      sectionId: "sec-1",
      subjectId: "sub-1",
      termId: "term-1",
      title: "  اختبار الفصل  ",
      kind: "exam",
      maxScore: 100,
      weight: 2,
      date: "2027-01-10",
      teacherId: "",
    });
    expect(id).toBe("asm-1");
    expect(lastRpc()).toEqual({
      name: "create_grade_assessment",
      args: {
        _org: "org-1",
        _section: "sec-1",
        _subject: "sub-1",
        _term: "term-1",
        _title: "اختبار الفصل",
        _kind: "exam",
        _max_score: 100,
        _weight: 2,
        _date: "2027-01-10",
        _teacher: null,
      },
    });
  });

  it("saveScores sends numeric score only for scored drafts", async () => {
    fake.state.rpcResults.set("save_grade_scores", { data: 3, error: null });
    const saved = await saveScores("asm-1", [
      { studentId: "s-1", status: "scored", score: "87.5", note: "  جيد " },
      { studentId: "s-2", status: "absent", score: "50", note: "" },
      { studentId: "s-3", status: "excused", score: "", note: "عذر طبي" },
    ]);
    expect(saved).toBe(3);
    expect(lastRpc()?.args).toEqual({
      _assessment: "asm-1",
      _scores: [
        { student_id: "s-1", status: "scored", score: 87.5, note: "جيد" },
        { student_id: "s-2", status: "absent", score: null, note: null },
        { student_id: "s-3", status: "excused", score: null, note: "عذر طبي" },
      ],
    });
  });

  it("lifecycle transitions map to their RPCs and trim reasons", async () => {
    await closeAssessment("asm-1");
    await approveAssessment("asm-1");
    await publishAssessment("asm-1");
    await reopenAssessment("asm-1", "  خطأ إدخال ");
    expect(fake.state.rpcCalls.map((c) => c.name)).toEqual([
      "close_grade_assessment",
      "approve_grade_assessment",
      "publish_grade_assessment",
      "reopen_grade_assessment",
    ]);
    expect(lastRpc()?.args).toEqual({ _assessment: "asm-1", _reason: "خطأ إدخال" });
  });

  it("correctScore nulls the score for non-scored corrections and unwraps errors", async () => {
    fake.state.rpcResults.set("correct_grade_score", { data: "corr-1", error: null });
    const id = await correctScore({
      scoreId: "row-1",
      status: "absent",
      reason: " غياب مؤكد ",
      score: "90",
      note: " ",
    });
    expect(id).toBe("corr-1");
    expect(lastRpc()?.args).toEqual({
      _score_row: "row-1",
      _status: "absent",
      _reason: "غياب مؤكد",
      _score: null,
      _note: null,
    });
    fake.state.rpcResults.set("correct_grade_score", {
      data: null,
      error: { message: "FORBIDDEN" },
    });
    await expect(
      correctScore({ scoreId: "row-1", status: "scored", reason: "x", score: "1", note: "" }),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
  });

  it("resultsOptions is disabled without section/term and queries grade_results", async () => {
    expect(resultsOptions("org-1", "", "term-1").enabled).toBe(false);
    // PostgREST numerics arrive as strings; the API coerces them, and a
    // null percent (no scored assessments yet) must stay null, not NaN.
    fake.state.rpcResults.set("grade_results", {
      data: [
        { student_id: "s-1", percent: "87.50", total_weight: "2" },
        { student_id: "s-2", percent: null, total_weight: "0" },
      ],
      error: null,
    });
    const rows = await runQueryFn<unknown[]>(resultsOptions("org-1", "sec-1", "term-1"));
    expect(rows).toEqual([
      { student_id: "s-1", percent: 87.5, total_weight: 2 },
      { student_id: "s-2", percent: null, total_weight: 0 },
    ]);
    expect(lastRpc()).toEqual({
      name: "grade_results",
      args: { _org: "org-1", _section: "sec-1", _term: "term-1" },
    });
  });

  it("resultsOptions pages past the 1000-row cap in deterministic order", async () => {
    const total = 2500;
    fake.state.rpcResults.set("grade_results", {
      data: Array.from({ length: total }, (_, i) => ({
        student_id: `s-${String(i).padStart(4, "0")}`,
        subject_id: "sub-1",
        percent: "50",
        total_weight: "1",
      })),
      error: null,
    });
    const rows = await runQueryFn<{ student_id: string }[]>(
      resultsOptions("org-1", "sec-1", "term-1"),
    );
    expect(rows).toHaveLength(total);
    expect(rows[0]?.student_id).toBe("s-0000");
    expect(rows.at(-1)?.student_id).toBe("s-2499");
    expect(fake.state.rpcChains.map((chain) => chain.ranges)).toEqual([
      [[0, 999]],
      [[1000, 1999]],
      [[2000, 2999]],
    ]);
    for (const chain of fake.state.rpcChains) {
      expect(chain.orders).toEqual(["student_id", "subject_id"]);
    }
  });
});

describe("organization feature toggle RPC", () => {
  it("setOrganizationFeature calls set_organization_feature, never a direct write", async () => {
    fake.state.rpcResults.set("set_organization_feature", { data: null, error: null });
    await setOrganizationFeature("org-1", "finance", false);
    expect(lastRpc()).toEqual({
      name: "set_organization_feature",
      args: { _org: "org-1", _feature: "finance", _enabled: false },
    });
    expect(fake.state.fromCalls.filter((call) => call.table === "organization_features")).toEqual(
      [],
    );
    fake.state.rpcResults.set("set_organization_feature", {
      data: null,
      error: { message: "FEATURE_NOT_IN_PLAN" },
    });
    await expect(setOrganizationFeature("org-1", "finance", true)).rejects.toMatchObject({
      message: "FEATURE_NOT_IN_PLAN",
    });
  });
});

describe("attendance summary + phase5 list paging (SUPA-G4-06)", () => {
  it("summaryOptions pages attendance_summary past 1000 rows by student_id", async () => {
    const total = 2100;
    fake.state.rpcResults.set("attendance_summary", {
      data: Array.from({ length: total }, (_, i) => ({
        student_id: `s-${String(i).padStart(4, "0")}`,
        present_count: 1,
      })),
      error: null,
    });
    const rows = await runQueryFn<{ student_id: string }[]>(
      summaryOptions("org-1", {
        from: "2026-09-01",
        to: "2026-09-30",
        branchId: "all",
        sectionId: "all",
      }),
    );
    expect(rows).toHaveLength(total);
    expect(rows.at(-1)?.student_id).toBe("s-2099");
    expect(fake.state.rpcChains.map((chain) => chain.ranges)).toEqual([
      [[0, 999]],
      [[1000, 1999]],
      [[2000, 2999]],
    ]);
    for (const chain of fake.state.rpcChains) {
      expect(chain.orders).toEqual(["student_id"]);
    }
    expect(lastRpc()?.args).toMatchObject({ _branch: null, _section: null });
  });

  it("schemesOptions and sequencesOptions page past 1000 rows deterministically", async () => {
    const total = 1500;
    fake.state.tableRows.set(
      "identifier_schemes",
      Array.from({ length: total }, (_, i) => ({ id: `scheme-${i}` })),
    );
    fake.state.tableRows.set(
      "identifier_sequences",
      Array.from({ length: total }, (_, i) => ({ id: `seq-${i}` })),
    );
    const schemes = await runQueryFn<{ id: string }[]>(schemesOptions("org-1"));
    const sequences = await runQueryFn<{ id: string }[]>(sequencesOptions("org-1"));
    expect(schemes).toHaveLength(total);
    expect(sequences).toHaveLength(total);
    const schemeCalls = fake.state.fromCalls.filter((c) => c.table === "identifier_schemes");
    const sequenceCalls = fake.state.fromCalls.filter((c) => c.table === "identifier_sequences");
    expect(schemeCalls.map((c) => c.ranges)).toEqual([[[0, 999]], [[1000, 1999]]]);
    expect(sequenceCalls.map((c) => c.ranges)).toEqual([[[0, 999]], [[1000, 1999]]]);
    for (const call of schemeCalls) expect(call.orders).toEqual(["created_at", "id"]);
    for (const call of sequenceCalls) {
      expect(call.orders).toEqual(["scope_key", "scheme_id", "id"]);
    }
  });
});

describe("notifications-api runtime", () => {
  it("list/unread/mark-all/generate coerce counts and pass filter+limit", async () => {
    fake.state.rpcResults.set("my_notifications", { data: [{ id: "n-1" }], error: null });
    fake.state.rpcResults.set("my_unread_notifications", { data: null, error: null });
    fake.state.rpcResults.set("mark_all_notifications_read", { data: "4", error: null });
    fake.state.rpcResults.set("generate_due_invoice_notifications", { data: 2, error: null });

    expect(await runQueryFn(notificationsOptions("org-1", "unread", 25))).toEqual([{ id: "n-1" }]);
    expect(lastRpc()?.args).toEqual({ _org: "org-1", _filter: "unread", _limit: 25, _offset: 0 });
    // Null count from the server reads as zero, never NaN.
    expect(await runQueryFn(unreadNotificationsOptions("org-1"))).toBe(0);
    expect(await markAllNotificationsRead("org-1")).toBe(4);
    expect(await generateDueInvoiceNotifications("org-1")).toBe(2);
  });

  it("clamps notification limits, bounds search, and throttles due generation", async () => {
    expect(clampNotificationsLimit(10_000)).toBe(200);
    expect(clampNotificationsLimit(0)).toBe(1);
    expect(clampNotificationsLimit(Number.NaN)).toBe(200);
    fake.state.rpcResults.set("my_notifications", { data: [], error: null });
    await runQueryFn(notificationsOptions("org-1", "all", 10_000));
    expect(lastRpc()?.args).toMatchObject({ _limit: 200 });

    const long = globalSearchOptions("org-1", `  ${"أ".repeat(500)}  `);
    expect(long.queryKey[2]).toHaveLength(100);

    fake.state.rpcResults.set("generate_due_invoice_notifications", { data: 3, error: null });
    const t0 = 1_800_000_000_000;
    expect(await generateDueInvoiceNotifications("org-throttle", t0)).toBe(3);
    // Remount inside the throttle window: no second RPC.
    const callsBefore = fake.state.rpcCalls.length;
    expect(await generateDueInvoiceNotifications("org-throttle", t0 + 60_000)).toBe(0);
    expect(fake.state.rpcCalls.length).toBe(callsBefore);
    expect(await generateDueInvoiceNotifications("org-throttle", t0 + 6 * 60_000)).toBe(3);
  });

  it("setNotificationState forwards nullable read/archived independently", async () => {
    await setNotificationState("n-1", true, null);
    expect(lastRpc()).toEqual({
      name: "set_notification_state",
      args: { _notification: "n-1", _read: true, _archived: null },
    });
  });

  it("sendBroadcast scopes branch only for branch audience and nulls empty bodies", async () => {
    fake.state.rpcResults.set("send_notification", { data: "n-9", error: null });
    const id = await sendBroadcast("org-1", {
      audience: "organization",
      branchId: "branch-1",
      titleAr: "  إعلان ",
      titleEn: " Notice ",
      bodyAr: " ",
      bodyEn: " Details ",
      severity: "info",
    });
    expect(id).toBe("n-9");
    expect(lastRpc()?.args).toMatchObject({
      _branch: null,
      _title_ar: "إعلان",
      _body_ar: null,
      _body_en: "Details",
      _link_path: null,
    });
    await sendBroadcast("org-1", {
      audience: "branch",
      branchId: "branch-1",
      titleAr: "أ",
      titleEn: "A",
      bodyAr: "",
      bodyEn: "",
      severity: "warning",
    });
    expect(lastRpc()?.args).toMatchObject({ _branch: "branch-1", _severity: "warning" });
  });

  it("global search needs 2+ chars; report nulls an empty branch", async () => {
    expect(globalSearchOptions("org-1", " أ ").enabled).toBe(false);
    expect(globalSearchOptions("org-1", "أحمد").enabled).toBe(true);
    fake.state.rpcResults.set("advanced_report", { data: { rows: [] }, error: null });
    await runQueryFn(advancedReportOptions("org-1", "attendance", "2026-12-01", "2026-12-31", ""));
    expect(lastRpc()?.args).toMatchObject({ _branch: null, _kind: "attendance" });
  });

  it("report export goes through the server export path, not the view RPC", async () => {
    fake.state.rpcResults.set("export_advanced_report", {
      data: { kind: "grades", rows: [] },
      error: null,
    });
    await exportAdvancedReport("org-1", "grades", "2026-12-01", "2026-12-31", "branch-1");
    expect(lastRpc()?.name).toBe("export_advanced_report");
    expect(lastRpc()?.args).toMatchObject({ _branch: "branch-1", _kind: "grades" });
    await exportAdvancedReport("org-1", "grades", "2026-12-01", "2026-12-31", "");
    expect(lastRpc()?.args).toMatchObject({ _branch: null });
  });
});

describe("timetable-api runtime", () => {
  it("saveEntry nulls empty teacher/room/times/note", async () => {
    fake.state.rpcResults.set("save_timetable_entry", { data: "entry-1", error: null });
    const id = await saveEntry("org-1", null, "term-1", {
      sectionId: "sec-1",
      subjectId: "sub-1",
      teacherId: "",
      roomId: "",
      day: 1,
      period: 3,
      startsAt: "",
      endsAt: "",
      note: "  ",
    });
    expect(id).toBe("entry-1");
    expect(lastRpc()?.args).toEqual({
      _org: "org-1",
      _id: null,
      _section: "sec-1",
      _subject: "sub-1",
      _teacher: null,
      _room: null,
      _term: "term-1",
      _day: 1,
      _period: 3,
      _starts: null,
      _ends: null,
      _note: null,
    });
  });

  it("move/remove/room-status map ids; saveRoom parses capacity or nulls it", async () => {
    await moveEntry("entry-1", 2, 4);
    await removeEntry("entry-1");
    await setRoomStatus("room-1", "inactive");
    expect(fake.state.rpcCalls.map((c) => c.name)).toEqual([
      "move_timetable_entry",
      "remove_timetable_entry",
      "set_timetable_room_status",
    ]);
    fake.state.rpcResults.set("save_timetable_room", { data: "room-2", error: null });
    await saveRoom("org-1", null, {
      branchId: "b-1",
      name: " قاعة 1 ",
      code: " R1 ",
      capacity: " 40 ",
    });
    expect(lastRpc()?.args).toMatchObject({ _name: "قاعة 1", _code: "R1", _capacity: 40 });
    await saveRoom("org-1", "room-2", { branchId: "b-1", name: "قاعة", code: "R1", capacity: "" });
    expect(lastRpc()?.args).toMatchObject({ _capacity: null });
  });

  it("entryNote reads null as empty string; entries query is term-gated", async () => {
    fake.state.rpcResults.set("timetable_entry_note", { data: null, error: null });
    expect(await entryNote("entry-1")).toBe("");
    expect(entriesOptions("org-1", "").enabled).toBe(false);
    fake.state.tableRows.set("timetable_entries", [{ id: "entry-1" }]);
    const rows = await runQueryFn<unknown[]>(entriesOptions("org-1", "term-1"));
    expect(rows).toEqual([{ id: "entry-1" }]);
    expect(lastFrom()).toMatchObject({ table: "timetable_entries", op: "select" });
    expect(lastFrom()?.filters).toContainEqual(["academic_term_id", "term-1"]);
    expect(lastFrom()?.select).not.toContain("note");
  });

  it("roomsOptions pages through the builder with an explicit column list", async () => {
    fake.state.tableRows.set("timetable_rooms", [{ id: "room-1" }, { id: "room-2" }]);
    const rows = await runQueryFn<unknown[]>(roomsOptions("org-1"));
    expect(rows).toHaveLength(2);
    expect(lastFrom()?.select).toContain("capacity");
    expect(lastFrom()?.select).not.toBe("*");
  });
});

describe("users-api runtime", () => {
  it("inviteMember lowercases email and nulls role/branch outside their scope", async () => {
    fake.state.rpcResults.set("invite_member", { data: "inv-1", error: null });
    const delivery = await inviteMember("org-1", {
      fullName: "  سارة أحمد ",
      email: " Sara@School.EDU ",
      roleId: "",
      scopeType: "organization",
      branchId: "branch-1",
    });
    // Honest delivery (wave324 vuln 4): membership created, but the app
    // created no Auth account and sent no e-mail.
    expect(delivery).toEqual({
      membershipId: "inv-1",
      authAccount: "not_created_by_app",
      emailDelivery: "not_sent",
    });
    expect(lastRpc()?.args).toEqual({
      _org: "org-1",
      _full_name: "سارة أحمد",
      _email: "sara@school.edu",
      _role_id: null,
      _scope_type: "organization",
      _branch_id: null,
    });
  });

  it("assignRole omits branch/department unless the scope matches, then reads the row back", async () => {
    fake.state.rpcResults.set("assign_user_role", { data: "assign-1", error: null });
    fake.state.tableRows.set("user_roles", [{ id: "assign-1", role_id: "role-1" }]);
    const row = await assignRole({
      orgId: "org-1",
      membershipId: "mem-1",
      roleId: "role-1",
      scopeType: "organization",
      branchId: "branch-1",
      departmentId: "dept-1",
    });
    expect(row).toMatchObject({ id: "assign-1" });
    expect(lastRpc()?.args).toEqual({
      _org: "org-1",
      _membership: "mem-1",
      _role: "role-1",
      _scope_type: "organization",
    });
    await assignRole({
      orgId: "org-1",
      membershipId: "mem-1",
      roleId: "role-1",
      scopeType: "branch",
      branchId: "branch-1",
      departmentId: "dept-1",
    });
    expect(lastRpc()?.args).toMatchObject({ _branch: "branch-1" });
    expect(lastRpc()?.args).not.toHaveProperty("_department");
  });

  it("grant/revoke pairs pick the right RPC by the granted flag", async () => {
    await setBranchAccess({
      orgId: "o",
      membershipId: "m",
      branchId: "b",
      granted: true,
      userId: "u",
    });
    await setBranchAccess({
      orgId: "o",
      membershipId: "m",
      branchId: "b",
      granted: false,
      userId: "u",
    });
    await setDepartmentAccess({
      orgId: "o",
      membershipId: "m",
      departmentId: "d",
      granted: true,
      userId: "u",
    });
    await setDepartmentAccess({
      orgId: "o",
      membershipId: "m",
      departmentId: "d",
      granted: false,
      userId: "u",
    });
    await setRolePermission({ roleId: "r", permissionKey: "grades.view", granted: true });
    await setRolePermission({ roleId: "r", permissionKey: "grades.view", granted: false });
    expect(fake.state.rpcCalls.map((c) => c.name)).toEqual([
      "grant_branch_access",
      "revoke_branch_access",
      "grant_department_access",
      "revoke_department_access",
      "add_role_permission",
      "remove_role_permission",
    ]);
  });

  it("override/role writes omit empty description and branch, and read rows back", async () => {
    fake.state.rpcResults.set("set_permission_override", { data: "ov-1", error: null });
    fake.state.tableRows.set("user_permission_overrides", [{ id: "ov-1" }]);
    await addOverride({
      orgId: "o",
      membershipId: "m",
      permissionKey: "fees.view",
      effect: "deny",
      branchId: null,
      userId: "u",
    });
    expect(lastRpc()?.args).not.toHaveProperty("_branch");

    fake.state.rpcResults.set("create_role", { data: "role-9", error: null });
    fake.state.tableRows.set("roles", [{ id: "role-9", key: "teacher" }]);
    const role = await createRole("org-1", "user-1", {
      key: " Teacher ",
      nameAr: " معلم ",
      nameEn: " Teacher ",
      description: " ",
    });
    expect(role).toMatchObject({ id: "role-9" });
    expect(lastRpc()?.args).toEqual({
      _org: "org-1",
      _key: "teacher",
      _name_ar: "معلم",
      _name_en: "Teacher",
    });
    await updateRole("role-9", {
      key: "teacher",
      nameAr: "معلم",
      nameEn: "Teacher",
      description: " وصف ",
    });
    expect(lastRpc()?.args).toMatchObject({ _description: "وصف" });
  });

  it("status/removal RPCs unwrap backend errors instead of swallowing them", async () => {
    await setMembershipStatus("mem-1", "suspended");
    await removeRoleAssignment("assign-1");
    await removeOverride("ov-1");
    await deleteRole("role-9");
    expect(fake.state.rpcCalls.map((c) => c.name)).toEqual([
      "set_membership_status",
      "remove_user_role",
      "remove_permission_override",
      "delete_role",
    ]);
    fake.state.rpcResults.set("delete_role", { data: null, error: { message: "ROLE_IN_USE" } });
    await expect(deleteRole("role-9")).rejects.toMatchObject({ message: "ROLE_IN_USE" });
  });
});

describe("org-api + platform-api runtime", () => {
  it("updateOrganization normalizes case and nulls empty contact fields", async () => {
    fake.state.tableRows.set("organizations", [{ id: "org-1", name: "مدرسة النور" }]);
    const row = await updateOrganization("org-1", {
      name: " مدرسة النور ",
      nameEn: " ",
      country: " sd ",
      currency: " sdg ",
      locale: "ar",
      timezone: " Africa/Khartoum ",
      contactEmail: " Info@School.EDU ",
      contactPhone: "",
      address: " ",
    });
    expect(row).toMatchObject({ id: "org-1" });
    expect(lastFrom()).toMatchObject({ table: "organizations", op: "update" });
    expect(lastFrom()?.values).toEqual({
      name: "مدرسة النور",
      name_en: null,
      country_code: "SD",
      currency_code: "SDG",
      locale: "ar",
      timezone: "Africa/Khartoum",
      contact_email: "info@school.edu",
      contact_phone: null,
      address: null,
    });
    expect(lastFrom()?.filters).toContainEqual(["id", "org-1"]);
  });

  it("settings/branch/department writes scope by organization and normalize codes", async () => {
    fake.state.tableRows.set("organization_settings", [{ organization_id: "org-1" }]);
    await updateOrganizationSettings("org-1", {
      dateFormat: "yyyy-MM-dd",
      numberFormat: "latn",
      weekStart: 6,
    });
    expect(lastFrom()?.filters).toContainEqual(["organization_id", "org-1"]);

    fake.state.tableRows.set("branches", [{ id: "branch-1" }]);
    await createBranch("org-1", "user-1", {
      name: " فرع أم درمان ",
      code: " omd ",
      address: "",
      phone: "",
      email: " Branch@School.edu ",
      status: "active",
    });
    expect(lastFrom()?.values).toMatchObject({
      organization_id: "org-1",
      created_by: "user-1",
      code: "OMD",
      address: null,
      email: "branch@school.edu",
    });
    await updateBranch("org-1", "branch-1", {
      name: "فرع",
      code: "omd",
      address: "",
      phone: "",
      email: "",
      status: "inactive",
    });
    expect(lastFrom()?.filters).toEqual([
      ["id", "branch-1"],
      ["organization_id", "org-1"],
    ]);

    fake.state.tableRows.set("departments", [{ id: "dept-1" }]);
    await createDepartment("org-1", "user-1", {
      name: " رياضيات ",
      code: " math ",
      branchId: "",
      status: "active",
    });
    expect(lastFrom()?.values).toMatchObject({ code: "MATH", branch_id: null });
  });

  it("createOrganization normalizes slug/country/currency/owner email", async () => {
    fake.state.rpcResults.set("create_organization", { data: "org-9", error: null });
    const id = await createOrganization({
      name: " مدرسة ",
      nameEn: " School ",
      slug: " AlNoor ",
      country: "sd",
      currency: "sdg",
      locale: "ar",
      timezone: " Africa/Khartoum ",
      ownerName: " حازم ",
      ownerEmail: " Owner@School.edu ",
      planId: "plan-1",
      periodMonths: 12,
    });
    expect(id).toBe("org-9");
    expect(lastRpc()?.args).toMatchObject({
      _slug: "alnoor",
      _country: "SD",
      _currency: "SDG",
      _owner_email: "owner@school.edu",
    });
  });

  it("assignSubscription omits unset limits so plan defaults apply", async () => {
    fake.state.rpcResults.set("platform_assign_subscription", { data: "sub-1", error: null });
    await assignSubscription({
      orgId: "org-1",
      planId: "plan-1",
      status: "active",
      periodEnd: "2027-12-31",
      maxBranches: null,
      maxUsers: 50,
    });
    expect(lastRpc()?.args).toEqual({
      _org: "org-1",
      _plan_id: "plan-1",
      _status: "active",
      _period_end: "2027-12-31",
      _max_users: 50,
    });
    await setOrganizationStatus("org-1", "suspended");
    expect(lastRpc()).toEqual({
      name: "platform_set_organization_status",
      args: { _org: "org-1", _status: "suspended" },
    });
  });
});

describe("phase5-api + school-api runtime", () => {
  it("identifier RPCs omit unset scope args and trim manual identifiers", async () => {
    fake.state.rpcResults.set("generate_identifier", { data: "STU-001", error: null });
    expect(await generateIdentifier({ schemeId: "scheme-1", personId: "person-1" })).toBe(
      "STU-001",
    );
    expect(lastRpc()?.args).toEqual({ _scheme: "scheme-1", _person: "person-1" });

    fake.state.rpcResults.set("assign_manual_identifier", { data: "STU-002", error: null });
    await assignManualIdentifier({
      schemeId: "scheme-1",
      identifier: " STU-002 ",
      branchId: "b-1",
    });
    expect(lastRpc()?.args).toEqual({
      _scheme: "scheme-1",
      _identifier: "STU-002",
      _branch: "b-1",
    });

    // school-api's issueIdentifier always sends explicit nulls instead.
    await issueIdentifier("scheme-1", null, "person-1");
    expect(lastRpc()?.args).toEqual({
      _scheme: "scheme-1",
      _branch: null,
      _department: null,
      _person: "person-1",
    });
  });

  it("createRegistrationCode defaults the purpose and omits an absent person", async () => {
    fake.state.tableRows.set("registration_codes", [{ id: "code-1" }]);
    await createRegistrationCode("org-1", "user-1", { purpose: " ", expiresAt: "2027-01-31" });
    expect(lastFrom()?.values).toEqual({
      organization_id: "org-1",
      purpose: "enrollment",
      expires_at: "2027-01-31",
      created_by: "user-1",
    });
  });

  it("createStudent/createStaff null empty optionals and lowercase emails", async () => {
    fake.state.rpcResults.set("create_student", { data: "student-1", error: null });
    await createStudent("org-1", {
      fullName: " أحمد محمد ",
      fullNameEn: "",
      branchId: "branch-1",
      gender: "",
      dateOfBirth: "",
      nationalId: "",
      phone: "",
      previousSchool: "",
      guardianName: " محمد ",
      guardianPhone: "",
      guardianEmail: " Guardian@Mail.edu ",
      relationship: "father",
      schemeId: "",
    });
    expect(lastRpc()?.args).toMatchObject({
      _full_name: "أحمد محمد",
      _full_name_en: null,
      _gender: null,
      _date_of_birth: null,
      _guardian_email: "guardian@mail.edu",
      _scheme: null,
    });

    fake.state.rpcResults.set("create_staff_member", { data: "staff-1", error: null });
    await createStaff("org-1", {
      fullName: " خالد ",
      fullNameEn: "",
      branchId: "",
      departmentId: "",
      staffType: "teacher",
      gender: "",
      phone: "",
      email: " Khaled@School.edu ",
      hireDate: "",
      qualification: "",
      specialization: "",
      schemeId: "",
    });
    expect(lastRpc()?.args).toMatchObject({
      _branch: null,
      _department: null,
      _position: null,
      _email: "khaled@school.edu",
      _hire_date: null,
    });
  });

  it("createEnrollment inserts scoped values with null term/section when unset", async () => {
    fake.state.tableRows.set("enrollments", [{ id: "enroll-1" }]);
    const row = await createEnrollment("org-1", "user-1", "branch-1", {
      studentId: "student-1",
      academicYearId: "year-1",
      academicTermId: "",
      classSectionId: "",
      status: "active",
      notes: " ",
    });
    expect(row).toMatchObject({ id: "enroll-1" });
    expect(lastFrom()).toMatchObject({ table: "enrollments", op: "insert" });
    expect(lastFrom()?.values).toMatchObject({
      organization_id: "org-1",
      branch_id: "branch-1",
      academic_term_id: null,
      class_section_id: null,
      notes: null,
    });
  });

  it("builder errors surface through unwrap on table writes", async () => {
    fake.state.tableError = { message: "FORBIDDEN" };
    await expect(
      createBranch("org-1", "user-1", {
        name: "فرع",
        code: "B1",
        address: "",
        phone: "",
        email: "",
        status: "active",
      }),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
  });
});

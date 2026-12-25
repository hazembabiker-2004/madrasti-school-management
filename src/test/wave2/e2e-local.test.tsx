// Wave-2 local E2E (no live browser, no network): the real login page and
// the real finance/attendance API modules driven end-to-end against an
// in-memory fake of the Supabase client / phase-db bridge. This exercises
// the same code paths a browser session would — form validation, sign-in,
// invitation claiming, navigation, RPC argument mapping, error unwrapping
// and multi-step money/attendance flows — without contacting any server.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/lib/i18n";
import { ar } from "@/locales/ar";
import { Route } from "@/routes/login";
import {
  cancelInvoice,
  createInvoice,
  financeSummaryOptions,
  issueInvoice,
  recordPayment,
  saveFeeItem,
  voidPayment,
} from "@/lib/finance-api";
import {
  approveSession,
  closeSession,
  correctRecord,
  openSession,
  saveMarks,
  summaryOptions,
} from "@/lib/attendance-api";

const fake = vi.hoisted(() => {
  type RpcResult = { data: unknown; error: { message: string; code?: string } | null };
  const state = {
    signIn: vi.fn(),
    navigate: vi.fn(async () => undefined),
    rpcCalls: [] as { name: string; args: Record<string, unknown> | undefined }[],
    feeItems: new Map<string, Record<string, unknown>>(),
    invoices: new Map<string, { total: number; paid: number; status: string }>(),
    payments: new Map<string, { invoice: string; amount: number; voided: boolean }>(),
    sessions: new Map<string, { status: string; marks: Map<string, string> }>(),
    seq: 0,
  };

  function rpc(name: string, args?: Record<string, unknown>) {
    state.rpcCalls.push({ name, args });
    // Set-returning RPCs chain .order().range(); wrap the promise below.
    const wrap = (pending: Promise<RpcResult>) => {
      let range: [number, number] | undefined;
      const builder: Record<string, unknown> = {};
      builder["order"] = () => builder;
      builder["range"] = (from: number, to: number) => {
        range = [from, to];
        return builder;
      };
      builder["then"] = (
        onFulfilled: (value: RpcResult) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) =>
        pending
          .then((result) =>
            range && Array.isArray(result.data)
              ? { data: result.data.slice(range[0], range[1] + 1), error: result.error }
              : result,
          )
          .then(onFulfilled, onRejected);
      return builder;
    };
    return wrap(rpcResult(name, args));
  }

  function rpcResult(name: string, args?: Record<string, unknown>): Promise<RpcResult> {
    const ok = (data: unknown): Promise<RpcResult> => Promise.resolve({ data, error: null });
    const fail = (message: string): Promise<RpcResult> =>
      Promise.resolve({ data: null, error: { message } });
    const a = args ?? {};
    switch (name) {
      case "accept_invitations":
        return ok(1);
      case "save_fee_item": {
        const id = (a["_id"] as string | null) ?? `fee-${++state.seq}`;
        state.feeItems.set(id, { ...a });
        return ok(id);
      }
      case "create_student_invoice": {
        const lines = a["_lines"] as { quantity: number; unit_amount: number | null }[];
        const total = lines.reduce((sum, l) => sum + l.quantity * (l.unit_amount ?? 0), 0);
        const id = `inv-${++state.seq}`;
        state.invoices.set(id, { total, paid: 0, status: a["_issue"] ? "issued" : "draft" });
        return ok(id);
      }
      case "issue_student_invoice": {
        const invoice = state.invoices.get(a["_invoice"] as string);
        if (!invoice) return fail("INVOICE_NOT_FOUND");
        invoice.status = "issued";
        return ok(null);
      }
      case "cancel_student_invoice": {
        if (!String(a["_reason"] ?? "").trim()) return fail("REASON_REQUIRED");
        const invoice = state.invoices.get(a["_invoice"] as string);
        if (!invoice) return fail("INVOICE_NOT_FOUND");
        invoice.status = "cancelled";
        return ok(null);
      }
      case "record_student_payment": {
        const invoice = state.invoices.get(a["_invoice"] as string);
        if (!invoice || invoice.status !== "issued") return fail("INVOICE_NOT_ISSUED");
        const id = `pay-${++state.seq}`;
        state.payments.set(id, {
          invoice: a["_invoice"] as string,
          amount: a["_amount"] as number,
          voided: false,
        });
        invoice.paid += a["_amount"] as number;
        return ok(id);
      }
      case "void_student_payment": {
        if (!String(a["_reason"] ?? "").trim()) return fail("REASON_REQUIRED");
        const payment = state.payments.get(a["_payment"] as string);
        if (!payment) return fail("PAYMENT_NOT_FOUND");
        payment.voided = true;
        const invoice = state.invoices.get(payment.invoice);
        if (invoice) invoice.paid -= payment.amount;
        return ok(null);
      }
      case "finance_summary": {
        let billed = 0;
        let collected = 0;
        for (const invoice of state.invoices.values()) {
          if (invoice.status === "cancelled") continue;
          billed += invoice.total;
          collected += invoice.paid;
        }
        return ok({ billed, collected, outstanding: billed - collected });
      }
      case "open_attendance_session": {
        const id = `ses-${++state.seq}`;
        state.sessions.set(id, { status: "open", marks: new Map() });
        return ok(id);
      }
      case "save_attendance": {
        const session = state.sessions.get(a["_session"] as string);
        if (!session || session.status !== "open") return fail("SESSION_NOT_OPEN");
        const marks = a["_marks"] as { student_id: string; status: string }[];
        for (const mark of marks) session.marks.set(mark.student_id, mark.status);
        return ok(marks.length);
      }
      case "close_attendance_session":
      case "approve_attendance_session": {
        const session = state.sessions.get(a["_session"] as string);
        if (!session) return fail("SESSION_NOT_FOUND");
        session.status = name.startsWith("close") ? "closed" : "approved";
        return ok(null);
      }
      case "correct_attendance_record":
        return ok("corr-1");
      case "attendance_summary": {
        const rows: { student_id: string; present_count: number; absent_count: number }[] = [];
        for (const session of state.sessions.values()) {
          for (const [student, status] of session.marks) {
            rows.push({
              student_id: student,
              present_count: status === "present" ? 1 : 0,
              absent_count: status === "absent" ? 1 : 0,
            });
          }
        }
        return ok(rows);
      }
      default:
        return fail(`UNEXPECTED_RPC ${name}`);
    }
  }

  return { state, rpc };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { signInWithPassword: fake.state.signIn },
    rpc: fake.rpc,
  },
}));
vi.mock("@/lib/phase-db", () => ({ db: { rpc: fake.rpc, from: vi.fn() } }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  useNavigate: () => fake.state.navigate,
  Link: ({ to, children, ...props }: { to: string; children?: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

// The router mock above returns { options } verbatim; read the component
// back through a runtime check instead of casting the route.
function loginComponent(route: { options?: unknown }): ComponentType {
  const options = route.options;
  if (
    typeof options === "object" &&
    options !== null &&
    "component" in options &&
    typeof options.component === "function"
  )
    return options.component as ComponentType;
  throw new Error("login route has no component");
}

const LoginPage = loginComponent(Route);

function renderLogin() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["ctx"], { user_id: "previous-user" });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <LoginPage />
      </QueryClientProvider>,
    ),
  };
}

/** Invoke a queryOptions queryFn the way React Query would, minus the cache. */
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

function fillLogin(email: string, password: string) {
  fireEvent.change(screen.getByLabelText(ar.auth.email), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(ar.auth.password), { target: { value: password } });
}

// Wrap language switches in act(...): i18next emits `languageChanged` even
// when unchanged, and still-mounted subscribers re-render on it outside
// act(...) otherwise (React warning). Same pattern as components.test.tsx.
const setLanguage = async (lng: "ar" | "en") => {
  await act(async () => {
    await i18n.changeLanguage(lng);
  });
};

beforeEach(async () => {
  await setLanguage("ar");
  fake.state.rpcCalls = [];
  fake.state.feeItems.clear();
  fake.state.invoices.clear();
  fake.state.payments.clear();
  fake.state.sessions.clear();
  fake.state.seq = 0;
  // Reset, never reassign: the mocked modules captured these references.
  fake.state.signIn.mockReset();
  fake.state.navigate.mockReset();
  fake.state.navigate.mockResolvedValue(undefined);
  localStorage.clear();
});

describe("local E2E: login page", () => {
  it("blocks an invalid submit with field errors and never calls sign-in", async () => {
    renderLogin();
    fillLogin("not-an-email", "123");
    fireEvent.click(screen.getByRole("button", { name: ar.auth.signIn }));
    expect(await screen.findByText(ar.auth.invalidEmail)).toBeInTheDocument();
    expect(screen.getByText(ar.auth.shortPassword)).toBeInTheDocument();
    expect(screen.getByLabelText(ar.auth.email)).toHaveAttribute("aria-invalid", "true");
    expect(fake.state.signIn).not.toHaveBeenCalled();
    expect(fake.state.navigate).not.toHaveBeenCalled();
  });

  it("signs in without auto-accepting invitations, clears cache and navigates home", async () => {
    fake.state.signIn.mockResolvedValue({
      data: { user: { id: "user-1", email_confirmed_at: "2026-12-01T00:00:00Z" } },
      error: null,
    });
    const { queryClient } = renderLogin();
    fillLogin("  Head@School.edu ", "correct-horse");
    fireEvent.click(screen.getByRole("button", { name: ar.auth.signIn }));

    await waitFor(() =>
      expect(fake.state.navigate).toHaveBeenCalledWith({ to: "/", replace: true }),
    );
    expect(fake.state.signIn).toHaveBeenCalledWith({
      email: "Head@School.edu",
      password: "correct-horse",
    });
    // Wave324 vuln 7: sign-in never claims invitations automatically;
    // consent is explicit per organization on the dashboard.
    expect(fake.state.rpcCalls).toEqual([]);
    // Previous account's cached context must not survive into this session.
    expect(queryClient.getQueryData(["ctx"])).toBeUndefined();
  });

  it("does not claim invitations for an unconfirmed email either and still signs in", async () => {
    fake.state.signIn.mockResolvedValue({
      data: { user: { id: "user-2", email_confirmed_at: null } },
      error: null,
    });
    renderLogin();
    fillLogin("head@school.edu", "correct-horse");
    fireEvent.click(screen.getByRole("button", { name: ar.auth.signIn }));
    await waitFor(() => expect(fake.state.navigate).toHaveBeenCalled());
    expect(fake.state.rpcCalls).toEqual([]);
  });

  it("shows the mapped Arabic error and stays put on bad credentials", async () => {
    fake.state.signIn.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid login credentials" },
    });
    renderLogin();
    fillLogin("head@school.edu", "wrong-password");
    fireEvent.click(screen.getByRole("button", { name: ar.auth.signIn }));
    expect(await screen.findByText(ar.errors.badLogin)).toBeInTheDocument();
    expect(fake.state.navigate).not.toHaveBeenCalled();
    // Form is usable again after the failure.
    expect(screen.getByRole("button", { name: ar.auth.signIn })).not.toBeDisabled();
  });

  it("toggles password visibility and switches language/direction", async () => {
    renderLogin();
    const password = screen.getByLabelText(ar.auth.password);
    expect(password).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: ar.auth.showPassword }));
    expect(password).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: ar.auth.hidePassword }));
    expect(password).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: ar.common.language }));
    await waitFor(() => expect(document.documentElement.dir).toBe("ltr"));
    expect(localStorage.getItem("madrasti.lang")).toBe("en");
  });
});

describe("local E2E: finance flow through the real API module", () => {
  it("fee item -> invoice -> issue -> payment -> summary, with mapped RPC args", async () => {
    const feeId = await saveFeeItem("org-1", null, {
      branchId: "",
      gradeLevelId: "grade-1",
      yearId: "year-1",
      name: "  رسوم الفصل الأول ",
      code: " T1 ",
      category: "tuition",
      amount: "2500.50",
    });
    expect(fake.state.rpcCalls.at(-1)).toEqual({
      name: "save_fee_item",
      args: {
        _org: "org-1",
        _id: null,
        _branch: null,
        _grade_level: "grade-1",
        _year: "year-1",
        _name: "رسوم الفصل الأول",
        _code: "T1",
        _category: "tuition",
        _amount: 2500.5,
      },
    });

    const invoiceId = await createInvoice("org-1", {
      studentId: "student-1",
      yearId: "year-1",
      termId: "",
      lines: [{ feeItemId: feeId, description: " ", quantity: "2", unitAmount: "2500.50" }],
      installments: 3,
      firstDue: "2027-01-15",
      intervalMonths: 1,
      issue: false,
      notes: "  ",
      idempotencyKey: "attempt-1",
    });
    expect(fake.state.rpcCalls.at(-1)?.args).toMatchObject({
      _term: null,
      _notes: null,
      _idempotency_key: "attempt-1",
      _lines: [{ fee_item_id: feeId, description: null, quantity: 2, unit_amount: 2500.5 }],
    });

    // Paying a draft invoice is rejected by the (fake) backend and unwrapped.
    await expect(
      recordPayment(invoiceId, {
        amount: "1000",
        method: "cash",
        reference: "",
        receivedOn: "2027-01-15",
        idempotencyKey: "pay-early",
      }),
    ).rejects.toMatchObject({ message: "INVOICE_NOT_ISSUED" });

    await issueInvoice(invoiceId);
    const paymentId = await recordPayment(invoiceId, {
      amount: "1000",
      method: "cash",
      reference: "  RCPT-9 ",
      receivedOn: "2027-01-15",
      idempotencyKey: "pay-1",
    });
    expect(fake.state.rpcCalls.at(-1)?.args).toMatchObject({
      _amount: 1000,
      _reference: "RCPT-9",
      _idempotency_key: "pay-1",
    });

    const summary = await runQueryFn(financeSummaryOptions("org-1", ""));
    expect(summary).toEqual({ billed: 5001, collected: 1000, outstanding: 4001 });
    expect(fake.state.rpcCalls.at(-1)).toEqual({
      name: "finance_summary",
      args: { _org: "org-1", _year: null },
    });

    // Voiding needs a reason; with one, the money comes back out.
    await expect(voidPayment(paymentId, "   ")).rejects.toMatchObject({
      message: "REASON_REQUIRED",
    });
    await voidPayment(paymentId, "خطأ في المبلغ");
    expect(fake.state.invoices.get(invoiceId)?.paid).toBe(0);

    await expect(cancelInvoice(invoiceId, "")).rejects.toMatchObject({
      message: "REASON_REQUIRED",
    });
    await cancelInvoice(invoiceId, "انسحاب الطالب");
    expect(fake.state.invoices.get(invoiceId)?.status).toBe("cancelled");

    expect(fake.state.rpcCalls.map((c) => c.name)).toEqual([
      "save_fee_item",
      "create_student_invoice",
      "record_student_payment",
      "issue_student_invoice",
      "record_student_payment",
      "finance_summary",
      "void_student_payment",
      "void_student_payment",
      "cancel_student_invoice",
      "cancel_student_invoice",
    ]);
  });
});

describe("local E2E: attendance flow through the real API module", () => {
  it("open -> save marks (late minutes only for late) -> close -> approve -> summary", async () => {
    const sessionId = await openSession({
      orgId: "org-1",
      sectionId: "section-1",
      date: "2026-12-24",
      type: "daily",
      period: null,
      subjectId: "",
      teacherId: "teacher-1",
    });
    expect(fake.state.rpcCalls.at(-1)?.args).toMatchObject({
      _subject: null,
      _teacher: "teacher-1",
      _period: null,
    });

    const saved = await saveMarks(sessionId, [
      { studentId: "s-1", status: "present", minutesLate: "15", note: " " },
      { studentId: "s-2", status: "late", minutesLate: "12", note: "ازدحام" },
      { studentId: "s-3", status: "absent", minutesLate: "", note: "" },
    ]);
    expect(saved).toBe(3);
    expect(fake.state.rpcCalls.at(-1)?.args).toEqual({
      _session: sessionId,
      _marks: [
        { student_id: "s-1", status: "present", minutes_late: null, note: null },
        { student_id: "s-2", status: "late", minutes_late: 12, note: "ازدحام" },
        { student_id: "s-3", status: "absent", minutes_late: null, note: null },
      ],
    });

    await closeSession(sessionId);
    // A closed session refuses further marks.
    await expect(
      saveMarks(sessionId, [{ studentId: "s-1", status: "absent", minutesLate: "", note: "" }]),
    ).rejects.toMatchObject({ message: "SESSION_NOT_OPEN" });
    await approveSession(sessionId);
    expect(fake.state.sessions.get(sessionId)?.status).toBe("approved");

    const rows = await runQueryFn<unknown[]>(
      summaryOptions("org-1", {
        from: "2026-12-01",
        to: "2026-12-31",
        branchId: "all",
        sectionId: "all",
      }),
    );
    expect(fake.state.rpcCalls.at(-1)?.args).toMatchObject({ _branch: null, _section: null });
    expect(rows).toContainEqual({ student_id: "s-1", present_count: 1, absent_count: 0 });
    expect(rows).toContainEqual({ student_id: "s-3", present_count: 0, absent_count: 1 });

    const correction = await correctRecord({
      recordId: "rec-1",
      status: "late",
      reason: " وصل متأخراً ",
      minutesLate: "5",
      note: " ",
    });
    expect(correction).toBe("corr-1");
    expect(fake.state.rpcCalls.at(-1)?.args).toMatchObject({
      _reason: "وصل متأخراً",
      _minutes: 5,
      _note: "",
    });
  });
});

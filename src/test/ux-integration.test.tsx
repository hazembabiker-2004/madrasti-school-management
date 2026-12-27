// UX comfort integration (wave-uiux-20261227): preferences applied at
// boot and from the settings dialog, forgiving Arabic search in the
// client lists and global-search re-ranking, shell undo toast,
// Daftar contextual help, and form drafts (hook + invoice dialog).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DaftarHelpBanner, DaftarHelpButton } from "@/components/app/DaftarHelp";
import { DraftRestoreBanner, DraftSavedNote } from "@/components/app/DraftBanner";
import { UndoToast } from "@/components/app/UndoToast";
import { offerUndo, runWithUndo, undoManager } from "@/components/app/undo-store";
import { useFormDraft } from "@/components/app/use-form-draft";
import { UxComfortButton } from "@/components/app/UxComfort";
import { InvoiceDialog } from "@/components/org/fees/invoices";
import type { Ctx as FeesCtx } from "@/components/org/fees/helpers";
import i18n from "@/lib/i18n";
import { setOfflineUser } from "@/lib/offline";
import { createMemoryStore, type KeyValueStore } from "@/lib/offline-core";
import { filterBranches } from "@/lib/org";
import { filterOrganizations } from "@/lib/platform";
import { usePrefs } from "@/lib/prefs";
import { filterRows } from "@/lib/school";
import { rerankSearchHits } from "@/lib/search-rerank";
import { filterMembers } from "@/lib/users";
import { daftarScreenKey, recordDaftarError } from "@/lib/ux/daftar-help";
import { listDrafts } from "@/lib/ux/drafts";
import type { SearchHit } from "@/lib/notifications";

beforeEach(async () => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-ux-font-size");
  document.documentElement.removeAttribute("data-ux-simple");
  document.documentElement.removeAttribute("data-ux-contrast");
  document.documentElement.style.fontSize = "";
  document.documentElement.style.colorScheme = "";
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
});

afterEach(async () => {
  await undoManager().dismiss();
  setOfflineUser(null);
  vi.useRealTimers();
});

describe("reading comfort preferences", () => {
  it("applies saved preferences at boot hydrate", () => {
    localStorage.setItem(
      "madrasti.ux.v1",
      JSON.stringify({ v: 1, fontSize: "xlarge", simpleMode: true, sunContrast: true }),
    );
    act(() => {
      usePrefs.getState().hydrate();
    });
    const root = document.documentElement;
    expect(root.dataset["uxFontSize"]).toBe("xlarge");
    expect(root.dataset["uxSimple"]).toBe("true");
    expect(root.dataset["uxContrast"]).toBe("sun");
    expect(root.style.fontSize).toBe("130%");
  });

  it("named settings dialog changes font, simple mode and sun contrast at once", () => {
    render(<UxComfortButton />);
    fireEvent.click(screen.getByRole("button", { name: "راحة القراءة" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "خط كبير" }));
    expect(document.documentElement.dataset["uxFontSize"]).toBe("large");
    expect(document.documentElement.style.fontSize).toBe("115%");
    fireEvent.click(screen.getByRole("switch", { name: "الوضع المبسط" }));
    expect(document.documentElement.dataset["uxSimple"]).toBe("true");
    fireEvent.click(screen.getByRole("switch", { name: "تباين الشمس" }));
    expect(document.documentElement.dataset["uxContrast"]).toBe("sun");
    expect(document.documentElement.style.colorScheme).toBe("light");
    const saved = JSON.parse(localStorage.getItem("madrasti.ux.v1") ?? "{}") as Record<
      string,
      unknown
    >;
    expect(saved).toMatchObject({ fontSize: "large", simpleMode: true, sunContrast: true });
    fireEvent.click(screen.getByRole("button", { name: "خط أكبر" }));
    expect(document.documentElement.style.fontSize).toBe("130%");
  });

  it("settings names are explicit in English too", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    render(<UxComfortButton />);
    fireEvent.click(screen.getByRole("button", { name: "Reading comfort" }));
    expect(screen.getByRole("button", { name: "Normal font" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Large font" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Extra-large font" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Simple mode" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Sun contrast" })).toBeInTheDocument();
  });
});

describe("forgiving Arabic search in client lists", () => {
  it("احمد finds أحمد and فاطمه finds فاطمة in row lists, ranked", () => {
    const rows = [
      { id: "1", status: "active", name: "أحمد محمد علي" },
      { id: "2", status: "active", name: "أحمد" },
      { id: "3", status: "archived", name: "أحمد خالد" },
      { id: "4", status: "active", name: "فاطمة الزهراء" },
    ];
    expect(filterRows(rows, "احمد", "active", (r) => [r.name]).map((r) => r.id)).toEqual([
      "2",
      "1",
    ]);
    expect(filterRows(rows, "فاطمه", "all", (r) => [r.name]).map((r) => r.id)).toEqual(["4"]);
    expect(filterRows(rows, "", "all", (r) => [r.name]).map((r) => r.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
  });

  it("branches, members and organizations share the same forgiving match", () => {
    const branches = [
      { id: "b1", name: "فرع الإسكندرية", code: "ALX", status: "active", email: null, phone: null },
      { id: "b2", name: "فرع أم درمان", code: "OMD", status: "active", email: null, phone: null },
    ];
    expect(filterBranches(branches, "الاسكندريه", "all").map((b) => b.id)).toEqual(["b1"]);
    const members = [
      {
        id: "m1",
        name: "إبراهيم حسن",
        invite_email: "ibrahim@school.edu",
        status: "active",
        user_id: "u1",
        roles: [],
      },
      {
        id: "m2",
        name: "سارة عمر",
        invite_email: "sara@school.edu",
        status: "active",
        user_id: "u2",
        roles: [],
      },
    ];
    expect(filterMembers(members, "ابراهيم", "all").map((m) => m.id)).toEqual(["m1"]);
    const orgs = [
      {
        id: "o1",
        name: "مدرسة النور الأهلية",
        name_en: "Alnoor School",
        slug: "alnoor",
        status: "active",
        contact_email: null,
        created_at: "2026-01-01",
      },
      {
        id: "o2",
        name: "مدرسة السلام",
        name_en: null,
        slug: "alsalam",
        status: "active",
        contact_email: null,
        created_at: "2026-01-02",
      },
    ];
    expect(filterOrganizations(orgs, "النور الاهليه", "all", "name_asc").map((o) => o.id)).toEqual([
      "o1",
    ]);
  });

  it("global search re-ranks forgivingly and never drops a server hit", () => {
    const hit = (patch: Partial<SearchHit>): SearchHit => ({
      kind: "student",
      id: "s1",
      organization_id: "org",
      branch_id: null,
      title: "طالب",
      subtitle: "",
      link_path: "/org/students",
      ...patch,
    });
    const ranked = rerankSearchHits(
      [
        hit({ id: "literal", title: "احمدية" }),
        hit({ id: "exact", title: "أحمد" }),
        hit({ id: "server-only", title: "XYZ-123" }),
      ],
      "احمد",
    );
    expect(ranked[0]?.id).toBe("exact");
    expect(ranked.map((h) => h.id)).toContain("server-only");
    expect(ranked).toHaveLength(3);
  });
});

describe("shell undo toast", () => {
  it("announces with role=status and a named text button that reverses", async () => {
    const undo = vi.fn();
    render(<UndoToast />);
    act(() => {
      offerUndo({ label: "تمت أرشفة أحمد", actionLabel: "تراجع", undo });
    });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("تمت أرشفة أحمد");
    fireEvent.click(screen.getByRole("button", { name: "تراجع" }));
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("runWithUndo runs first, offers after success, reverses on undo", async () => {
    const calls: string[] = [];
    render(<UndoToast />);
    await act(async () => {
      await runWithUndo({
        label: "تمت أرشفة بند الرسوم",
        actionLabel: "تراجع",
        run: async () => {
          calls.push("archive");
        },
        reverse: async () => {
          calls.push("restore");
        },
        onDone: () => {
          calls.push("refresh");
        },
      });
    });
    expect(calls).toEqual(["archive", "refresh"]);
    fireEvent.click(screen.getByRole("button", { name: "تراجع" }));
    await waitFor(() => expect(calls).toEqual(["archive", "refresh", "restore", "refresh"]));
  });
});

describe("Daftar contextual help", () => {
  it("maps pathnames to screens", () => {
    expect(daftarScreenKey("/org/grades")).toBe("grades");
    expect(daftarScreenKey("/org/fees")).toBe("fees");
    expect(daftarScreenKey("/org")).toBe("orgHome");
    expect(daftarScreenKey("/dashboard")).toBe("dashboard");
    expect(daftarScreenKey("/platform/organizations")).toBe("platform");
  });

  it("first visit banner closes and does not nag again", () => {
    const first = render(<DaftarHelpBanner pathname="/org/grades" />);
    expect(screen.getByText(/أول مرة هنا/)).toBeInTheDocument();
    expect(screen.getByText(/الدرجات والنتائج|أدخل درجات/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "فهمت، لا تُظهرها هنا مرة أخرى" }));
    expect(screen.queryByText(/أول مرة هنا/)).not.toBeInTheDocument();
    first.unmount();
    render(<DaftarHelpBanner pathname="/org/grades" />);
    expect(screen.queryByText(/أول مرة هنا/)).not.toBeInTheDocument();
  });

  it("repeated screen error earns the explanation banner once", () => {
    expect(recordDaftarError("/org/fees", 10_000)).toBe(1);
    // Same stumble burst counts once.
    expect(recordDaftarError("/org/fees", 10_500)).toBe(1);
    expect(recordDaftarError("/org/fees", 20_000)).toBe(2);
    render(<DaftarHelpBanner pathname="/org/fees" />);
    expect(screen.getByText(/تعثرت أكثر من مرة/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "فهمت، لا تُظهرها هنا مرة أخرى" }));
    expect(screen.queryByText(/تعثرت أكثر من مرة/)).not.toBeInTheDocument();
  });

  it("help dialog content is per screen and per role", () => {
    render(<DaftarHelpButton pathname="/org/attendance" role="teacher" />);
    fireEvent.click(screen.getByRole("button", { name: "مساعدة دفتر" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("الحضور والغياب");
    expect(screen.getByRole("dialog")).toHaveTextContent("بصفتك معلماً");
    expect(screen.getByRole("dialog")).toHaveTextContent("الخطوة التالية");
  });
});

type TextDraft = { text: string };
const isTextDraft = (data: unknown): data is TextDraft =>
  typeof data === "object" && data !== null && typeof (data as TextDraft).text === "string";

function DraftHarness({ store, scope }: { store: KeyValueStore; scope: string }) {
  const [value, setValue] = useState("");
  const draft = useFormDraft<TextDraft>({
    identity: { userId: "u1", orgId: "o1" },
    scope,
    value: { text: value },
    dirty: value !== "",
    validate: isTextDraft,
    onRestore: (data) => setValue(data.text),
    store,
    delayMs: 5,
  });
  return (
    <div>
      <DraftRestoreBanner draft={draft} />
      <DraftSavedNote draft={draft} />
      <input aria-label="قيمة" value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="button" onClick={draft.clearDraft}>
        إرسال ناجح
      </button>
    </div>
  );
}

describe("form drafts", () => {
  it("autosaves, announces restore on return, deletes after successful submit", async () => {
    const store = createMemoryStore();
    const first = render(<DraftHarness store={store} scope="grades:a1" />);
    fireEvent.change(screen.getByLabelText("قيمة"), { target: { value: "درجات الفصل" } });
    await screen.findByText(/حُفظت مسودة على هذا الجهاز/);
    expect(listDrafts(store, { userId: "u1", orgId: "o1" })).toHaveLength(1);
    // Another identity on the same device sees nothing.
    expect(listDrafts(store, { userId: "u2", orgId: "o1" })).toEqual([]);
    first.unmount();

    render(<DraftHarness store={store} scope="grades:a1" />);
    expect(await screen.findByText("وجدنا مسودة محفوظة على هذا الجهاز")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إكمال المسودة" }));
    expect(screen.getByLabelText("قيمة")).toHaveValue("درجات الفصل");
    fireEvent.click(screen.getByRole("button", { name: "إرسال ناجح" }));
    expect(listDrafts(store, { userId: "u1", orgId: "o1" })).toEqual([]);
  });

  it("discarding the restore banner deletes the draft", async () => {
    const store = createMemoryStore();
    const first = render(<DraftHarness store={store} scope="fees:invoice:y1" />);
    fireEvent.change(screen.getByLabelText("قيمة"), { target: { value: "فاتورة" } });
    await screen.findByText(/حُفظت مسودة على هذا الجهاز/);
    first.unmount();
    render(<DraftHarness store={store} scope="fees:invoice:y1" />);
    fireEvent.click(await screen.findByRole("button", { name: "حذف المسودة" }));
    expect(listDrafts(store, { userId: "u1", orgId: "o1" })).toEqual([]);
    expect(screen.getByLabelText("قيمة")).toHaveValue("");
  });

  it("invoice dialog autosaves and offers its draft back on reopen", async () => {
    setOfflineUser("fees-user");
    const ctx: FeesCtx = {
      orgId: "org-1",
      userId: "fees-user",
      orgName: "مدرسة النور",
      yearName: "2026",
      currency: "SDG",
      locale: "ar",
      today: "2026-12-27",
      studentName: new Map(),
      branchName: new Map(),
      canManage: true,
      canInvoice: true,
      canCollect: true,
      canCorrect: true,
      invalidate: () => undefined,
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderDialog = () =>
      render(
        <QueryClientProvider client={client}>
          <InvoiceDialog
            ctx={ctx}
            yearId="year-1"
            students={[]}
            terms={[]}
            feeItems={[]}
            discounts={[]}
            onClose={() => undefined}
          />
        </QueryClientProvider>,
      );
    const first = renderDialog();
    fireEvent.change(screen.getByLabelText("ملاحظات"), {
      target: { value: "قسط الفصل الأول" },
    });
    await screen.findByText(/حُفظت مسودة على هذا الجهاز/, undefined, { timeout: 3_000 });
    first.unmount();

    renderDialog();
    expect(
      await screen.findByText("وجدنا مسودة محفوظة على هذا الجهاز", undefined, {
        timeout: 3_000,
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إكمال المسودة" }));
    expect(screen.getByLabelText("ملاحظات")).toHaveValue("قسط الفصل الأول");
    // afterEach signs the user out, which purges the shared draft store.
  });
});

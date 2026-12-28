// «لي/أبنائي» section rendering (UI/UX wave 2026-12-27): honest
// not-linked state for a family account with no readable record,
// real child cards for a linked guardian, unavailable-vs-empty per
// card, nothing for staff, and at most one primary action.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/lib/i18n";
import type { SelfIdentity } from "@/lib/self-record";
import type { SelfStudentCard } from "@/lib/self-record-api";

const fixture = vi.hoisted(() => ({
  perms: [] as string[],
  identity: null as SelfIdentity | null,
  cards: [] as SelfStudentCard[],
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/session", () => ({
  useOrgPerms: () => ({
    loading: false,
    error: false,
    rows: fixture.perms.map((permission_key) => ({
      permission_key,
      org_wide: true,
      branch_ids: [],
    })),
    can: (key: string) => fixture.perms.includes(key),
    canAll: (key: string) => fixture.perms.includes(key),
    canIn: (key: string) => fixture.perms.includes(key),
  }),
}));

vi.mock("@/lib/self-record-api", () => ({
  selfIdentityOptions: () => ({
    queryKey: ["self-identity"],
    queryFn: async () => fixture.identity,
  }),
  selfStudentCardsOptions: () => ({
    queryKey: ["self-cards"],
    queryFn: async () => fixture.cards,
  }),
}));

vi.mock("@/lib/family-api", () => ({
  // No portal link in these fixtures: the section must fall back to
  // the identity/card reads exactly as before.
  familyHomeOptions: () => ({
    queryKey: ["family-home"],
    queryFn: async () => null,
  }),
  isFamilyUnavailable: () => false,
}));

// Imported after the mocks above (vitest hoists vi.mock).
import { MyDaySection } from "@/components/org/MyDaySection";

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MyDaySection orgId="org-1" membershipId="membership-1" />
    </QueryClientProvider>,
  );
}

const unlinked: SelfIdentity = {
  personId: "person-1",
  studentId: null,
  guardianId: null,
  staffId: null,
  childStudentIds: [],
};

beforeEach(async () => {
  fixture.perms = [];
  fixture.identity = unlinked;
  fixture.cards = [];
  await i18n.changeLanguage("ar");
});

describe("MyDaySection", () => {
  it("family account with no readable record gets the honest not-linked state", async () => {
    renderSection();
    expect(await screen.findByText("لي")).toBeInTheDocument();
    expect(screen.getByText("حسابك غير مربوط بسجل طالب أو ولي أمر بعد")).toBeInTheDocument();
    expect(screen.getByText(/لا نعرض بيانات أي طالب آخر/)).toBeInTheDocument();
  });

  it("linked guardian sees «أبنائي» cards with real rows and one primary action", async () => {
    fixture.perms = ["notifications.view", "timetable.view", "attendance.view", "grades.view"];
    fixture.identity = {
      personId: "person-1",
      studentId: null,
      guardianId: "guardian-1",
      staffId: null,
      childStudentIds: ["student-1"],
    };
    fixture.cards = [
      {
        studentId: "student-1",
        name: "أحمد حازم",
        nameEn: null,
        sectionName: "أولى أ",
        lessonsToday: [
          {
            id: "e1",
            period: 1,
            subjectId: "math",
            subjectName: "رياضيات",
            startsAt: "08:00:00",
            endsAt: "08:45:00",
          },
        ],
        attendance: { present: 20, absent: 1, late: 2, excused: 0, total: 23 },
        attendanceToday: { date: "2026-12-27", status: "present" },
        results: [
          {
            assessmentId: "a1",
            title: "اختبار رياضيات",
            score: 18,
            maxScore: 20,
            date: "2026-12-20",
          },
        ],
        fees: { invoiceCount: 1, outstanding: 500, currency: "SDG", nextDueDate: "2027-01-10" },
      },
    ];
    const { container } = renderSection();
    expect(await screen.findByText("أبنائي")).toBeInTheDocument();
    expect(await screen.findByText("أحمد حازم")).toBeInTheDocument();
    expect(screen.getByText(/الشعبة: أولى أ/)).toBeInTheDocument();
    expect(screen.getByText("رياضيات")).toBeInTheDocument();
    expect(screen.getByText(/حاضر 20 · غائب 1 · متأخر 2 · بعذر 0/)).toBeInTheDocument();
    expect(screen.getByText(/اختبار رياضيات: 18 من 20/)).toBeInTheDocument();
    // Fees card: no finance.view, so unavailable -- not a fake zero.
    expect(screen.getByText("غير متاح لحسابك بعد")).toBeInTheDocument();
    expect(screen.queryByText(/المتبقي/)).not.toBeInTheDocument();
    // Exactly one primary action in the section: the pictured
    // chalkboard-green filled button (light primary→primary-deep
    // settle, SPEC §5) opening «أبنائي»; notifications stays outline.
    const primaries = container.querySelectorAll("a.from-primary, button.from-primary");
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toHaveClass("bg-gradient-to-b", "to-primary-deep");
    expect(primaries[0]).toHaveTextContent("افتح أبنائي");
    const notifications = screen.getByRole("link", { name: /عرض إشعاراتي/ });
    expect(notifications).toBeInTheDocument();
    expect(notifications).not.toHaveClass("from-primary");
  });

  it("staff member without a self/child link sees no family section", async () => {
    fixture.perms = ["attendance.view", "attendance.record", "students.view"];
    fixture.identity = { ...unlinked, staffId: "staff-1" };
    renderSection();
    // Let the identity query settle inside act, then assert absence.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText("لي")).not.toBeInTheDocument();
    expect(screen.queryByText("أبنائي")).not.toBeInTheDocument();
  });
});

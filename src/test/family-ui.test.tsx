// Family interface rendering (UI/UX wave 2026-12-27, portal
// contract): one child opens directly, several children are big
// cards, simplified mode is the default and switchable, the invite
// page links the signed-in confirmed account with one explicit tap
// (no preview, no password creation) and says honestly when the
// server side is not enabled, and the school admin section
// creates nothing while unavailable.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/lib/i18n";
import type { FamilyHome as FamilyHomeData } from "@/lib/family";

const fixture = vi.hoisted(() => ({
  home: null as FamilyHomeData | null,
  homeError: null as Error | null,
  redeemError: null as Error | null,
  accountEmail: null as string | null,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    children,
    ...props
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    children: ReactNode;
    className?: string;
  }) => {
    let href = to;
    for (const [key, value] of Object.entries(params ?? {})) href = href.replace(`$${key}`, value);
    const query = search ? `?${new URLSearchParams(search).toString()}` : "";
    return (
      <a href={`${href}${query}`} {...props}>
        {children}
      </a>
    );
  },
  useNavigate: () => async () => undefined,
}));

vi.mock("@/lib/session", () => ({
  useOrgPerms: () => ({
    loading: false,
    error: false,
    rows: [],
    can: () => false,
    canAll: () => false,
    canIn: () => false,
  }),
}));

vi.mock("@/lib/family-api", () => {
  class FamilyUnavailableError extends Error {
    constructor() {
      super("FAMILY_UNAVAILABLE");
      this.name = "FamilyUnavailableError";
    }
  }
  return {
    FamilyUnavailableError,
    isFamilyUnavailable: (error: unknown) => error instanceof FamilyUnavailableError,
    familyHomeOptions: () => ({
      queryKey: ["family-home"],
      queryFn: async () => {
        if (fixture.homeError) throw fixture.homeError;
        return fixture.home;
      },
      retry: false,
    }),
    familyAdminLinksOptions: () => ({
      queryKey: ["family-admin"],
      queryFn: async () => {
        throw new FamilyUnavailableError();
      },
      retry: false,
    }),
    redeemPortalInvite: async () => {
      if (fixture.redeemError) throw fixture.redeemError;
      return {
        ok: true as const,
        linkId: "l1",
        organizationId: "org-1",
        kind: "guardian" as const,
        studentId: null,
        guardianId: "g1",
      };
    },
    FamilyEmailNotConfirmedError: class extends Error {},
    currentAccountEmail: async () => fixture.accountEmail,
    signOutForInvite: async () => undefined,
    createFamilyInvite: async () => {
      throw new FamilyUnavailableError();
    },
    revokeFamilyInvite: async () => undefined,
    setFamilyLinkStatus: async () => undefined,
  };
});

vi.mock("@/lib/self-record-api", () => ({
  selfIdentityOptions: () => ({
    queryKey: ["self-identity"],
    queryFn: async () => ({
      personId: "p1",
      studentId: null,
      guardianId: null,
      staffId: null,
      childStudentIds: [],
    }),
  }),
  selfStudentCardsOptions: () => ({ queryKey: ["self-cards"], queryFn: async () => [] }),
}));

vi.mock("@/lib/notifications-api", () => ({
  notificationsOptions: () => ({ queryKey: ["notifications"], queryFn: async () => [] }),
}));

// Imported after the mocks above (vitest hoists vi.mock).
import { FamilyAdmin } from "@/components/family/FamilyAdmin";
import { FamilyHome } from "@/components/family/FamilyHome";
import { JoinInvite } from "@/components/family/JoinInvite";
import { FamilyUnavailableError } from "@/lib/family-api";

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const child = (id: string, name: string): FamilyHomeData["children"][number] => ({
  studentId: id,
  name,
  nameEn: null,
  sectionName: "أولى أ",
  isSelf: false,
  relationship: null,
  gradeName: null,
  gradeNameEn: null,
  attendanceToday: {
    date: "2026-12-27",
    status: "present" as const,
    present: 20,
    absent: 1,
    late: 2,
    excused: 0,
  },
  results: [],
  lessonsToday: [],
  fees: { invoiceCount: 0, outstanding: 0, currency: null, nextDueDate: null, invoices: [] },
});

const home = (
  kind: "guardian" | "student",
  children: ReturnType<typeof child>[],
): FamilyHomeData => ({
  kind,
  organizationId: "org-1",
  organizationName: "مدرسة النيل",
  organizationNameEn: null,
  today: "2026-12-27",
  linkStatus: "active",
  features: { attendance: true, grades: true, timetable: true, finance: true, notifications: true },
  children,
  notifications: [],
});

beforeEach(async () => {
  fixture.home = null;
  fixture.homeError = null;
  fixture.redeemError = null;
  fixture.accountEmail = null;
  localStorage.clear();
  await i18n.changeLanguage("ar");
});

describe("FamilyHome", () => {
  it("one child opens directly with big section buttons, simple mode on", async () => {
    fixture.home = home("guardian", [child("s1", "أحمد حازم")]);
    wrap(<FamilyHome orgId="org-1" membershipId="m1" requestedStudentId={null} tab="attendance" />);
    expect(await screen.findByText("أحمد حازم")).toBeInTheDocument();
    expect(screen.getByText("حاضر اليوم")).toBeInTheDocument();
    for (const label of ["حضور اليوم", "النتائج المنشورة", "جدول اليوم", "الرسوم", "الإشعارات"])
      expect(screen.getByRole("link", { name: new RegExp(label) })).toBeInTheDocument();
    const toggle = screen.getByRole("switch");
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(localStorage.getItem("madrasti.family.simple.v1")).toBe("off");
  });

  it("several children are big named cards linking to each child", async () => {
    fixture.home = home("guardian", [child("s1", "أحمد"), child("s2", "سارة")]);
    wrap(<FamilyHome orgId="org-1" membershipId="m1" requestedStudentId={null} tab="attendance" />);
    const first = await screen.findByRole("link", { name: /أحمد/ });
    expect(first).toHaveAttribute("href", "/org/family/s1?tab=attendance");
    expect(screen.getByRole("link", { name: /سارة/ })).toHaveAttribute(
      "href",
      "/org/family/s2?tab=attendance",
    );
  });

  it("student sees «صفحتي»; unlinked and unavailable stay honest", async () => {
    fixture.home = home("student", [child("s1", "أحمد")]);
    const { unmount } = wrap(
      <FamilyHome orgId="org-1" membershipId="m1" requestedStudentId={null} tab="results" />,
    );
    expect(await screen.findByText("صفحتي")).toBeInTheDocument();
    expect(screen.getByText(/لا نتائج منشورة بعد/)).toBeInTheDocument();
    unmount();

    fixture.home = null;
    fixture.homeError = new FamilyUnavailableError();
    wrap(<FamilyHome orgId="org-1" membershipId="m1" requestedStudentId={null} tab="attendance" />);
    expect(await screen.findByText("صفحة الأسرة غير مفعّلة في هذه المدرسة بعد")).toBeInTheDocument();
    expect(screen.getByText(/لا نعرض بيانات مخترعة/)).toBeInTheDocument();
  });

  it("results are pictured cards: progress bars, medal average, no invented stamp", async () => {
    const kid = child("s1", "أحمد حازم");
    kid.gradeName = "الصف الأول";
    kid.results = [
      {
        assessmentId: "a1",
        title: "اختبار الرياضيات",
        subjectName: "الرياضيات",
        subjectNameEn: "Maths",
        score: 92,
        maxScore: 100,
        date: "2026-12-20",
      },
      {
        assessmentId: "a2",
        title: "اختبار العربي",
        subjectName: "اللغة العربية",
        subjectNameEn: "Arabic",
        score: 88,
        maxScore: 100,
        date: "2026-12-21",
      },
    ];
    fixture.home = home("guardian", [kid]);
    wrap(<FamilyHome orgId="org-1" membershipId="m1" requestedStudentId={null} tab="results" />);
    expect(await screen.findByText("اختبار الرياضيات")).toBeInTheDocument();
    expect(screen.getByText("النتائج: 2")).toBeInTheDocument();
    expect(screen.getByText("الصف الأول")).toBeInTheDocument();
    const bars = screen.getAllByRole("progressbar");
    expect(bars).toHaveLength(2);
    expect(bars[0]).toHaveAttribute("aria-valuenow", "92");
    // Medal summary: average of the two real percents, total, band.
    expect(screen.getByText("المعدل")).toBeInTheDocument();
    expect(
      screen.getByText((text) => text.includes("90") && text.includes("%")),
    ).toBeInTheDocument();
    expect(screen.getByText("المجموع: 180 من 200")).toBeInTheDocument();
    expect(screen.getByText("ممتاز")).toBeInTheDocument();
    // No published field on a family result row: no stamp is invented.
    expect(screen.queryByText("منشورة")).not.toBeInTheDocument();
  });

  it("fees are KPI triple plus invoice cards with tilted paid/overdue stamps", async () => {
    const kid = child("s1", "أحمد حازم");
    kid.fees = {
      invoiceCount: 2,
      outstanding: 400,
      currency: "SDG",
      nextDueDate: "2026-12-01",
      invoices: [
        {
          id: "i1",
          invoiceNumber: "INV-1",
          status: "paid",
          total: 1000,
          paidTotal: 1000,
          balance: 0,
          currency: "SDG",
          dueDate: "2026-11-01",
        },
        {
          id: "i2",
          invoiceNumber: "INV-2",
          status: "partially_paid",
          total: 1000,
          paidTotal: 600,
          balance: 400,
          currency: "SDG",
          dueDate: "2026-12-01",
        },
      ],
    };
    fixture.home = home("guardian", [kid]);
    wrap(<FamilyHome orgId="org-1" membershipId="m1" requestedStudentId={null} tab="fees" />);
    expect(await screen.findByText("الفواتير: 2")).toBeInTheDocument();
    // KPI triple from the invoice rows themselves: 2000 / 1600 / 400.
    expect(screen.getByText("المستحق")).toBeInTheDocument();
    expect(screen.getByText("2,000")).toBeInTheDocument();
    expect(screen.getByText("1,600")).toBeInTheDocument();
    expect(screen.getAllByText("المتبقي").length).toBeGreaterThan(0);
    // Tilted stamps: paid from status, overdue derived from due date
    // (fixture today is 2026-12-27, after the 2026-12-01 due date).
    const paid = screen.getByText("مدفوع");
    expect(paid.className).toContain("-rotate-6");
    const overdue = screen.getByText("متأخر");
    expect(overdue.className).toContain("-rotate-6");
    expect(screen.getByRole("alert")).toHaveTextContent("فواتير متأخرة: 1");
    expect(screen.getByText(/للاستفسار عن الرسوم/)).toBeInTheDocument();
    // No receipt row exists in family data: no receipt button.
    expect(screen.queryByRole("button", { name: /إيصال/ })).not.toBeInTheDocument();
  });

  it("fees fallback without invoice rows shows outstanding only, nothing invented", async () => {
    const kid = child("s1", "أحمد حازم");
    kid.fees = {
      invoiceCount: 1,
      outstanding: 750,
      currency: "SDG",
      nextDueDate: "2027-01-15",
      invoices: [],
    };
    fixture.home = home("guardian", [kid]);
    wrap(<FamilyHome orgId="org-1" membershipId="m1" requestedStudentId={null} tab="fees" />);
    expect(await screen.findByText("750")).toBeInTheDocument();
    expect(screen.queryByText("المستحق")).not.toBeInTheDocument();
    expect(screen.queryByText("مدفوع")).not.toBeInTheDocument();
  });

  it("suspended link and disabled module are honest states, not empty data", async () => {
    fixture.home = { ...home("guardian", []), linkStatus: "suspended" };
    const { unmount } = wrap(
      <FamilyHome orgId="org-1" membershipId={null} requestedStudentId={null} tab="attendance" />,
    );
    expect(await screen.findByText("ربطك موقوف مؤقتاً من المدرسة")).toBeInTheDocument();
    unmount();

    fixture.home = {
      ...home("guardian", [child("s1", "أحمد")]),
      features: {
        attendance: true,
        grades: false,
        timetable: true,
        finance: true,
        notifications: true,
      },
    };
    wrap(<FamilyHome orgId="org-1" membershipId={null} requestedStudentId={null} tab="results" />);
    expect(await screen.findByText(/لم تفعّل هذا القسم بعد/)).toBeInTheDocument();
  });
});

describe("JoinInvite", () => {
  it("signed-out: asks for sign-in first, never a password or preview", async () => {
    wrap(<JoinInvite />);
    expect(screen.getByText(/لا تحتاج التطبيق/)).toBeInTheDocument();
    expect(await screen.findByText("سجّل الدخول أولاً بحسابك")).toBeInTheDocument();
    expect(screen.getByText(/لا يُنشأ حساب جديد بالرمز وحده/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "تسجيل الدخول" })).toBeInTheDocument();
    expect(screen.queryByLabelText("اختر كلمة مرور")).not.toBeInTheDocument();
  });

  it("signed-in: one explicit tap links this account", async () => {
    fixture.accountEmail = "guardian@example.com";
    wrap(<JoinInvite />);
    expect(await screen.findByText(/أنت مسجل الدخول بـ/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("رمز الدعوة"), {
      target: { value: "a1b2-c3d4-e5f6-7890" },
    });
    fireEvent.click(screen.getByRole("button", { name: "اربط هذا الحساب بالدعوة" }));
    expect(await screen.findByText("تم الربط بنجاح")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "أكمل في الموقع" })).toBeInTheDocument();
  });

  it("bad code shape and unavailable server are said plainly, code not consumed", async () => {
    fixture.accountEmail = "guardian@example.com";
    wrap(<JoinInvite />);
    await screen.findByText(/أنت مسجل الدخول بـ/);
    fireEvent.change(screen.getByLabelText("رمز الدعوة"), { target: { value: "!!" } });
    fireEvent.click(screen.getByRole("button", { name: "اربط هذا الحساب بالدعوة" }));
    expect(await screen.findByText(/الرمز غير صحيح الشكل/)).toBeInTheDocument();

    fixture.redeemError = new FamilyUnavailableError();
    fireEvent.change(screen.getByLabelText("رمز الدعوة"), {
      target: { value: "A1B2-C3D4-E5F6-7890" },
    });
    fireEvent.click(screen.getByRole("button", { name: "اربط هذا الحساب بالدعوة" }));
    expect(await screen.findByText(/لم يُستهلك رمزك/)).toBeInTheDocument();
  });
});

describe("FamilyAdmin", () => {
  it("says invitations are not enabled yet instead of pretending", async () => {
    wrap(
      <FamilyAdmin
        orgId="org-1"
        students={[
          {
            id: "s1",
            organization_id: "org-1",
            person_id: "p1",
            branch_id: "b1",
            status: "enrolled",
            admission_date: null,
            previous_school: null,
            notes: null,
            created_at: "2026-12-01T00:00:00Z",
          },
        ]}
        guardians={[]}
        personById={
          new Map([
            [
              "p1",
              {
                id: "p1",
                organization_id: "org-1",
                full_name: "أحمد",
                full_name_en: null,
                phone: null,
                status: "active",
              },
            ],
          ])
        }
      />,
    );
    expect(screen.getByText("دعوات أولياء الأمور والطلاب")).toBeInTheDocument();
    expect(await screen.findByText(/غير مفعّلة خادمياً بعد/)).toBeInTheDocument();
  });
});

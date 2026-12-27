import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  familyLanding,
  formatPortalCode,
  isMissingFamilyRpc,
  normalizePortalCode,
  notificationTarget,
  parseFamilyLink,
  parseFamilyPage,
  parseInvitations,
  parsePortalLinks,
  parseRedeemOutcome,
} from "./family";
import { SET_PASSWORD_REDIRECT } from "./logic";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHILD_A = "22222222-2222-4222-8222-222222222222";
const CHILD_B = "33333333-3333-4333-8333-333333333333";
const LINK = "44444444-4444-4444-8444-444444444444";

const studentRow = (student_id: string, name: string, is_self = false) => ({
  student_id,
  name,
  is_self,
  relationship: is_self ? null : "father",
  section: { name: "أ", grade_level_name: "الصف الخامس" },
  attendance_today: [{ status: "present", minutes_late: null, period_number: 1 }],
  timetable: [
    { day_of_week: 0, period: 2, subject_name: "العربية", starts_at: "09:00:00" },
    { day_of_week: 0, period: 1, subject_name: "الرياضيات", starts_at: "08:00:00" },
    { day_of_week: 9, period: 1, subject_name: "مزيف" },
  ],
  results: [
    {
      title: "اختبار الشهر",
      subject_name: "الرياضيات",
      score: "92",
      max_score: 100,
      assessment_date: "2026-12-20",
    },
  ],
  fees: {
    total_outstanding: "400",
    currency_code: "SDG",
    invoices: [
      {
        invoice_number: "INV-1",
        status: "partially_paid",
        total: 1000,
        paid_total: 600,
        balance: 400,
        currency_code: "SDG",
        due_date: "2027-01-15",
        installments: [{ seq: 2, due_date: "2027-01-15", amount: 400, paid_amount: 0 }],
      },
    ],
    payments: [{ amount: 600, received_on: "2026-12-01", receipt_number: "R-1" }],
  },
});

const pageRow = (students: unknown[]) => ({
  organization: { id: ORG, name: "مدرسة النور", today: "2026-12-27" },
  links: [{ link_id: LINK, link_kind: "guardian", status: "active" }],
  students,
  notifications: [
    {
      id: LINK,
      kind: "announcement",
      title_ar: "إعلان",
      title_en: "Announcement",
      body_ar: null,
      body_en: null,
      entity_type: null,
      entity_id: null,
      created_at: "2026-12-27T06:00:00Z",
    },
  ],
  features: {
    attendance: true,
    grades: true,
    timetable: true,
    finance: true,
    notifications: true,
  },
});

describe("portal links and page parsing", () => {
  test("links parse; foreign shapes drop", () => {
    const links = parsePortalLinks([
      {
        link_id: LINK,
        organization_id: ORG,
        organization_name: "مدرسة النور",
        link_kind: "guardian",
        student_id: null,
        status: "active",
      },
      { link_id: "x", organization_id: ORG, organization_name: "مزيفة", link_kind: "guardian" },
    ]);
    expect(links).toHaveLength(1);
    expect(links[0]?.linkKind).toBe("guardian");
    expect(parsePortalLinks(null)).toEqual([]);
  });

  test("a full page parses, sorted and numeric-string tolerant", () => {
    const page = parseFamilyPage(pageRow([studentRow(CHILD_A, "أحمد")]), ORG);
    expect(page?.students[0]?.attendanceToday[0]?.status).toBe("present");
    expect(page?.students[0]?.timetable.map((entry) => entry.period)).toEqual([1, 2]);
    expect(page?.students[0]?.results[0]?.score).toBe(92);
    expect(page?.students[0]?.fees.totalOutstanding).toBe(400);
    expect(page?.notifications).toHaveLength(1);
    expect(page?.features.finance).toBe(true);
  });

  test("null organization (no link) and foreign org parse to null", () => {
    expect(
      parseFamilyPage(
        { organization: null, links: [], students: [], notifications: [], features: {} },
        ORG,
      ),
    ).toBeNull();
    expect(parseFamilyPage(pageRow([]), CHILD_A)).toBeNull();
    expect(parseFamilyPage(null, ORG)).toBeNull();
  });

  test("disabled modules keep their flag false for the honest state", () => {
    const row = pageRow([studentRow(CHILD_A, "أحمد")]);
    row.features = {
      attendance: false,
      grades: false,
      timetable: false,
      finance: false,
      notifications: false,
    };
    const page = parseFamilyPage(row, ORG);
    expect(page?.features).toEqual({
      attendance: false,
      grades: false,
      timetable: false,
      finance: false,
      notifications: false,
    });
  });
});

describe("family landing", () => {
  test("several children land on the big-card list", () => {
    const page = parseFamilyPage(
      pageRow([studentRow(CHILD_A, "أحمد"), studentRow(CHILD_B, "فاطمة")]),
      ORG,
    );
    expect(familyLanding(page)).toMatchObject({ kind: "children" });
  });

  test("exactly one child — or the student — opens directly", () => {
    const guardian = parseFamilyPage(pageRow([studentRow(CHILD_A, "أحمد")]), ORG);
    expect(familyLanding(guardian)).toMatchObject({
      kind: "child",
      direct: true,
      student: { studentId: CHILD_A },
    });
    const student = parseFamilyPage(pageRow([studentRow(CHILD_B, "فاطمة", true)]), ORG);
    expect(familyLanding(student)).toMatchObject({
      kind: "child",
      direct: true,
      student: { studentId: CHILD_B, isSelf: true },
    });
  });

  test("no link is the honest none, never an invented child", () => {
    expect(familyLanding(null)).toEqual({ kind: "none" });
    expect(familyLanding(parseFamilyPage(pageRow([]), ORG))).toEqual({ kind: "none" });
  });
});

describe("portal link code", () => {
  test("normalizes separators and case; only 16 hex passes", () => {
    expect(normalizePortalCode("abcd-1234-ef56-7890")).toBe("ABCD1234EF567890");
    expect(normalizePortalCode("ABCD1234EF56789")).toBeNull();
    expect(normalizePortalCode("ZZZZ1234EF567890")).toBeNull();
    expect(normalizePortalCode("")).toBeNull();
    expect(formatPortalCode("abcd1234ef567890")).toBe("ABCD-1234-EF56-7890");
  });

  test("redeem outcomes map to honest states", () => {
    expect(parseRedeemOutcome({ ok: true, organization_id: ORG })).toEqual({
      ok: true,
      organizationId: ORG,
    });
    expect(parseRedeemOutcome({ ok: false, error: "PORTAL_CODE_INVALID" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(parseRedeemOutcome({ ok: false, error: "PORTAL_ALREADY_LINKED" })).toEqual({
      ok: false,
      error: "already_linked",
    });
    expect(parseRedeemOutcome({ ok: false, error: "PORTAL_RATE_LIMITED" })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(parseRedeemOutcome(null)).toEqual({ ok: false, error: "unknown" });
  });
});

describe("invitations parsing", () => {
  test("consent states parse; foreign shapes drop", () => {
    const rows = parseInvitations([
      {
        membership_id: LINK,
        organization_id: ORG,
        organization_name: "مدرسة النور",
        state: "pending",
      },
      { membership_id: "x", organization_id: ORG, organization_name: "مزيفة", state: "pending" },
      {
        membership_id: LINK,
        organization_id: ORG,
        organization_name: "مدرسة النور",
        state: "whatever",
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe("pending");
    expect(parseInvitations(null)).toEqual([]);
  });
});

describe("missing family RPC detection", () => {
  test("not-deployed answers are unavailable; denials are not", () => {
    expect(isMissingFamilyRpc({ code: "PGRST202", message: "Could not find the function" })).toBe(
      true,
    );
    expect(isMissingFamilyRpc({ code: "42883" })).toBe(true);
    expect(isMissingFamilyRpc({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingFamilyRpc(new Error("network"))).toBe(false);
    expect(isMissingFamilyRpc(null)).toBe(false);
  });
});

describe("notification opens the right place", () => {
  test("kinds map to their section; a named student opens directly", () => {
    expect(notificationTarget({ kind: "attendance_absence" })).toEqual({
      route: "family-home",
      section: "attendance",
    });
    expect(
      notificationTarget({ kind: "grades_published", entity_type: "student", entity_id: CHILD_A }),
    ).toEqual({ route: "family-child", studentId: CHILD_A, section: "results" });
    expect(notificationTarget({ kind: "invoice_overdue" })).toEqual({
      route: "family-home",
      section: "fees",
    });
    expect(notificationTarget({ kind: "invitation_received" })).toEqual({
      route: "invitations",
    });
    expect(notificationTarget({ kind: "announcement" })).toEqual({ route: "notifications" });
    expect(
      notificationTarget({
        kind: "invoice_issued",
        entity_type: "student_invoice",
        entity_id: CHILD_A,
      }),
    ).toEqual({ route: "family-home", section: "fees" });
  });
});

describe("verified family links", () => {
  test("only the https association host carries family routes", () => {
    expect(parseFamilyLink("https://madrasti-azure.vercel.app/family")).toEqual({
      route: "family-home",
      section: null,
    });
    expect(
      parseFamilyLink(`https://madrasti-azure.vercel.app/family/${CHILD_A}?section=results`),
    ).toEqual({ route: "family-child", studentId: CHILD_A, section: "results" });
    expect(
      parseFamilyLink("https://madrasti-azure.vercel.app/invitations?code=abcd-1234-ef56-7890"),
    ).toEqual({ route: "invitations", code: "ABCD1234EF567890" });
    // /join is the legacy alias for the same unified invitation link.
    expect(
      parseFamilyLink("https://madrasti-azure.vercel.app/join?code=abcd-1234-ef56-7890"),
    ).toEqual({ route: "invitations", code: "ABCD1234EF567890" });
    // The hijackable scheme alone never carries a family route or code.
    expect(parseFamilyLink(`madrasti://family/${CHILD_A}`)).toBeNull();
    expect(parseFamilyLink("madrasti://invitations?code=ABCD1234EF567890")).toBeNull();
    expect(parseFamilyLink(`https://evil.example/family/${CHILD_A}`)).toBeNull();
    // Auth credential material is refused; a code only on /invitations or /join.
    expect(
      parseFamilyLink(`https://madrasti-azure.vercel.app/family/${CHILD_A}?token_hash=abc`),
    ).toBeNull();
    expect(
      parseFamilyLink("https://madrasti-azure.vercel.app/family?code=ABCD1234EF567890"),
    ).toBeNull();
    expect(parseFamilyLink("https://madrasti-azure.vercel.app/family/not-a-uuid")).toBeNull();
  });

  test("invite/recovery email returns on the verified https link", () => {
    expect(SET_PASSWORD_REDIRECT).toBe("https://madrasti-azure.vercel.app/set-password");
  });
});

describe("family wiring pins", () => {
  const expoRoot = join(import.meta.dir, "..", "..");
  const read = (path: string) => readFileSync(join(expoRoot, path), "utf8");

  test("app.json auto-verifies the family paths on the association host", () => {
    const appJson = read("app.json");
    expect(appJson).toContain('"autoVerify": true');
    expect(appJson).toContain('"pathPrefix": "/set-password"');
    expect(appJson).toContain('"pathPrefix": "/family"');
    expect(appJson).toContain('"pathPrefix": "/invitations"');
    expect(appJson).toContain("applinks:madrasti-azure.vercel.app");
  });

  test("portal reads are cached per user+organization; consent never queues", () => {
    const api = read("lib/madrasti/family-api.ts");
    expect(api).toContain('"my_portal_links"');
    expect(api).toContain('"my_portal_page"');
    expect(api).toContain('"redeem_portal_link_invitation"');
    expect(api).toContain('name: "family-page"');
    expect(api).toContain("cachedRead");
    expect(api).not.toContain("writeOrQueue");
  });

  test("simplified mode is the one-time family default, never re-imposed", () => {
    const me = read("app/(tabs)/me.tsx");
    expect(me).toContain("SIMPLE_DEFAULT_MARKER");
    expect(me).toContain("update({ simpleMode: true })");
    expect(me).toContain("familySimpleOff");
  });

  test("password set offers the pending invitation, never auto-accepts", () => {
    const setPassword = read("app/set-password.tsx");
    expect(setPassword).toContain("fetchMyInvitations");
    expect(setPassword).toContain('router.replace("/invitations")');
    expect(setPassword).not.toContain("respondToInvitation");
    expect(setPassword).not.toContain("redeemPortalCode");
    expect(setPassword).not.toContain("accept_invitations");
  });

  test("a code on the link is prefilled, redeemed only on the accept tap", () => {
    const invitations = read("app/invitations.tsx");
    expect(invitations).toContain("formatPortalCode(params.code)");
    expect(invitations).toContain("portalCodeAccept");
    expect(invitations).not.toContain("useEffect");
  });

  test("notifications tap through to the right place", () => {
    const notifications = read("app/(tabs)/notifications.tsx");
    expect(notifications).toContain("notificationTarget");
    expect(notifications).toContain('pathname: "/family/[studentId]"');
  });
});

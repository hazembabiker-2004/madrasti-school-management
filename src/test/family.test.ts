// Family surface logic (UI/UX wave 2026-12-27, integrated against
// migration 20261226200000): 16-hex invite-code normalization, the
// unified /invitations link shape, notification targeting,
// «أبنائي» view choice, simplified-mode default, strict portal RPC
// payload parsing (fail closed, never invented rows), and the
// invite QR encoder verified by an independent decoder below.
import { describe, expect, it } from "vitest";

import {
  buildInviteUrl,
  chooseFamilyView,
  familyDeepLink,
  familyNotificationTarget,
  formatInviteCode,
  inviteCodeFromUrl,
  normalizeInviteCode,
  parseCreatedFamilyInvite,
  parseFamilyAdminRows,
  parsePortalLinks,
  parsePortalPage,
  parseFamilyDeepLink,
  parseRedeemOutcome,
  resolveFamilySimple,
  type FamilyChildSummary,
} from "@/lib/family";
import { encodeQrMatrix, qrSvgPath, QR_MAX_BYTES } from "@/lib/family-qr";
import { localIsoDate, todayAttendanceStatus } from "@/lib/self-record";
import { safeInternalPath } from "@/lib/url-safety";

describe("invite code", () => {
  it("normalizes paper typing: dashes, spaces, case, Arabic-Indic digits", () => {
    // Server codes are exactly 16 hex characters (XXXX-XXXX-XXXX-XXXX).
    expect(normalizeInviteCode("a1b2-c3d4-e5f6-7890")).toBe("A1B2C3D4E5F67890");
    expect(normalizeInviteCode(" A1B2 C3D4 E5F6 7890 ")).toBe("A1B2C3D4E5F67890");
    expect(normalizeInviteCode("١٢٣٤-٥٦٧٨-٩٠١٢-٣٤٥٦")).toBe("1234567890123456");
    expect(formatInviteCode("A1B2C3D4E5F67890")).toBe("A1B2-C3D4-E5F6-7890");
  });

  it("refuses short, long and non-hex characters", () => {
    expect(normalizeInviteCode("ABCD-EFGH")).toBeNull();
    expect(normalizeInviteCode("A1B2-C3D4-E5F6-78901")).toBeNull();
    expect(normalizeInviteCode("G1B2-C3D4-E5F6-7890")).toBeNull(); // G is not hex
    expect(normalizeInviteCode("")).toBeNull();
  });

  it("builds the unified /invitations link and reads /join back as alias", () => {
    const url = buildInviteUrl("https://school.example", "a1b2-c3d4-e5f6-7890");
    expect(url).toBe("https://school.example/invitations?code=A1B2-C3D4-E5F6-7890");
    expect(inviteCodeFromUrl(url!)).toBe("A1B2C3D4E5F67890");
    expect(inviteCodeFromUrl("https://school.example/join?code=A1B2-C3D4-E5F6-7890")).toBe(
      "A1B2C3D4E5F67890",
    );
    expect(buildInviteUrl("http://school.example", "A1B2C3D4E5F67890")).toBeNull();
    expect(buildInviteUrl("not a url", "A1B2C3D4E5F67890")).toBeNull();
    expect(inviteCodeFromUrl("https://evil.example/login?code=A1B2-C3D4-E5F6-7890")).toBeNull();
    expect(inviteCodeFromUrl("https://school.example/invitations?code=!!!!")).toBeNull();
    // Auth credentials never ride an invitation link.
    expect(
      inviteCodeFromUrl("https://school.example/invitations?code=A1B2C3D4E5F67890&token_hash=abc"),
    ).toBeNull();
  });
});

describe("family deep links and notification targeting", () => {
  it("deep link names child and section and survives the path gate", () => {
    const link = familyDeepLink("student-1", "fees");
    expect(link).toBe("/org/family/student-1?tab=fees");
    expect(safeInternalPath(link)).toBe(link);
    expect(parseFamilyDeepLink(link)).toEqual({ studentId: "student-1", tab: "fees" });
    expect(safeInternalPath("/org/family?tab=attendance")).toBe("/org/family?tab=attendance");
    // No other query may ride along.
    expect(safeInternalPath("/org/family/student-1?tab=fees&next=/platform")).toBeNull();
    expect(safeInternalPath("/org/family/student-1?tab=admin")).toBeNull();
    expect(safeInternalPath("/org/fees?tab=fees")).toBeNull();
  });

  it("stored family link wins; kind maps to its section", () => {
    expect(
      familyNotificationTarget({
        kind: "invoice_due",
        entity_type: "invoice",
        entity_id: "inv-1",
        link_path: "/org/family/student-9?tab=fees",
      }),
    ).toBe("/org/family/student-9?tab=fees");
    expect(
      familyNotificationTarget({
        kind: "absence",
        entity_type: "student",
        entity_id: "student-1",
        link_path: null,
      }),
    ).toBe("/org/family/student-1?tab=attendance");
    expect(
      familyNotificationTarget({
        kind: "results_published",
        entity_type: "student",
        entity_id: "student-2",
        link_path: "/org/grades",
      }),
    ).toBe("/org/family/student-2?tab=results");
  });

  it("an invoice id never poses as a child id; unknown kinds stay put", () => {
    expect(
      familyNotificationTarget({
        kind: "invoice_due",
        entity_type: "invoice",
        entity_id: "inv-1",
        link_path: null,
      }),
    ).toBe("/org/family?tab=fees");
    expect(
      familyNotificationTarget({
        kind: "announcement",
        entity_type: null,
        entity_id: null,
        link_path: null,
      }),
    ).toBeNull();
  });
});

describe("«أبنائي» view choice", () => {
  const child = (id: string): FamilyChildSummary => ({
    studentId: id,
    name: id,
    nameEn: null,
    sectionName: null,
  });

  it("one child opens directly, several list, none is unlinked", () => {
    expect(chooseFamilyView([], null)).toEqual({ mode: "unlinked" });
    expect(chooseFamilyView([child("a")], null)).toMatchObject({ mode: "detail", direct: true });
    expect(chooseFamilyView([child("a"), child("b")], null).mode).toBe("list");
    expect(chooseFamilyView([child("a"), child("b")], "b")).toMatchObject({
      mode: "detail",
      direct: false,
    });
  });

  it("a requested child who is not linked is not-found, never a sibling", () => {
    const view = chooseFamilyView([child("a"), child("b")], "someone-else");
    expect(view.mode).toBe("not-found");
  });
});

describe("simplified mode default", () => {
  it("is on until the person themselves turns it off", () => {
    expect(resolveFamilySimple(null)).toBe(true);
    expect(resolveFamilySimple("on")).toBe(true);
    expect(resolveFamilySimple("off")).toBe(false);
    expect(resolveFamilySimple("garbage")).toBe(true);
  });
});

describe("today attendance", () => {
  it("daily session wins; unmarked is not recorded, never present", () => {
    const sessions = [
      { id: "p1", session_date: "2026-12-27", session_type: "period" },
      { id: "d1", session_date: "2026-12-27", session_type: "daily" },
      { id: "old", session_date: "2026-12-26", session_type: "daily" },
    ];
    expect(
      todayAttendanceStatus(
        [
          { session_id: "p1", status: "present" },
          { session_id: "d1", status: "absent" },
        ],
        sessions,
        "2026-12-27",
      ),
    ).toEqual({ date: "2026-12-27", status: "absent" });
    expect(
      todayAttendanceStatus([{ session_id: "d1", status: null }], sessions, "2026-12-27").status,
    ).toBeNull();
    expect(todayAttendanceStatus([], sessions, "2026-12-27").status).toBeNull();
    expect(localIsoDate(new Date(2026, 11, 27))).toBe("2026-12-27");
  });
});

const ORG = "org-1";
// 2026-12-27 is a Sunday (day_of_week 0).
const portalPage = {
  organization: {
    id: ORG,
    name: "مدرسة النيل",
    name_en: null,
    status: "active",
    locale: "ar",
    timezone: "Africa/Khartoum",
    currency_code: "SDG",
    today: "2026-12-27",
  },
  links: [
    {
      link_id: "l1",
      link_kind: "guardian",
      student_id: null,
      guardian_id: "g1",
      target_name: "حازم",
      target_name_en: null,
      status: "active",
      linked_at: "2026-12-27T00:00:00Z",
    },
  ],
  students: [
    {
      student_id: "student-1",
      name: "أحمد",
      name_en: null,
      status: "enrolled",
      is_self: false,
      relationship: "father",
      branch: { id: "b1", name: "الرئيسي" },
      section: {
        id: "cs1",
        name: "أولى أ",
        code: "1A",
        grade_level_name: "الأول",
        grade_level_name_en: null,
        academic_year_id: "y1",
        enrollment_status: "enrolled",
      },
      attendance_today: [
        {
          session_id: "s-a",
          session_type: "daily",
          period_number: null,
          session_status: "closed",
          status: "present",
          minutes_late: null,
        },
        {
          session_id: "s-b",
          session_type: "period",
          period_number: 2,
          session_status: "closed",
          status: "late",
          minutes_late: 10,
        },
      ],
      timetable: [
        {
          id: "e1",
          day_of_week: 0,
          period: 1,
          starts_at: "08:00:00",
          ends_at: "08:45:00",
          subject_name: "رياضيات",
          subject_name_en: null,
          room_name: null,
        },
        {
          id: "e2",
          day_of_week: 1,
          period: 1,
          starts_at: "08:00:00",
          ends_at: "08:45:00",
          subject_name: "عربي",
          subject_name_en: null,
          room_name: null,
        },
      ],
      results: [
        {
          assessment_id: "a1",
          title: "اختبار",
          kind: "quiz",
          subject_name: "رياضيات",
          subject_name_en: null,
          status: "present",
          score: 18,
          max_score: 20,
          assessment_date: "2026-12-20",
          published_at: "2026-12-21T00:00:00Z",
        },
      ],
      fees: {
        total_outstanding: 500,
        currency_code: "SDG",
        invoices: [
          {
            id: "inv1",
            invoice_number: "F-1",
            status: "issued",
            total: 1000,
            paid_total: 500,
            balance: 500,
            currency_code: "SDG",
            issued_on: "2026-12-01",
            due_date: "2027-01-05",
            installments: [],
          },
        ],
        payments: [],
      },
    },
  ],
  notifications: [
    {
      id: "n1",
      kind: "invoice_due",
      severity: "info",
      title_ar: "فاتورة مستحقة",
      title_en: "Invoice due",
      body_ar: null,
      body_en: null,
      branch_id: null,
      entity_type: "student_invoice",
      entity_id: "inv1",
      created_at: "2026-12-27T00:00:00Z",
    },
  ],
  features: { attendance: true, grades: true, timetable: true, finance: true, notifications: true },
};

describe("portal payload parsing fails closed", () => {
  it("parses my_portal_page: today slice, headline mark, fees, notifications", () => {
    const home = parsePortalPage(portalPage, ORG);
    expect(home?.kind).toBe("guardian");
    expect(home?.linkStatus).toBe("active");
    expect(home?.children[0]?.sectionName).toBe("أولى أ");
    // Most serious mark of the day wins; counts stay per session.
    expect(home?.children[0]?.attendanceToday).toMatchObject({
      status: "late",
      present: 1,
      late: 1,
    });
    // Only Sunday lessons are «جدول اليوم» on 2026-12-27.
    expect(home?.children[0]?.lessonsToday.map((l) => l.id)).toEqual(["e1"]);
    expect(home?.children[0]?.fees).toMatchObject({
      outstanding: 500,
      nextDueDate: "2027-01-05",
      invoiceCount: 1,
    });
    expect(home?.notifications[0]?.kind).toBe("invoice_due");
  });

  it("null organization is the no-link answer; drift and wrong org fail closed", () => {
    expect(
      parsePortalPage(
        { organization: null, links: [], students: [], notifications: [], features: {} },
        ORG,
      ),
    ).toBeNull();
    expect(parsePortalPage(portalPage, "another-org")).toBeNull();
    expect(
      parsePortalPage({ ...portalPage, students: [{ ...portalPage.students[0], name: 7 }] }, ORG),
    ).toBeNull();
    expect(parsePortalPage(null, ORG)).toBeNull();
  });

  it("suspended link keeps its state with no student rows", () => {
    const home = parsePortalPage(
      {
        ...portalPage,
        links: [{ ...portalPage.links[0], status: "suspended" }],
        students: [],
        notifications: [],
      },
      ORG,
    );
    expect(home?.linkStatus).toBe("suspended");
    expect(home?.children).toEqual([]);
  });

  it("parses my_portal_links and redeem outcomes strictly", () => {
    expect(
      parsePortalLinks([
        {
          link_id: "l1",
          organization_id: ORG,
          organization_name: "مدرسة النيل",
          organization_name_en: null,
          organization_status: "active",
          link_kind: "student",
          student_id: "student-1",
          guardian_id: null,
          target_name: "أحمد",
          target_name_en: null,
          status: "active",
          linked_at: "2026-12-27T00:00:00Z",
        },
      ])?.[0]?.kind,
    ).toBe("student");
    expect(parsePortalLinks([{ link_id: "l1" }])).toBeNull();
    expect(
      parseRedeemOutcome({
        ok: true,
        link_id: "l1",
        organization_id: ORG,
        link_kind: "guardian",
        student_id: null,
        guardian_id: "g1",
      }),
    ).toMatchObject({ ok: true, kind: "guardian" });
    // One generic invalid: expired/revoked/consumed are indistinguishable.
    expect(parseRedeemOutcome({ ok: false, error: "PORTAL_CODE_INVALID" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(parseRedeemOutcome({ ok: false, error: "PORTAL_ALREADY_LINKED" })).toEqual({
      ok: false,
      error: "already_linked",
    });
    expect(parseRedeemOutcome({ ok: false, error: "WHATEVER" })).toBeNull();
  });

  it("parses created invite and admin list (consumed invitations hidden)", () => {
    expect(
      parseCreatedFamilyInvite({
        invitation_id: "i1",
        code: "A1B2-C3D4-E5F6-7890",
        expires_at: "2027-01-10T00:00:00Z",
      })?.code,
    ).toBe("A1B2C3D4E5F67890");
    expect(
      parseCreatedFamilyInvite({ invitation_id: "i1", code: "!!!!", expires_at: "x" }),
    ).toBeNull();
    const rows = parseFamilyAdminRows({
      links: [
        {
          link_id: "l1",
          link_kind: "guardian",
          student_id: null,
          guardian_id: "g1",
          target_name: "حازم",
          target_name_en: null,
          user_id: "u1",
          account_email: "guardian@example.com",
          account_display_name: null,
          status: "suspended",
          linked_at: "2026-12-27T00:00:00Z",
          status_changed_at: "2026-12-27T00:00:00Z",
        },
      ],
      invitations: [
        {
          invitation_id: "i1",
          link_kind: "student",
          student_id: "student-1",
          guardian_id: null,
          target_name: "أحمد",
          target_name_en: null,
          state: "pending",
          expires_at: "2027-01-10T00:00:00Z",
          consumed_at: null,
          revoked_at: null,
          created_at: "2026-12-27T00:00:00Z",
        },
        {
          invitation_id: "i2",
          link_kind: "guardian",
          student_id: null,
          guardian_id: "g1",
          target_name: "حازم",
          target_name_en: null,
          state: "consumed",
          expires_at: "2027-01-10T00:00:00Z",
          consumed_at: "2026-12-27T00:00:00Z",
          revoked_at: null,
          created_at: "2026-12-27T00:00:00Z",
        },
      ],
    });
    expect(rows?.map((r) => `${r.rowKind}:${r.state}`)).toEqual([
      "invitation:pending",
      "link:suspended",
    ]);
    expect(parseFamilyAdminRows({ links: [{ link_id: "l1" }], invitations: [] })).toBeNull();
    expect(parseFamilyAdminRows([])).toBeNull();
  });
});

// ---------------------------------------------------------- QR decoder
// Independent read-back: format bits -> mask, unmask, zigzag
// extraction, de-interleave, Reed-Solomon syndrome check, payload
// parse. If the encoder's placement, masking, interleaving or ECC
// were wrong, this fails even though the square "looks like" a QR.

const ECC_PER_BLOCK_M = [0, 10, 16, 26, 18, 24, 16];
const BLOCKS_M = [0, 1, 1, 1, 2, 2, 4];
const ALIGNMENT: number[][] = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    if (((y >>> i) & 1) !== 0) z ^= x;
  }
  return z & 0xff;
}

function decodeQr(modules: boolean[][]): { text: string; mask: number; syndromesZero: boolean } {
  const size = modules.length;
  const version = (size - 17) / 4;
  // Format information (first copy), unmasked.
  let format = 0;
  const formatCells: [number, number][] = [
    ...[0, 1, 2, 3, 4, 5].map((i): [number, number] => [8, i]),
    [8, 7],
    [8, 8],
    [7, 8],
    ...[9, 10, 11, 12, 13, 14].map((i): [number, number] => [14 - i, 8]),
  ];
  formatCells.forEach(([x, y], i) => {
    if (modules[y]![x]) format |= 1 << i;
  });
  const data5 = (format ^ 0x5412) >>> 10;
  const mask = data5 & 0x7;
  expect(data5 >>> 3).toBe(0); // level M indicator

  const isFunction = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (x: number, y: number) => {
    if (x >= 0 && x < size && y >= 0 && y < size) isFunction[y]![x] = true;
  };
  for (let i = 0; i < size; i++) {
    mark(6, i);
    mark(i, 6);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const)
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  const align = ALIGNMENT[version]!;
  for (const cy of align)
    for (const cx of align) {
      const corner =
        (cx === align[0] && cy === align[0]) ||
        (cx === align[0] && cy === align[align.length - 1]) ||
        (cx === align[align.length - 1] && cy === align[0]);
      if (corner) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(cx + dx, cy + dy);
    }
  for (let i = 0; i < 9; i++) {
    mark(8, i);
    mark(i, 8);
  }
  for (let i = 0; i < 8; i++) {
    mark(size - 1 - i, 8);
    mark(8, size - 1 - i);
  }

  const maskBit = (x: number, y: number): boolean => {
    switch (mask) {
      case 0:
        return (x + y) % 2 === 0;
      case 1:
        return y % 2 === 0;
      case 2:
        return x % 3 === 0;
      case 3:
        return (x + y) % 3 === 0;
      case 4:
        return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: {
        const p = x * y;
        return (p % 2) + (p % 3) === 0;
      }
      case 6: {
        const p = x * y;
        return ((p % 2) + (p % 3)) % 2 === 0;
      }
      default: {
        const p = x * y;
        return (((x + y) % 2) + (p % 3)) % 2 === 0;
      }
    }
  };

  const bits: boolean[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y]![x]) bits.push(modules[y]![x]! !== maskBit(x, y));
      }
    }
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | (bits[i + j] ? 1 : 0);
    codewords.push(byte);
  }

  const blocks = BLOCKS_M[version]!;
  const eccLen = ECC_PER_BLOCK_M[version]!;
  const total = codewords.length;
  const shortBlockLen = Math.floor(total / blocks);
  const longBlocks = total % blocks;
  const blockDataLens = Array.from(
    { length: blocks },
    (_, i) => shortBlockLen - eccLen + (i >= blocks - longBlocks ? 1 : 0),
  );
  const blockData: number[][] = blockDataLens.map(() => []);
  const blockEcc: number[][] = blockDataLens.map(() => []);
  let index = 0;
  const maxData = Math.max(...blockDataLens);
  for (let i = 0; i < maxData; i++)
    for (let b = 0; b < blocks; b++)
      if (i < blockDataLens[b]!) blockData[b]!.push(codewords[index++]!);
  for (let i = 0; i < eccLen; i++)
    for (let b = 0; b < blocks; b++) blockEcc[b]!.push(codewords[index++]!);

  // Syndrome: data+ecc polynomial evaluated at alpha^0..alpha^(ecc-1) is 0.
  let syndromesZero = true;
  for (let b = 0; b < blocks; b++) {
    const poly = [...blockData[b]!, ...blockEcc[b]!];
    let root = 1;
    for (let i = 0; i < eccLen; i++) {
      let value = 0;
      for (const coef of poly) value = gfMultiply(value, root) ^ coef;
      if (value !== 0) syndromesZero = false;
      root = gfMultiply(root, 0x02);
    }
  }

  const data = blockData.flat();
  const bitAt = (i: number) => (data[i >>> 3]! >>> (7 - (i & 7))) & 1;
  let mode = 0;
  for (let i = 0; i < 4; i++) mode = (mode << 1) | bitAt(i);
  expect(mode).toBe(0x4); // byte mode
  let length = 0;
  for (let i = 0; i < 8; i++) length = (length << 1) | bitAt(4 + i);
  const bytes: number[] = [];
  for (let n = 0; n < length; n++) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bitAt(12 + n * 8 + j);
    bytes.push(byte);
  }
  return { text: new TextDecoder().decode(new Uint8Array(bytes)), mask, syndromesZero };
}

describe("invite QR encoder", () => {
  it("round-trips the invite URL through an independent decoder", () => {
    const url = "https://madrasti-azure.vercel.app/invitations?code=A1B2-C3D4-E5F6-7890";
    const matrix = encodeQrMatrix(url);
    expect(matrix).not.toBeNull();
    const decoded = decodeQr(matrix!.modules);
    expect(decoded.text).toBe(url);
    expect(decoded.syndromesZero).toBe(true);
  });

  it("round-trips short and near-capacity payloads, refuses over-capacity", () => {
    for (const text of ["A1B2-C3D4-E5F6-7890", "x".repeat(60), "y".repeat(QR_MAX_BYTES)]) {
      const matrix = encodeQrMatrix(text);
      expect(matrix).not.toBeNull();
      const decoded = decodeQr(matrix!.modules);
      expect(decoded.text).toBe(text);
      expect(decoded.syndromesZero).toBe(true);
    }
    expect(encodeQrMatrix("z".repeat(QR_MAX_BYTES + 1))).toBeNull();
    expect(encodeQrMatrix("")).toBeNull();
  });

  it("finder patterns and quiet-zone SVG are well-formed", () => {
    const matrix = encodeQrMatrix("https://school.example/invitations?code=A1B2-C3D4-E5F6-7890")!;
    expect(matrix.modules[0]!.slice(0, 7).every(Boolean)).toBe(true);
    expect(matrix.modules[1]![1]).toBe(false);
    expect(matrix.modules[3]![3]).toBe(true);
    const { path, viewBox } = qrSvgPath(matrix);
    expect(path.startsWith("M")).toBe(true);
    expect(viewBox).toBe(`0 0 ${matrix.size + 4} ${matrix.size + 4}`);
  });
});

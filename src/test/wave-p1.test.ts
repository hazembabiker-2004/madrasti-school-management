import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import { validateInvoiceDraft, validatePayment } from "@/lib/finance";
import { normalizeSearchText, reportCsv, safeInternalPath } from "@/lib/notifications";
import { fmtPercent } from "@/lib/prefs";
import { filterRows, validateStaff, validateStudent } from "@/lib/school";

// Pages split for the file-size standard (docs/clean-code-standard.md)
// keep their container in the route and move tabs/dialogs to
// src/components/org/<page>/; source assertions read both together so
// they keep pinning the whole page surface, wherever a chunk now lives.
const SPLIT_PAGES = new Set([
  "academics",
  "attendance",
  "fees",
  "grades",
  "registration",
  "students",
  "timetable",
  "users",
]);
const readPageSource = (path: string): string => {
  const base = readFileSync(path, "utf8");
  const page = /^src\/routes\/org\/(\w+)\.tsx$/.exec(path)?.[1];
  if (!page || !SPLIT_PAGES.has(page)) return base;
  const dir = `src/components/org/${page}`;
  const parts = readdirSync(dir)
    .sort()
    .map((name) => readFileSync(`${dir}/${name}`, "utf8"));
  return [base, ...parts].join("\n");
};

describe("wave P1: CSV formula injection", () => {
  it("neutralizes formula-leading text cells but keeps numeric signs", () => {
    const csv = reportCsv(
      [
        { name: "=2+5", total: -3 },
        { name: "+SUM(A1:A9)", total: 4 },
        { name: "@cmd", total: 0 },
        { name: "شعبة أ", total: 1 },
      ],
      ["name", "total"],
      new Map([
        ["name", "الاسم"],
        ["total", "المجموع"],
      ]),
    );
    expect(csv).toContain("'=2+5,-3");
    expect(csv).toContain("'+SUM(A1:A9),4");
    expect(csv).toContain("'@cmd,0");
    expect(csv).toContain("شعبة أ,1");
  });

  it("covers the full OWASP trigger set, including after skipped characters", () => {
    const payloads = [
      "=2+5+cmd|' /C calc'!A0",
      "+2+5+cmd|' /C calc'!A0",
      "-2+5+cmd|' /C calc'!A0",
      "@2+5+cmd|' /C calc'!A0",
      "|5+5|cmd|' /C calc'!A0",
      "%0A=cmd|' /C calc'!A0",
      "\t=2+5",
      "\r=2+5",
      "\n=2+5",
      " =2+5",
      "   @SUM(A1:A9)",
      "\u0000=2+5",
      "\ufeff=2+5",
      "\u200b+2+5",
      "\uff1d2+5", // fullwidth ＝
      "\uff0b2+5", // fullwidth ＋
      "\uff20SUM(A1:A9)", // fullwidth ＠
      '=HYPERLINK("https://evil.example","x")',
      "+249000000001", // phone-shaped string stays text, plus preserved
      "-3", // numeric-looking string stays text
    ];
    const csv = reportCsv(
      payloads.map((name) => ({ name })),
      ["name"],
      new Map([["name", "الاسم"]]),
    );
    const lines = csv
      .replace(/^\ufeff/, "")
      .trimEnd()
      .split("\r\n")
      .slice(1);
    expect(lines).toHaveLength(payloads.length);
    for (const line of lines) {
      // Every payload cell is apostrophe-neutralized (quoted when it
      // also carries a separator/quote), never a bare formula.
      const cell = line.startsWith('"') ? line.slice(1) : line;
      expect(cell.startsWith("'")).toBe(true);
    }
    expect(csv).toContain("'+249000000001");
    expect(csv).toContain("'-3");
  });

  it("quotes separators so a cell cannot split into a formula cell", () => {
    const csv = reportCsv(
      [
        { name: "أ;ب" },
        { name: "أ\tب" },
        { name: 'قال "مرحباً", ثم غادر' },
        { name: "سطر\nثانٍ" },
        { name: " محاط بمسافات " },
        { name: "=أ;ب" },
      ],
      ["name"],
      new Map([["name", "الاسم"]]),
    );
    expect(csv).toContain('"أ;ب"');
    expect(csv).toContain('"أ\tب"');
    expect(csv).toContain('"قال ""مرحباً"", ثم غادر"');
    expect(csv).toContain('"سطر\nثانٍ"');
    expect(csv).toContain('" محاط بمسافات "');
    expect(csv).toContain('"\'=أ;ب"');
  });

  it("neutralizes formula-shaped headers too and keeps plain text untouched", () => {
    const csv = reportCsv(
      [{ name: "أحمد", note: "طالب مجتهد = ممتاز" }],
      ["name", "note"],
      new Map([
        ["name", "=الاسم"],
        ["note", "ملاحظة"],
      ]),
    );
    expect(csv).toContain("'=الاسم,ملاحظة");
    // A trigger that is not at the start is ordinary text.
    expect(csv).toContain("أحمد,طالب مجتهد = ممتاز");
  });
});

describe("wave P1: Arabic search normalization", () => {
  it("folds tatweel, hamza carriers and Eastern Arabic digits", () => {
    expect(normalizeSearchText("مــدرسة")).toBe("مدرسه");
    expect(normalizeSearchText("مؤمن")).toBe("مومن");
    expect(normalizeSearchText("سائل")).toBe("سايل");
    expect(normalizeSearchText("شعبة ٣")).toBe("شعبه 3");
    expect(normalizeSearchText("  أحمد   علي ")).toBe("احمد علي");
  });

  it("filterRows matches across Arabic variants", () => {
    const rows = [{ status: "active", name: "مدرسة النور" }];
    expect(filterRows(rows, "مدرسه", "all", (r) => [r.name])).toHaveLength(1);
    expect(filterRows(rows, "مــدرسة", "all", (r) => [r.name])).toHaveLength(1);
  });
});

describe("wave P1: safe internal paths", () => {
  it("accepts known in-app routes only", () => {
    expect(safeInternalPath("/org/fees")).toBe("/org/fees");
    expect(safeInternalPath("/dashboard")).toBe("/dashboard");
    expect(safeInternalPath("/platform/organizations")).toBe("/platform/organizations");
    expect(safeInternalPath("//evil.example/org")).toBeNull();
    expect(safeInternalPath("https://evil.example")).toBeNull();
    expect(safeInternalPath("/org/../platform")).toBeNull();
    expect(safeInternalPath("/login")).toBeNull();
    expect(safeInternalPath(null)).toBeNull();
  });
});

describe("wave P1: Postgres/PostgREST error codes", () => {
  it("maps codes that used to fall through to generic", () => {
    expect(errorKey({ code: "23503", message: "fk" })).toBe("errors.referenced");
    expect(errorKey({ code: "22P02", message: "uuid" })).toBe("errors.invalid");
    expect(errorKey({ code: "PGRST116", message: "no rows" })).toBe("errors.NOT_FOUND");
    expect(errorKey({ code: "PGRST301", message: "jwt expired" })).toBe("errors.sessionExpired");
    expect(errorKey({ code: "40P01", message: "deadlock" })).toBe("errors.conflictRetry");
  });
});

describe("wave P1: finance draft/payment contracts", () => {
  const line = { feeItemId: "", description: "رسوم", quantity: "1", unitAmount: "100" };
  it("mirrors create_student_invoice bounds instead of clamping", () => {
    expect(
      validateInvoiceDraft({
        lines: [line],
        installments: "3",
        intervalMonths: "1",
        firstDue: "2027-01-01",
        notes: "",
      }),
    ).toEqual({});
    expect(
      validateInvoiceDraft({
        lines: Array.from({ length: 51 }, () => line),
        installments: "61",
        intervalMonths: "13",
        firstDue: "9999-01-01",
        notes: "x".repeat(501),
      }),
    ).toMatchObject({
      lines: "linesCount",
      installments: "installmentsRange",
      intervalMonths: "intervalRange",
      firstDue: "firstDueInvalid",
      notes: "notesTooLong",
    });
    expect(
      validateInvoiceDraft({
        lines: [{ ...line, quantity: "-1" }],
        installments: "1",
        intervalMonths: "1",
        firstDue: "2027-01-01",
        notes: "",
      })["lines"],
    ).toBe("lineQuantity");
  });

  it("requires a reference for bank/card/cheque and a post-issue date", () => {
    expect(
      validatePayment({
        amount: "10",
        balance: 100,
        method: "bank_transfer",
        receivedOn: "2026-01-02",
        today: "2026-01-03",
        reference: "",
        issuedOn: "2026-01-01",
      })["reference"],
    ).toBe("referenceRequired");
    expect(
      validatePayment({
        amount: "10",
        balance: 100,
        method: "cash",
        receivedOn: "2025-12-31",
        today: "2026-01-03",
        issuedOn: "2026-01-01",
      })["receivedOn"],
    ).toBe("beforeIssue");
  });
});

describe("wave P1: student/staff validation", () => {
  const student = {
    fullName: "طالب جديد",
    fullNameEn: "",
    branchId: "b1",
    gender: "",
    dateOfBirth: "",
    nationalId: "",
    phone: "",
    previousSchool: "",
    guardianName: "",
    guardianPhone: "",
    guardianEmail: "",
    relationship: "father",
    schemeId: "",
  };
  it("refuses guardian contact that would be silently dropped", () => {
    expect(
      validateStudent({ ...student, guardianPhone: "0900000002" }, "2026-12-24")["guardianName"],
    ).toBe("guardianNameRequired");
    expect(validateStudent({ ...student, phone: "abc" }, "2026-12-24")["phone"]).toBe("phone");
    expect(
      validateStudent({ ...student, dateOfBirth: "1900-01-01" }, "2026-12-24")["dateOfBirth"],
    ).toBe("birthDate");
  });

  it("mirrors create_staff_member hire-date bounds", () => {
    const staff = {
      fullName: "معلم جديد",
      fullNameEn: "",
      branchId: "",
      departmentId: "",
      staffType: "teacher",
      gender: "",
      phone: "",
      email: "",
      hireDate: "2027-06-01",
      qualification: "",
      specialization: "",
      schemeId: "",
    };
    expect(validateStaff(staff, "2026-12-24")["hireDate"]).toBe("hireDate");
    expect(validateStaff({ ...staff, hireDate: "2026-12-24" }, "2026-12-24")).toEqual({});
  });
});

describe("wave P1: percent formatting and explicit columns", () => {
  it("formats percent through Intl, not a raw suffix", () => {
    expect(fmtPercent(50, "en", 0)).toBe("50%");
    expect(fmtPercent(12.345, "en")).toBe("12.35%");
  });

  it("timetable never double-prefixes error keys", () => {
    const source = readPageSource("src/routes/org/timetable.tsx");
    expect(source).not.toContain("errors.${actionError}");
    expect(source).toContain("noteFailed");
  });

  it("school-api ships no star select", () => {
    const source = readFileSync("src/lib/school-api.ts", "utf8");
    expect(source).not.toContain('.select("*")');
    expect(source).toContain("SCHOOL_COLUMNS");
  });
});

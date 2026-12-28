import { describe, expect, it } from "vitest";
import {
  arabicSearchTokens,
  normalizeArabicSearch,
  scoreArabicMatch,
  searchArabic,
} from "@/lib/ux/arabic-search";

describe("normalizeArabicSearch", () => {
  it("folds hamza forms so احمد finds أحمد", () => {
    expect(normalizeArabicSearch("أحمد")).toBe(normalizeArabicSearch("احمد"));
    expect(normalizeArabicSearch("إبراهيم")).toBe("ابراهيم");
    expect(normalizeArabicSearch("آمنة")).toBe(normalizeArabicSearch("امنه"));
    expect(normalizeArabicSearch("مؤمن")).toBe("مومن");
    expect(normalizeArabicSearch("سائل")).toBe("سايل");
    expect(normalizeArabicSearch("مساء")).toBe("مسا");
  });

  it("folds teh marbuta and alef maksura", () => {
    expect(normalizeArabicSearch("فاطمة")).toBe(normalizeArabicSearch("فاطمه"));
    expect(normalizeArabicSearch("موسى")).toBe(normalizeArabicSearch("موسي"));
    expect(normalizeArabicSearch("ليلى")).toBe("ليلي");
  });

  it("strips diacritics and tatweel", () => {
    expect(normalizeArabicSearch("مُحَمَّد")).toBe("محمد");
    expect(normalizeArabicSearch("محمـــد")).toBe("محمد");
  });

  it("maps Arabic-Indic and Eastern digits to Latin digits", () => {
    expect(normalizeArabicSearch("الصف ٣")).toBe("الصف 3");
    expect(normalizeArabicSearch("شعبة ۱۲")).toBe("شعبه 12");
    expect(normalizeArabicSearch("٠٩٠٠٠٠٠٠٠١")).toBe("0900000001");
  });

  it("folds punctuation and case, collapses whitespace", () => {
    expect(normalizeArabicSearch("  أحمد-علي / Ahmed ")).toBe("احمد علي ahmed");
    expect(arabicSearchTokens("")).toEqual([]);
    expect(arabicSearchTokens("أحمد  علي")).toEqual(["احمد", "علي"]);
  });
});

describe("scoreArabicMatch", () => {
  it("matches the audit cases: احمد/أحمد and فاطمه/فاطمة", () => {
    expect(scoreArabicMatch("احمد", "أحمد")).toBeGreaterThan(0);
    expect(scoreArabicMatch("فاطمه", "فاطمة الزهراء")).toBeGreaterThan(0);
    expect(scoreArabicMatch("موسي", "موسى")).toBeGreaterThan(0);
    expect(scoreArabicMatch("الصف 3", "الصف ٣")).toBeGreaterThan(0);
  });

  it("tolerates the definite article both ways", () => {
    expect(scoreArabicMatch("مدرسه", "المدرسة")).toBeGreaterThan(0);
    expect(scoreArabicMatch("المدرسه", "مدرسة النور")).toBeGreaterThan(0);
  });

  it("requires every query token to match (AND, order-free)", () => {
    expect(scoreArabicMatch("علي احمد", "أحمد محمد علي")).toBeGreaterThan(0);
    expect(scoreArabicMatch("احمد خالد", "أحمد محمد علي")).toBe(0);
    expect(scoreArabicMatch("احمد", "خالد")).toBe(0);
    expect(scoreArabicMatch("", "أحمد")).toBe(0);
    expect(scoreArabicMatch("احمد", "")).toBe(0);
  });

  it("ranks exact and tighter candidates above looser ones", () => {
    expect(scoreArabicMatch("احمد", "أحمد")).toBeGreaterThan(
      scoreArabicMatch("احمد", "أحمد محمد علي"),
    );
    expect(scoreArabicMatch("احم", "أحمد")).toBeGreaterThan(scoreArabicMatch("حم", "أحمد"));
  });
});

describe("searchArabic", () => {
  const students = [
    { id: 1, name: "أحمد محمد علي", guardian: "محمد علي", phone: "٠٩٠٠٠٠٠٠٠١" },
    { id: 2, name: "فاطمة الزهراء", guardian: "خالد عمر", phone: "0900000002" },
    { id: 3, name: "أحمد خالد", guardian: "خالد عمر", phone: "0900000003" },
    { id: 4, name: "موسى إبراهيم", guardian: "إبراهيم موسى", phone: "0900000004" },
  ];
  const fields = (s: (typeof students)[number]) => [s.name, s.guardian, s.phone];

  it("finds and ranks forgiving matches across fields", () => {
    const byName = searchArabic(students, "احمد", fields);
    expect(byName.map((r) => r.item.id)).toEqual([3, 1]);
    expect(searchArabic(students, "فاطمه", fields).map((r) => r.item.id)).toEqual([2]);
    expect(searchArabic(students, "موسي ابراهيم", fields).map((r) => r.item.id)).toEqual([4]);
    expect(searchArabic(students, "0900000001", fields).map((r) => r.item.id)).toEqual([1]);
    expect(searchArabic(students, "غير موجود", fields)).toEqual([]);
  });

  it("weights fields so a name hit beats a guardian hit", () => {
    const weighted = searchArabic(students, "خالد", (s) => [
      { text: s.name, weight: 3 },
      { text: s.guardian, weight: 1 },
    ]);
    expect(weighted[0]?.item.id).toBe(3);
    expect(weighted[0]?.fieldIndex).toBe(0);
  });

  it("honours limit and empty-query modes, without mutating input", () => {
    const before = [...students];
    expect(searchArabic(students, "احمد", fields, { limit: 1 })).toHaveLength(1);
    expect(searchArabic(students, "  ", fields)).toEqual([]);
    const all = searchArabic(students, "", fields, { emptyQuery: "all" });
    expect(all.map((r) => r.item.id)).toEqual([1, 2, 3, 4]);
    expect(all.every((r) => r.score === 0)).toBe(true);
    expect(students).toEqual(before);
  });

  it("skips null fields and non-positive weights", () => {
    const rows = [{ name: "أحمد" }, { name: "خالد" }];
    const found = searchArabic(rows, "احمد", (r) => [null, undefined, { text: r.name, weight: 0 }]);
    expect(found).toEqual([]);
  });
});

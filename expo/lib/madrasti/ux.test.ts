// Wave-uiux Expo integration: comfort preferences, forgiving Arabic
// search, quiet grouped notifications, and دفتر in-context help.
// Pure-logic tests plus file-scan pins for the screen wiring (no
// device is available; screens.test.tsx renders every screen).

import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  matchesArabic,
  normalizeArabicSearch,
  scoreArabicMatch,
  searchArabic,
  searchQueryVariants,
} from "./arabic-search";
import {
  DEFAULT_COMFORT_PREFERENCES,
  effectiveComfort,
  normalizeComfortPreferences,
  parseComfortPreferences,
  resolvePaletteName,
  scaledFontSize,
  scaledLineHeight,
  serializeComfortPreferences,
} from "./comfort";
import {
  closeHelp,
  dismissHelpForever,
  helpFor,
  helpTrigger,
  HELP_CONTENT,
  HELP_SCREEN_KEYS,
  normalizeHelpState,
  parseHelpState,
  recordHelpError,
  serializeHelpState,
} from "./help";
import { t } from "./i18n";
import {
  arabicUpdateCount,
  categoryOf,
  notificationPlanSettings,
  planNotifications,
  priorityOf,
  quietState,
  summarizeCounts,
  type PlannableNotification,
} from "./notification-plan";

// theme.ts reads useColorScheme from react-native; mock it the way
// screens.test.tsx does before dynamically importing the palettes.
mock.module("react-native", () => ({
  useColorScheme: () => "light",
  Platform: { OS: "ios" },
}));

const expoRoot = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(expoRoot, path), "utf8");

describe("comfort preferences", () => {
  test("defaults are the pre-feature behaviour", () => {
    expect(DEFAULT_COMFORT_PREFERENCES).toEqual({
      fontSize: "normal",
      simpleMode: false,
      sunContrast: false,
      themeChoice: "system",
      quietHours: "school",
    });
    const eff = effectiveComfort(DEFAULT_COMFORT_PREFERENCES);
    expect(eff.fontScale).toBe(1);
    expect(eff.touchMin).toBe(48);
    expect(eff.hideSecondary).toBe(false);
  });

  test("font steps scale design sizes 100/115/130 with 1.6 line height", () => {
    const normal = effectiveComfort({ ...DEFAULT_COMFORT_PREFERENCES, fontSize: "normal" });
    const large = effectiveComfort({ ...DEFAULT_COMFORT_PREFERENCES, fontSize: "large" });
    const xlarge = effectiveComfort({ ...DEFAULT_COMFORT_PREFERENCES, fontSize: "xlarge" });
    expect(scaledFontSize(16, normal)).toBe(16);
    expect(scaledFontSize(16, large)).toBe(18);
    expect(scaledFontSize(16, xlarge)).toBe(21);
    for (const eff of [normal, large, xlarge]) {
      expect(scaledLineHeight(16, eff)).toBeGreaterThanOrEqual(scaledFontSize(16, eff) * 1.5);
    }
  });

  test("simple mode raises the font floor and touch target without overwriting the choice", () => {
    const simple = effectiveComfort({
      ...DEFAULT_COMFORT_PREFERENCES,
      fontSize: "normal",
      simpleMode: true,
    });
    expect(simple.effectiveFontSize).toBe("large");
    expect(simple.fontSize).toBe("normal");
    expect(simple.touchMin).toBe(56);
    expect(simple.hideSecondary).toBe(true);
    const simpleXl = effectiveComfort({
      ...DEFAULT_COMFORT_PREFERENCES,
      fontSize: "xlarge",
      simpleMode: true,
    });
    expect(simpleXl.effectiveFontSize).toBe("xlarge");
  });

  test("corrupt or foreign stored values fall back field by field", () => {
    expect(parseComfortPreferences(null)).toEqual({ ...DEFAULT_COMFORT_PREFERENCES });
    expect(parseComfortPreferences("not json")).toEqual({ ...DEFAULT_COMFORT_PREFERENCES });
    expect(parseComfortPreferences('{"fontSize":"huge","simpleMode":true}')).toEqual({
      ...DEFAULT_COMFORT_PREFERENCES,
      simpleMode: true,
    });
    expect(normalizeComfortPreferences(42)).toEqual({ ...DEFAULT_COMFORT_PREFERENCES });
    const roundTrip = parseComfortPreferences(
      serializeComfortPreferences({
        fontSize: "xlarge",
        simpleMode: true,
        sunContrast: true,
        themeChoice: "dark",
        quietHours: "late",
      }),
    );
    expect(roundTrip).toEqual({
      fontSize: "xlarge",
      simpleMode: true,
      sunContrast: true,
      themeChoice: "dark",
      quietHours: "late",
    });
  });

  test("palette resolution: sun wins, then manual, then device", () => {
    const base = { ...DEFAULT_COMFORT_PREFERENCES };
    expect(resolvePaletteName(base, "dark")).toBe("dark");
    expect(resolvePaletteName(base, "light")).toBe("light");
    expect(resolvePaletteName(base, null)).toBe("light");
    expect(resolvePaletteName({ ...base, themeChoice: "light" }, "dark")).toBe("light");
    expect(resolvePaletteName({ ...base, themeChoice: "dark" }, "light")).toBe("dark");
    expect(resolvePaletteName({ ...base, themeChoice: "dark", sunContrast: true }, "dark")).toBe(
      "sun",
    );
  });

  test("sun palette text pairs all clear 7:1", async () => {
    const { palettes } = await import("../../components/madrasti/theme");
    const luminance = (hex: string) => {
      const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
    };
    const sun = palettes.sun;
    for (const fg of [
      sun.ink,
      sun.text,
      sun.muted,
      sun.primary,
      sun.stamp,
      sun.brass,
      sun.present,
      sun.absent,
      sun.late,
      sun.excused,
    ]) {
      expect(ratio(fg, sun.card)).toBeGreaterThanOrEqual(7);
      expect(ratio(fg, sun.bg)).toBeGreaterThanOrEqual(7);
    }
    expect(ratio(sun.onPrimary, sun.primary)).toBeGreaterThanOrEqual(7);
    expect(ratio(sun.onPrimary, sun.absent)).toBeGreaterThanOrEqual(7);
  });
});

describe("forgiving Arabic search", () => {
  test("احمد finds أحمد and فاطمه finds فاطمة", () => {
    expect(matchesArabic("احمد", "أحمد محمد")).toBe(true);
    expect(matchesArabic("فاطمه", "فاطمة الزهراء")).toBe(true);
    expect(matchesArabic("مصطفي", "مصطفى")).toBe(true);
    expect(matchesArabic("ابراهيم", "إبراهيم")).toBe(true);
    expect(matchesArabic("مدرسه", "المدرسة")).toBe(true);
    expect(matchesArabic("المدرسه", "مدرسة النور")).toBe(true);
    expect(matchesArabic("خالد", "أحمد محمد")).toBe(false);
  });

  test("normalisation folds digits, diacritics, tatweel and punctuation", () => {
    expect(normalizeArabicSearch("أَحْمَد")).toBe("احمد");
    expect(normalizeArabicSearch("أحمـــد")).toBe("احمد");
    expect(normalizeArabicSearch("شعبة ٣")).toBe("شعبه 3");
    expect(normalizeArabicSearch("أحمد-علي")).toBe("احمد علي");
    expect(scoreArabicMatch("احمد", "أحمد")).toBe(1000);
  });

  test("AND semantics, ranking and field weights", () => {
    const rows = [
      { name: "علي حسن", note: "صديق أحمد" },
      { name: "أحمد محمد علي", note: "" },
      { name: "أحمد", note: "" },
    ];
    const hits = searchArabic(rows, "احمد", (row) => [{ text: row.name, weight: 2 }, row.note]);
    expect(hits.map((h) => h.item.name)).toEqual(["أحمد", "أحمد محمد علي", "علي حسن"]);
    expect(searchArabic(rows, "احمد خالد", (row) => [row.name])).toEqual([]);
    expect(searchArabic(rows, "", (row) => [row.name])).toEqual([]);
    expect(searchArabic(rows, "", (row) => [row.name], { emptyQuery: "all" })).toHaveLength(3);
  });

  test("server widening variants cover hamza and teh spellings, capped", () => {
    const variants = searchQueryVariants("احمد");
    expect(variants[0]).toBe("احمد");
    expect(variants).toContain("أحمد");
    expect(variants).toContain("إحمد");
    expect(searchQueryVariants("فاطمه")).toContain("فاطمة");
    expect(searchQueryVariants("أحمد")).toContain("احمد");
    expect(searchQueryVariants("فاطمة")).toContain("فاطمه");
    expect(searchQueryVariants("مصطفي")).toContain("مصطفى");
    expect(searchQueryVariants("Ahmed")).toEqual(["Ahmed"]);
    expect(searchQueryVariants("")).toEqual([]);
    expect(searchQueryVariants("احمد ابراهيم امنة فاطمه مصطفي").length).toBeLessThanOrEqual(6);
  });
});

const at = (iso: string) => new Date(iso);
// Africa/Khartoum is UTC+2 year-round: 08:00Z = 10:00 local.
function notice(partial: Partial<PlannableNotification>): PlannableNotification {
  return {
    id: Math.random().toString(36).slice(2),
    kind: "announcement",
    severity: "info",
    created_at: "2026-12-27T06:00:00.000Z",
    title_ar: "إعلان",
    ...partial,
  };
}

describe("quiet grouped notifications", () => {
  test("classification: absence and danger are urgent, overdue leads the digest", () => {
    expect(priorityOf(notice({ kind: "attendance_absence" }))).toBe("urgent");
    expect(priorityOf(notice({ kind: "announcement", severity: "danger" }))).toBe("urgent");
    expect(priorityOf(notice({ kind: "invoice_overdue" }))).toBe("important");
    expect(priorityOf(notice({ kind: "invitation_accepted" }))).toBe("low");
    expect(priorityOf(notice({ kind: "mystery", severity: "weird" }))).toBe("normal");
    expect(categoryOf("invoice_due")).toBe("fees");
    expect(categoryOf("timetable_changed")).toBe("timetable");
    expect(categoryOf("grades_published")).toBe("grades");
  });

  test("Arabic summary grammar", () => {
    expect(arabicUpdateCount(0)).toBe("لا تحديثات جديدة");
    expect(arabicUpdateCount(1)).toBe("تحديث واحد");
    expect(arabicUpdateCount(2)).toBe("تحديثان");
    expect(arabicUpdateCount(3)).toBe("٣ تحديثات");
    expect(arabicUpdateCount(15)).toBe("١٥ تحديثاً");
    const counts = new Map([
      ["attendance", 1],
      ["fees", 2],
      ["timetable", 1],
    ] as const);
    expect(summarizeCounts(counts, "ar")).toBe("٤ تحديثات: غياب، رسوم ×٢، جدول");
    expect(summarizeCounts(counts, "en")).toBe("4 updates: attendance, fees ×2, timetable");
  });

  test("urgent surfaces first; the rest digests with an Arabic summary", () => {
    const rows = [
      notice({ id: "a1", kind: "announcement", title_ar: "اجتماع" }),
      notice({ id: "abs1", kind: "attendance_absence", title_ar: "غياب أحمد" }),
      notice({ id: "fee1", kind: "invoice_due", title_ar: "رسوم مستحقة" }),
    ];
    // 10:00 Khartoum; oldest (08:00 local) predates the 07:00 slot? No:
    // created 06:00Z = 08:00 local, after 07:00, before 13:00 digest.
    const plan = planNotifications(rows, { now: at("2026-12-27T08:00:00.000Z") });
    expect(plan.immediate.map((i) => i.notification.id)).toEqual(["abs1"]);
    expect(plan.pendingSummaryAr).toBe("٣ تحديثات: غياب، رسوم، إعلان");
    expect(plan.pendingCount).toBe(3);
    const scheduled = plan.scheduled[0];
    expect(scheduled?.isDue).toBe(false);
    // Next digest 13:00 Khartoum = 11:00Z.
    expect(scheduled?.releaseAt).toBe("2026-12-27T11:00:00.000Z");
    expect(scheduled?.groups.map((g) => g.category)).toEqual(["fees", "announcement"]);
  });

  test("quiet hours hold absence until morning; danger still surfaces", () => {
    const rows = [
      notice({ id: "abs1", kind: "attendance_absence", title_ar: "غياب" }),
      notice({ id: "d1", kind: "announcement", severity: "danger", title_ar: "خطر" }),
      notice({ id: "a1", kind: "announcement", title_ar: "إعلان" }),
    ];
    // 21:00Z = 23:00 Khartoum, inside 21:00-06:30 quiet hours.
    const plan = planNotifications(rows, { now: at("2026-12-27T21:00:00.000Z") });
    expect(plan.quiet.inQuietHours).toBe(true);
    expect(plan.immediate.map((i) => i.notification.id)).toEqual(["d1"]);
    expect(plan.immediate[0]?.reason).toBe("danger-bypass");
    const held = plan.scheduled.flatMap((b) => b.groups.flatMap((g) => g.items));
    expect(held.map((i) => i.notification.id).sort()).toEqual(["a1", "abs1"]);
    // Absence releases at quiet end 06:30 Khartoum = 04:30Z next day.
    const absenceBundle = plan.scheduled.find((b) =>
      b.groups.some((g) => g.items.some((i) => i.notification.id === "abs1")),
    );
    expect(absenceBundle?.releaseAt).toBe("2026-12-28T04:30:00.000Z");
  });

  test("quiet hours off means absence surfaces at night too", () => {
    const rows = [notice({ id: "abs1", kind: "attendance_absence", title_ar: "غياب" })];
    const plan = planNotifications(rows, {
      now: at("2026-12-27T21:00:00.000Z"),
      settings: notificationPlanSettings("off"),
    });
    expect(plan.quiet.inQuietHours).toBe(false);
    expect(plan.immediate.map((i) => i.notification.id)).toEqual(["abs1"]);
    expect(
      quietState(
        at("2026-12-27T21:00:00.000Z"),
        { start: "00:00", end: "00:00" },
        "Africa/Khartoum",
      ).inQuietHours,
    ).toBe(false);
  });

  test("flood cap bundles a backlog; duplicates fold; read rows excluded", () => {
    const absences = Array.from({ length: 8 }, (_, i) =>
      notice({
        id: `abs${i}`,
        kind: "attendance_absence",
        title_ar: `غياب ${i}`,
        created_at: `2026-12-27T0${i}:00:00.000Z`,
      }),
    );
    const plan = planNotifications(absences, { now: at("2026-12-27T08:00:00.000Z") });
    expect(plan.immediate).toHaveLength(5);
    expect(plan.digestDue?.total).toBe(3);

    const dup = planNotifications(
      [
        notice({ id: "x1", kind: "attendance_absence", title_ar: "غياب أحمد" }),
        notice({
          id: "x2",
          kind: "attendance_absence",
          title_ar: "غياب أحمد",
          created_at: "2026-12-27T07:00:00.000Z",
        }),
        notice({ id: "r1", read_at: "2026-12-27T07:30:00.000Z" }),
      ],
      { now: at("2026-12-27T08:00:00.000Z") },
    );
    expect(dup.duplicateCount).toBe(1);
    expect(dup.excludedCount).toBe(1);
    expect(dup.immediate.map((i) => i.notification.id)).toEqual(["x2"]);
  });
});

describe("دفتر in-context help", () => {
  test("every screen has Arabic and English content for every persona", () => {
    for (const screen of HELP_SCREEN_KEYS) {
      for (const persona of ["management", "staff", "family"] as const) {
        const ar = helpFor(screen, persona, "ar");
        const en = helpFor(screen, persona, "en");
        expect(ar.title.length).toBeGreaterThan(0);
        expect(ar.body.length).toBeGreaterThan(20);
        expect(ar.next.length).toBeGreaterThan(0);
        expect(en.title.length).toBeGreaterThan(0);
        expect(en.body.length).toBeGreaterThan(20);
        expect(en.next.length).toBeGreaterThan(0);
      }
      expect(HELP_CONTENT[screen].ar.title).not.toBe(HELP_CONTENT[screen].en.title);
    }
    // Role-shaped: the family next step differs from staff on attendance.
    expect(helpFor("attendance", "family", "ar").next).not.toBe(
      helpFor("attendance", "staff", "ar").next,
    );
  });

  test("first visit shows once, closing never repeats it", () => {
    const fresh = parseHelpState(null);
    expect(helpTrigger(fresh, "attendance")).toBe("first");
    const closed = closeHelp(fresh, "attendance", "first");
    expect(helpTrigger(closed, "attendance")).toBeNull();
    expect(helpTrigger(closed, "results")).toBe("first");
  });

  test("repeated errors offer help once; dismiss-forever silences all", () => {
    let state = closeHelp(parseHelpState(null), "search", "first");
    state = recordHelpError(state, "search");
    expect(helpTrigger(state, "search")).toBeNull();
    state = recordHelpError(state, "search");
    expect(helpTrigger(state, "search")).toBe("error");
    state = closeHelp(state, "search", "error");
    state = recordHelpError(state, "search");
    expect(helpTrigger(state, "search")).toBeNull();

    const silenced = dismissHelpForever(parseHelpState(null));
    expect(helpTrigger(silenced, "dashboard")).toBeNull();
    expect(
      helpTrigger(
        recordHelpError(recordHelpError(silenced, "dashboard"), "dashboard"),
        "dashboard",
      ),
    ).toBeNull();
  });

  test("stored state validates and round-trips; garbage is safe", () => {
    expect(parseHelpState("junk")).toEqual({
      seenFirst: [],
      errorShown: [],
      errorCounts: {},
      dismissedForever: false,
    });
    const state = normalizeHelpState({
      seenFirst: ["attendance", "nope", "attendance"],
      errorCounts: { search: 99, bogus: 2 },
      dismissedForever: "yes",
    });
    expect(state.seenFirst).toEqual(["attendance"]);
    expect(state.errorCounts).toEqual({ search: 2 });
    expect(state.dismissedForever).toBe(false);
    expect(parseHelpState(serializeHelpState(state))).toEqual(state);
  });
});

describe("screen wiring pins", () => {
  test("settings UI names every comfort choice explicitly, ar and en", () => {
    const more = read("app/(tabs)/more.tsx");
    for (const key of [
      "comfortTitle",
      "fontSizeLabel",
      "fontNormal",
      "fontLarge",
      "fontXlarge",
      "simpleModeLabel",
      "sunContrastLabel",
      "themeLabel",
      "themeSystem",
      "quietHoursLabel",
      "quietOff",
      "quietSchool",
      "quietLate",
    ]) {
      expect(more).toContain(`"${key}"`);
    }
    expect(t("ar", "comfortTitle")).toBe("راحة القراءة والاستخدام");
    expect(t("en", "comfortTitle")).toBe("Reading and use comfort");
    expect(t("ar", "fontXlarge")).toBe("أكبر");
    expect(t("en", "sunContrastLabel")).toBe("Sun contrast");
  });

  test("comfort provider wraps the app; OS font scaling is never disabled in the kit", () => {
    expect(read("app/_layout.tsx")).toContain("<ComfortProvider>");
    for (const path of [
      "components/madrasti/ui.tsx",
      "components/madrasti/daftar-help.tsx",
      "app/(tabs)/more.tsx",
      "app/(tabs)/notifications.tsx",
      "app/search.tsx",
    ]) {
      expect(read(path)).not.toContain("allowFontScaling={false}");
      expect(read(path)).not.toContain("allowFontScaling: false");
    }
  });

  test("search widens and re-ranks; client lists filter forgivingly", () => {
    const search = read("app/search.tsx");
    expect(search).toContain("searchQueryVariants");
    expect(search).toContain("searchArabic");
    for (const path of [
      "app/(tabs)/timetable.tsx",
      "app/(tabs)/attendance.tsx",
      "app/(tabs)/results.tsx",
      "app/invoices.tsx",
    ]) {
      expect(read(path)).toContain("searchArabic");
    }
  });

  test("notifications screen renders the plan and never claims push", () => {
    const screen = read("app/(tabs)/notifications.tsx");
    expect(screen).toContain("planNotifications");
    expect(screen).toContain("notifImportantNow");
    expect(screen).toContain("notifQuietNow");
    expect(screen).toContain("notifNoPush");
    expect(t("ar", "notifNoPush")).toContain("لا تنبيهات دفع");
    expect(read("app.json")).not.toContain("expo-notifications");
  });

  test("every main screen carries دفتر help with its persona", () => {
    const screens: [string, string][] = [
      ["app/(tabs)/index.tsx", "dashboard"],
      ["app/(tabs)/me.tsx", "me"],
      ["app/(tabs)/attendance.tsx", "attendance"],
      ["app/(tabs)/timetable.tsx", "timetable"],
      ["app/(tabs)/results.tsx", "results"],
      ["app/(tabs)/notifications.tsx", "notifications"],
      ["app/(tabs)/more.tsx", "more"],
      ["app/search.tsx", "search"],
      ["app/invoices.tsx", "invoices"],
    ];
    for (const [path, screen] of screens) {
      const body = read(path);
      expect(body).toContain("DaftarHelp");
      expect(body).toContain(`screen="${screen}"`);
      expect(body).toContain("persona(perms)");
    }
  });

  test("wipe-all removes comfort and help storage", () => {
    const session = read("lib/madrasti/session.tsx");
    expect(session).toContain("COMFORT_STORAGE_KEY");
    expect(session).toContain("HELP_STORAGE_KEY");
  });
});

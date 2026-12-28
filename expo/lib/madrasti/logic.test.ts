import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import {
  captchaOptions as expoCaptchaOptions,
  captchaTokenFromRedirect,
  captchaUrlWithState,
  parseCaptchaUrl,
} from "./captcha";
import { resolveDirection } from "./direction";

import {
  attendanceTotals,
  authLinkNeedsConfirmation,
  looksLikeAuthLink,
  averagePercent,
  can,
  canAll,
  canAllWithoutDeny,
  canCloseRegister,
  canIn,
  competitiveRanks,
  dayName,
  fetchAllPages,
  gradeBand,
  invoiceTotals,
  isOverdue,
  markError,
  markLetter,
  mosaicTiles,
  mayAcceptInvitations,
  MIN_PASSWORD_LENGTH,
  parseAuthLink,
  pickActiveOrg,
  teacherLoadSummary,
  teacherWeek,
  validateNewPassword,
  type Mark,
} from "./logic";

const mark = (status: Mark["status"], minutesLate = ""): Mark => ({
  studentId: Math.random().toString(),
  status,
  minutesLate,
});

describe("attendance", () => {
  test("totals exclude excused from the denominator", () => {
    const totals = attendanceTotals([
      mark("present"),
      mark("present"),
      mark("late", "10"),
      mark("absent"),
      mark("excused"),
      mark(null),
    ]);
    expect(totals).toMatchObject({ total: 6, marked: 5, present: 2, absent: 1, late: 1 });
    expect(totals.percent).toBe(75);
  });

  test("late needs whole minutes 1..600", () => {
    expect(markError(mark("late", ""))).toBe("minutes");
    expect(markError(mark("late", "0"))).toBe("minutes");
    expect(markError(mark("late", "601"))).toBe("minutes");
    expect(markError(mark("late", "15"))).toBeNull();
    expect(markError(mark("present"))).toBeNull();
  });

  test("register closes only when fully and validly marked", () => {
    expect(canCloseRegister([mark("present"), mark(null)])).toBe(false);
    expect(canCloseRegister([mark("present"), mark("late", "")])).toBe(false);
    expect(canCloseRegister([mark("present"), mark("excused")])).toBe(true);
    expect(canCloseRegister([])).toBe(false);
  });
});

describe("register mark letters", () => {
  test("paper كشف letters in both locales", () => {
    expect(markLetter("present", "ar")).toBe("ح");
    expect(markLetter("absent", "ar")).toBe("غ");
    expect(markLetter("late", "ar")).toBe("ت");
    expect(markLetter("excused", "ar")).toBe("ع");
    expect(markLetter("present", "en")).toBe("P");
    expect(markLetter("excused", "en")).toBe("E");
  });
});

describe("results", () => {
  test("bands follow the web thresholds", () => {
    expect(gradeBand(95)).toBe("excellent");
    expect(gradeBand(80)).toBe("veryGood");
    expect(gradeBand(70)).toBe("good");
    expect(gradeBand(60)).toBe("pass");
    expect(gradeBand(50)).toBe("weak");
    expect(gradeBand(49.9)).toBe("fail");
    expect(gradeBand(null)).toBeNull();
  });

  test("average ignores unpublished subjects", () => {
    expect(averagePercent([90, null, 80])).toBe(85);
    expect(averagePercent([null])).toBeNull();
  });

  test("average rounds to two decimals like the web", () => {
    expect(averagePercent([90.12, 80.34])).toBe(85.23);
    expect(averagePercent([33.333, 66.667])).toBe(50);
  });

  test("fetchAllPages pages past the PostgREST cap and refuses overflow", async () => {
    const all = Array.from({ length: 2500 }, (_, i) => i);
    const rows = await fetchAllPages<number>(async (from, to) => ({
      data: all.slice(from, to + 1),
      error: null,
    }));
    expect(rows).toHaveLength(2500);
    await expect(
      fetchAllPages<number>(
        async (from, to) => ({ data: all.slice(from, to + 1), error: null }),
        1000,
        1500,
      ),
    ).rejects.toThrow("safety ceiling");
  });

  test("competitive ranks share ties", () => {
    expect(competitiveRanks([90, 90, 80, null])).toEqual([1, 1, 3, null]);
  });
});

describe("invoices", () => {
  const invoice = (over: Partial<Parameters<typeof isOverdue>[0]>) => ({
    status: "issued",
    total: 1000,
    paid_total: 400,
    balance: 600,
    due_date: "2026-12-01",
    ...over,
  });

  test("overdue needs balance, past due date and a live status", () => {
    expect(isOverdue(invoice({}), "2026-12-24")).toBe(true);
    expect(isOverdue(invoice({ balance: 0 }), "2026-12-24")).toBe(false);
    expect(isOverdue(invoice({ status: "draft" }), "2026-12-24")).toBe(false);
    expect(isOverdue(invoice({ due_date: "2026-12-24" }), "2026-12-24")).toBe(false);
  });

  test("totals skip drafts and cancelled invoices", () => {
    const totals = invoiceTotals(
      [invoice({}), invoice({ status: "draft" }), invoice({ status: "cancelled" })],
      "2026-12-24",
    );
    expect(totals).toMatchObject({ count: 1, billed: 1000, collected: 400, outstanding: 600 });
    expect(totals.overdueCount).toBe(1);
  });
});

describe("permissions and days", () => {
  const rows = [
    { permission_key: "attendance.record", org_wide: false, branch_ids: ["b1"] },
    { permission_key: "finance.view", org_wide: true, branch_ids: [] },
  ];

  test("branch scope is honored", () => {
    expect(can(rows, "attendance.record")).toBe(true);
    expect(canIn(rows, "attendance.record", "b1")).toBe(true);
    expect(canIn(rows, "attendance.record", "b2")).toBe(false);
    expect(canIn(rows, "finance.view", "b2")).toBe(true);
    expect(can(rows, "grades.view")).toBe(false);
  });

  test("org-wide grant with a branch deny hides the denied branch (BE-G1-05)", () => {
    const denied = [
      {
        permission_key: "finance.view",
        org_wide: true,
        branch_ids: ["b1"],
        denied_branch_ids: ["b2"],
      },
    ];
    expect(canIn(denied, "finance.view", "b1")).toBe(true);
    expect(canIn(denied, "finance.view", "b2")).toBe(false);
    // Org-wide list scope: a branch deny disqualifies the unfiltered
    // list, and canAll itself is deny-aware (wave335 Expo-8).
    expect(canAll(denied, "finance.view")).toBe(false);
    expect(canAllWithoutDeny(denied, "finance.view")).toBe(false);
    expect(canAllWithoutDeny(rows, "finance.view")).toBe(true);
    // Branch-only holder: can() somewhere, never org-wide.
    expect(canAll(rows, "attendance.record")).toBe(false);
    expect(canAllWithoutDeny(rows, "attendance.record")).toBe(false);
  });

  test("only an active organization is ever selected as the working org", () => {
    const memberships = [
      { organization_id: "org-suspended", status: "suspended" },
      { organization_id: "org-active", status: "active" },
      { organization_id: "org-invited", status: "invited" },
    ];
    expect(pickActiveOrg(memberships, "org-suspended")?.organization_id).toBe("org-active");
    expect(pickActiveOrg(memberships, "org-invited")?.organization_id).toBe("org-active");
    expect(pickActiveOrg(memberships, "org-active")?.organization_id).toBe("org-active");
    expect(pickActiveOrg(memberships, null)?.organization_id).toBe("org-active");
    expect(pickActiveOrg([memberships[0] as (typeof memberships)[number]], null)).toBeNull();
    expect(pickActiveOrg([], "org-active")).toBeNull();
  });

  test("sunday-start week names", () => {
    expect(dayName(0, "ar")).toBe("الأحد");
    expect(dayName(6, "en")).toBe("Saturday");
  });
});

describe("auth contracts", () => {
  test("invitations are claimed only for a confirmed email", () => {
    expect(mayAcceptInvitations({ email_confirmed_at: "2026-12-24T00:00:00Z" })).toBe(true);
    expect(mayAcceptInvitations({ email_confirmed_at: null })).toBe(false);
    expect(mayAcceptInvitations({})).toBe(false);
    expect(mayAcceptInvitations(null)).toBe(false);
    expect(mayAcceptInvitations(undefined)).toBe(false);
  });

  test("new passwords follow the 10-character policy and must match", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(10);
    expect(validateNewPassword("short", "short")).toBe("shortPassword");
    expect(validateNewPassword("123456789", "123456789")).toBe("shortPassword");
    expect(validateNewPassword("1234567890", "123456789X")).toBe("passwordMismatch");
    expect(validateNewPassword("1234567890", "1234567890")).toBeNull();
  });

  test("auth return links parse only PKCE codes and token hashes", () => {
    expect(parseAuthLink("madrasti://set-password?code=pkce-1")).toEqual({
      kind: "code",
      code: "pkce-1",
      type: null,
    });
    expect(parseAuthLink("madrasti://set-password?token_hash=h&type=invite")).toEqual({
      kind: "tokenHash",
      tokenHash: "h",
      type: "invite",
    });
    // Prepared https App Link shape (server association not claimed).
    expect(
      parseAuthLink("https://madrasti-azure.vercel.app/set-password?token_hash=h&type=recovery"),
    ).toEqual({ kind: "tokenHash", tokenHash: "h", type: "recovery" });
    expect(parseAuthLink("https://madrasti-azure.vercel.app/set-password?code=pkce-1")).toEqual({
      kind: "code",
      code: "pkce-1",
      type: null,
    });
    expect(parseAuthLink("madrasti://set-password")).toBeNull();
    expect(parseAuthLink(null)).toBeNull();
    expect(parseAuthLink(undefined)).toBeNull();
    expect(parseAuthLink("")).toBeNull();
  });

  test("fragment access/refresh tokens are refused everywhere", () => {
    const frag = "#access_token=a&refresh_token=r&type=recovery";
    expect(parseAuthLink(`madrasti://set-password${frag}`)).toBeNull();
    expect(parseAuthLink(`https://madrasti-azure.vercel.app/set-password${frag}`)).toBeNull();
    expect(parseAuthLink("madrasti://set-password#access_token=a&type=invite")).toBeNull();
    expect(parseAuthLink("madrasti://set-password#refresh_token=r&type=invite")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?access_token=a&refresh_token=r")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?code=x#access_token=a")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?token_hash=h&type=invite#code=x")).toBeNull();
    // Still recognised as a (failed) auth link so the screen says so.
    expect(looksLikeAuthLink(`madrasti://set-password${frag}`)).toBe(true);
  });

  test("auth links reject wrong scheme, host, path and type (V-01)", () => {
    expect(parseAuthLink("evil://set-password?code=x")).toBeNull();
    expect(parseAuthLink("https://school.example/set-password?code=x")).toBeNull();
    expect(parseAuthLink("http://madrasti-azure.vercel.app/set-password?code=x")).toBeNull();
    expect(parseAuthLink("madrasti://login?code=x")).toBeNull();
    expect(parseAuthLink("madrasti://set-password/extra?code=x")).toBeNull();
    expect(parseAuthLink("https://madrasti-azure.vercel.app/set-password/extra?code=x")).toBeNull();
    expect(parseAuthLink("https://madrasti-azure.vercel.app/login?code=x")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?token_hash=h&type=magiclink")).toBeNull();
    expect(parseAuthLink("madrasti://set-password#code=x")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?code=x&code=y")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?code=x&token_hash=h&type=invite")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?token_hash=h")).toBeNull();
    expect(parseAuthLink("madrasti://set-password?code=x&error=access_denied")).toBeNull();
    expect(looksLikeAuthLink("madrasti://captcha?token=abc")).toBe(false);
    expect(looksLikeAuthLink("madrasti://set-password")).toBe(false);
  });

  test("every credential link requires explicit confirmation", () => {
    expect(authLinkNeedsConfirmation()).toBe(true);
  });
});

describe("teacher timetable", () => {
  const entry = (id: string, teacher: string | null, day: number, period: number) => ({
    id,
    teacher_staff_id: teacher,
    day_of_week: day,
    period,
  });

  test("groups one teacher's week by day, ordered, empty days dropped", () => {
    const week = teacherWeek(
      [
        entry("a", "t1", 2, 3),
        entry("b", "t1", 0, 2),
        entry("c", "t2", 0, 1),
        entry("d", null, 0, 1),
        entry("e", "t1", 2, 1),
      ],
      "t1",
    );
    expect(week.map((g) => g.day)).toEqual([0, 2]);
    expect(week[1].lessons.map((l) => l.id)).toEqual(["e", "a"]);
    expect(teacherWeek([entry("a", "t1", 0, 1)], "")).toEqual([]);
  });
});

// Architecture guards for the team150 Expo/Auth fixes. File scans, because
// the defects were structural (a second client, an unmounted sync, missing
// lineHeight) and no device is available to observe them at runtime.
const expoRoot = join(import.meta.dir, "..", "..");
function expoSources(dir: string): { path: string; body: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : expoSources(path);
    return /\.(ts|tsx)$/.test(entry.name)
      ? [{ path: relative(expoRoot, path), body: readFileSync(path, "utf8") }]
      : [];
  });
}
const sources = expoSources(expoRoot).filter(
  (f) =>
    !f.path.endsWith(".test.ts") &&
    !f.path.endsWith(".test.tsx") &&
    f.path !== "integrations/supabase/types.ts", // generated; mentions createClient in a comment
);

describe("architecture: one Supabase client", () => {
  test("createClient is called in exactly one Expo file", () => {
    const callers = sources
      .filter((f) => /createClient\s*(<[^>]*>)?\s*\(/.test(f.body))
      .map((f) => f.path);
    expect(callers).toEqual(["lib/madrasti/supabase.ts"]);
  });

  test("the integrations client is a shim and auth helpers use the canonical client", () => {
    const shim = sources.find((f) => f.path === "integrations/supabase/client.ts");
    expect(shim?.body).toContain('from "../../lib/madrasti/supabase"');
    const auth = sources.find((f) => f.path === "lib/supabase-auth.ts");
    expect(auth?.body).toContain('from "./madrasti/supabase"');
    expect(auth?.body).not.toContain('from "../integrations/supabase/client"');
    const apiAuth = sources.find((f) => f.path === "lib/api-auth.ts");
    expect(apiAuth?.body).toContain('export { getAccessToken } from "./supabase-auth"');
  });
});

describe("architecture: reduce motion", () => {
  test("ReduceMotionSync is mounted in the root layout", () => {
    const layout = sources.find((f) => f.path === "app/_layout.tsx");
    expect(layout?.body).toContain("<ReduceMotionSync />");
  });

  test("Meter and Stepper iOS animations are guarded by useReduceMotion", () => {
    for (const path of ["components/native/Meter.ios.tsx", "components/native/Stepper.ios.tsx"]) {
      const body = sources.find((f) => f.path === path)?.body ?? "";
      expect(body).toContain("useReduceMotion()");
      // No unguarded animation modifier: every animation( sits behind the
      // reduceMotion ternary spread.
      for (const match of body.matchAll(/animation\(Animation\./g)) {
        expect(body.slice(Math.max(0, match.index - 140), match.index)).toContain("reduceMotion");
      }
    }
  });
});

describe("architecture: Arabic lineHeight", () => {
  test("every madrasti text style pairs fontSize with lineHeight >= 1.5x", () => {
    const files = [
      "components/madrasti/ui.tsx",
      "app/login.tsx",
      "app/set-password.tsx",
      "app/(tabs)/_layout.tsx",
      "components/madrasti/mosaic-welcome.tsx",
    ];
    for (const path of files) {
      const body = sources.find((f) => f.path === path)?.body ?? "";
      // Comfort-scaled styles write fontSize: fs(16) / lineHeight:
      // lh(16) (lib/madrasti/comfort.ts, ratio 1.6 at every step);
      // plain numeric pairs keep the >= 1.5x rule directly.
      const sizes = [...body.matchAll(/fontSize:\s*(fs\(|scaledFontSize\()?\s*(\d+)/g)];
      expect(sizes.length).toBeGreaterThan(0);
      for (const size of sizes) {
        const window = body.slice(size.index, size.index + 220);
        const base = Number(size[2]);
        if (size[1]) {
          const scaled = /lineHeight:\s*(?:lh|scaledLineHeight)\(\s*(\d+)/.exec(window);
          expect(scaled, `${path} scaled fontSize ${base}`).not.toBeNull();
          expect(Number(scaled?.[1])).toBe(base);
        } else {
          const lineHeight = /lineHeight:\s*(\d+)/.exec(window);
          expect(lineHeight, `${path} fontSize ${base}`).not.toBeNull();
          expect(Number(lineHeight?.[1])).toBeGreaterThanOrEqual(Math.floor(base * 1.5));
        }
      }
    }
  });
});

describe("captcha configuration", () => {
  test("off when unset, so sign-in is unchanged", () => {
    expect(parseCaptchaUrl(undefined)).toEqual({ kind: "off" });
    expect(parseCaptchaUrl("  ")).toEqual({ kind: "off" });
    expect(expoCaptchaOptions(null)).toBeUndefined();
  });

  test("accepts only the pinned HTTPS captcha page (pentest3 #14)", () => {
    expect(parseCaptchaUrl("https://madrasti-azure.vercel.app/captcha")).toEqual({
      kind: "on",
      url: "https://madrasti-azure.vercel.app/captcha",
    });
    // Any other host, even over HTTPS, is a broken configuration.
    expect(parseCaptchaUrl("https://school.example/captcha")).toEqual({ kind: "invalid" });
    expect(parseCaptchaUrl("http://madrasti-azure.vercel.app/captcha")).toEqual({
      kind: "invalid",
    });
    expect(parseCaptchaUrl("not a url")).toEqual({ kind: "invalid" });
    // V-08: exactly /captcha, no preset query/hash/credentials/port.
    expect(parseCaptchaUrl("https://madrasti-azure.vercel.app/other")).toEqual({
      kind: "invalid",
    });
    expect(parseCaptchaUrl("https://madrasti-azure.vercel.app/captcha?x=1")).toEqual({
      kind: "invalid",
    });
    expect(parseCaptchaUrl("https://user@madrasti-azure.vercel.app/captcha")).toEqual({
      kind: "invalid",
    });
    expect(parseCaptchaUrl("https://madrasti-azure.vercel.app:8443/captcha")).toEqual({
      kind: "invalid",
    });
  });

  test("reads the token only from the fixed app redirect with its state (pentest3 #9)", () => {
    const state = "123e4567-e89b-42d3-a456-426614174000";
    const token = "token-abcdefghij";
    expect(
      captchaTokenFromRedirect(`madrasti://captcha?token=${token}&state=${state}`, state),
    ).toBe(token);
    // The one-time state is mandatory and at least 32 characters.
    expect(captchaTokenFromRedirect(`madrasti://captcha?token=${token}`)).toBeNull();
    expect(captchaTokenFromRedirect(`madrasti://captcha?token=${token}&state=${state}`)).toBeNull();
    expect(
      captchaTokenFromRedirect(`madrasti://captcha?token=${token}&state=short`, "short"),
    ).toBeNull();
    expect(captchaTokenFromRedirect("madrasti://captcha", state)).toBeNull();
    expect(
      captchaTokenFromRedirect(`madrasti://other?token=${token}&state=${state}`, state),
    ).toBeNull();
    expect(
      captchaTokenFromRedirect(`https://evil.example/captcha?token=${token}&state=${state}`, state),
    ).toBeNull();
    // Provider tokens are opaque: too short or whitespace-bearing is refused.
    expect(
      captchaTokenFromRedirect(`madrasti://captcha?token=abc&state=${state}`, state),
    ).toBeNull();
    expect(
      captchaTokenFromRedirect(`madrasti://captcha?token=abc%2012345678&state=${state}`, state),
    ).toBeNull();
    expect(expoCaptchaOptions(token)).toEqual({ captchaToken: token });
  });

  test("binds the token to the one-time attempt state (V-08)", () => {
    const state = "123e4567-e89b-42d3-a456-426614174000";
    const token = "token-abcdefghij";
    expect(captchaUrlWithState("https://madrasti-azure.vercel.app/captcha", state)).toBe(
      `https://madrasti-azure.vercel.app/captcha?state=${state}`,
    );
    // State is never attached to an unpinned page, and short state is refused.
    expect(captchaUrlWithState("https://school.example/captcha", state)).toBeNull();
    expect(captchaUrlWithState("https://madrasti-azure.vercel.app/captcha", "short")).toBeNull();
    expect(
      captchaUrlWithState("https://madrasti-azure.vercel.app/captcha", "a".repeat(31)),
    ).toBeNull();
    expect(
      captchaTokenFromRedirect(`madrasti://captcha?token=${token}&state=${state}`, state),
    ).toBe(token);
    expect(captchaTokenFromRedirect(`madrasti://captcha?token=${token}`, state)).toBeNull();
    expect(
      captchaTokenFromRedirect(`madrasti://captcha?token=${token}&state=${"b".repeat(32)}`, state),
    ).toBeNull();
  });
});

describe("unified direction (final UI gate blocker 4)", () => {
  test("app locale alone decides, whatever the device direction", () => {
    // Arabic app x Arabic device, Arabic app x English device,
    // English app x Arabic device: identical per locale.
    expect(resolveDirection("ar", true)).toEqual(resolveDirection("ar", false));
    expect(resolveDirection("en", true)).toEqual(resolveDirection("en", false));
    expect(resolveDirection("ar", false)).toMatchObject({
      direction: "rtl",
      marginEdge: "right",
      align: { textAlign: "right" },
      writing: { writingDirection: "rtl" },
    });
    expect(resolveDirection("en", true)).toMatchObject({
      direction: "ltr",
      marginEdge: "left",
      align: { textAlign: "left" },
      writing: { writingDirection: "ltr" },
    });
  });

  test("rows are never hand-reversed (no double inversion)", () => {
    expect(resolveDirection("ar").row).toEqual({ flexDirection: "row" });
    expect(resolveDirection("en").row).toEqual({ flexDirection: "row" });
    const ui = readFileSync(join(import.meta.dir, "../../components/madrasti/ui.tsx"), "utf8");
    expect(ui).not.toContain("row-reverse");
    expect(ui).not.toContain("borderStartWidth");
    // Redesign-16: the red margin rule lives on RuledPaper, placed by
    // the app locale's physical margin edge (right in Arabic).
    expect(ui).toContain("export function RuledPaper");
    expect(ui).toContain('dir.marginEdge === "right" ? { right: 18 } : { left: 18 }');
    const layout = readFileSync(join(import.meta.dir, "../../app/_layout.tsx"), "utf8");
    expect(layout).toContain("direction: dir.direction");
    // Root provider: direction follows the app locale even on
    // screens that do not render through Screen (login/set-password).
    expect(layout).toContain("<DirectionProvider locale={locale}>");
    const setPassword = readFileSync(join(import.meta.dir, "../../app/set-password.tsx"), "utf8");
    // Credential links are serialized so racing links cannot both
    // skip the identity confirmation (V-01).
    expect(setPassword).toContain("linkQueue.current = linkQueue.current.then");
    // g31-01-b/c: explicit existing-user flag (never e-mail emptiness),
    // a catch that keeps the queue chain alive, an explicit waiting
    // queue instead of overwriting the pending link, and the confirm
    // consume running inside the same queue.
    expect(setPassword).toContain("hasExistingUser: existing !== null");
    expect(setPassword).toContain("pending.hasExistingUser");
    expect(setPassword).toContain("setPasswordConfirmSessionKnown");
    expect(setPassword).toContain("linkQueue.current.then(task).catch");
    expect(setPassword).toContain("enqueueHeldAuthLink(waitingUrlsRef.current, url");
    expect(setPassword).toContain("setPasswordLinkQueued");
    expect(setPassword).toContain("enqueueLinkTask(async () => {");
    expect(setPassword).toContain("await consumeLink(link);");
    expect(setPassword).toContain("await drainWaitingLinks();");
  });
});

describe("teacher load summary", () => {
  const lesson = (id: string, day: number, period: number, starts: string | null = null) => ({
    id,
    teacher_staff_id: "t1",
    day_of_week: day,
    period,
    starts_at: starts,
    subject_id: "math",
    class_section_id: "sec",
    ends_at: null,
  });

  test("duplicates, gaps, free periods and next lesson", () => {
    const entries = [
      lesson("a", 0, 1, "08:00"),
      lesson("b", 0, 1, "08:00"),
      lesson("c", 0, 4, "11:00"),
      lesson("d", 2, 2),
      { ...lesson("e", 0, 2, "09:00"), teacher_staff_id: "other" },
    ];
    const load = teacherLoadSummary(entries, "t1", 0, 9 * 60);
    expect(load.total).toBe(4);
    expect(load.duplicates).toEqual([{ day: 0, period: 1, count: 2 }]);
    expect(load.gaps).toEqual([{ day: 0, periods: [2, 3] }]);
    expect(load.freePeriods).toBe(5 * 4 - 3);
    expect(load.next?.id).toBe("c");
    const tomorrow = teacherLoadSummary(entries, "t1", 0, 23 * 60);
    expect(tomorrow.next?.id).toBe("d");
    expect(teacherLoadSummary(entries, "", 0, 0).total).toBe(0);
  });
});

describe("mosaic welcome tiles", () => {
  test("splits Arabic and Latin organization names", () => {
    expect(mosaicTiles("النور")).toEqual(["ا", "ل", "ن", "و", "ر"]);
    expect(mosaicTiles("Al-Noor")).toHaveLength(7);
  });
  test("caps very long names and trims empties", () => {
    const tiles = mosaicTiles("م".repeat(80));
    expect(tiles).toHaveLength(32);
    expect(tiles.at(-1)).toBe("…");
    expect(mosaicTiles("   ")).toEqual([]);
  });
});

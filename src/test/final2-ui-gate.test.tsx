// Final UI gate blockers 1-5 (team150-fix/final-gate-ui.md): landscape
// timetable printing, attributed official documents on every surface,
// notebook subject ink instead of algorithmic rainbow, and the drawer
// focus contract. Expo direction is pinned in expo logic tests; here
// the web surfaces render/source-assert what jsdom cannot paginate.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PrintFooter, PrintHeader } from "@/components/app/print";
import { focusFirstError } from "@/lib/form-focus";
import "@/lib/i18n";
import { ar } from "@/locales/ar";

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
const read = readPageSource;

// pentest3 #12: letterhead values are wrapped in FSI/PDI bidi isolates
// (safePrintValue) so a stored name cannot reorder its neighbours on
// paper. Match on the content with the isolates stripped -- the exact
// same text assertion as before -- and separately pin that the raw
// rendered text really carries the isolates around each value.
const stripIsolates = (text: string): string => text.replace(/[\u2066-\u2069]/g, "");
const byIsolatedText =
  (expected: string) =>
  (content: string): boolean =>
    stripIsolates(content) === expected;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("blocker 1: timetable prints on A4 landscape without cutting", () => {
  const styles = read("src/styles.css");
  const timetable = read("src/routes/org/timetable.tsx");

  it("declares a named landscape page and a portrait default", () => {
    expect(styles).toContain("size: A4 portrait");
    expect(styles).toContain("@page madrasti-landscape");
    expect(styles).toContain("size: A4 landscape");
    expect(styles).toContain(".print-landscape {\n    page: madrasti-landscape;");
  });

  it("fits wide tables to the page instead of overflowing it", () => {
    expect(styles).toContain("min-width: 0 !important");
    expect(styles).toContain("white-space: normal !important");
    expect(styles).toContain(".print-landscape table {\n      table-layout: fixed;");
    expect(styles).toContain(".print-landscape .timetable-grid th:first-child");
  });

  it("wraps section and teacher documents whole in the landscape page", () => {
    expect(timetable.match(/print-landscape/g)).toHaveLength(2);
    expect(timetable).toContain('className="timetable-grid"');
    // Wide ledgers elsewhere use the same named page.
    expect(read("src/routes/org/fees.tsx")).toContain("print-landscape");
    expect(read("src/routes/org/reports.tsx")).toContain("print-landscape");
    expect(read("src/routes/org/grades.tsx")).toContain("print-landscape");
  });
});

describe("blocker 2: every official document is attributed, no blank sheets", () => {
  it("letterhead names organization, branch, scope and issuer", () => {
    render(
      <>
        <PrintHeader
          title="إيصال تحصيل · R-1"
          organization="مدرسة النور"
          branch="الفرع الرئيسي"
          scope="أحمد محمد · 2026/2027"
          issuedBy="سارة المحاسبة"
        />
        <PrintFooter issuedBy="سارة المحاسبة" />
      </>,
    );
    const meta = screen.getByText(
      byIsolatedText(
        `${ar.states.organization}: مدرسة النور · ${ar.states.branch}: الفرع الرئيسي · ${ar.states.scope}: أحمد محمد · 2026/2027`,
      ),
    );
    expect(meta).toBeInTheDocument();
    // Each stored value is isolate-wrapped in the raw letterhead text.
    expect(meta.textContent).toContain("\u2068مدرسة النور\u2069");
    expect(meta.textContent).toContain("\u2068الفرع الرئيسي\u2069");
    expect(meta.textContent).toContain("\u2068أحمد محمد · 2026/2027\u2069");
    const issuedBy = screen.getAllByText(
      byIsolatedText(ar.states.issuedBy.replace("{{name}}", "سارة المحاسبة")),
    );
    expect(issuedBy).not.toHaveLength(0);
    expect(issuedBy[0]?.textContent).toContain("\u2068سارة المحاسبة\u2069");
    expect(screen.getByText(ar.common.tagline)).toBeInTheDocument();
  });

  it("AppShell prints a fallback letterhead/footer, suppressed by a document's own", () => {
    const shell = read("src/components/app/AppShell.tsx");
    const styles = read("src/styles.css");
    expect(shell).toContain("<PrintHeader\n            shell");
    expect(shell).toContain("<PrintFooter shell issuedBy={issuedBy} />");
    expect(shell).toContain("organization={printOrganization}");
    expect(styles).toContain(
      "main:has(.print-letterhead:not(.shell-print-letterhead)) .shell-print-letterhead",
    );
    expect(styles).toContain(
      "main:has(.print-footer:not(.shell-print-footer)) .shell-print-footer",
    );
  });

  it("receipt, statement, report, register and results carry org/branch/scope", () => {
    for (const path of [
      "src/routes/org/fees.tsx",
      "src/routes/org/reports.tsx",
      "src/routes/org/grades.tsx",
      "src/routes/org/attendance.tsx",
      "src/routes/org/timetable.tsx",
    ]) {
      const source = read(path);
      expect(source, path).toContain("organization=");
      expect(source, path).toContain("branch=");
      expect(source, path).toContain("scope=");
      expect(source, path).toContain("issuedBy=");
    }
    const reports = read("src/routes/org/reports.tsx");
    // The scope note reaches paper now, with the date range in the head.
    expect(reports).not.toContain('print:hidden">{t("reports.scopeNote")}');
    expect(reports).toContain("fmtDate(from, lang)");
  });

  it("print buttons refuse blank sheets", () => {
    const timetable = read("src/routes/org/timetable.tsx");
    expect(timetable).toContain('(tab === "grid" && !sectionId)');
    expect(timetable).toContain("teacher_staff_id === teacherId");
    expect(read("src/routes/org/fees.tsx")).toContain("disabled={!tabHasPaper}");
    expect(read("src/routes/org/reports.tsx")).toContain("rows.length === 0");
    expect(read("src/routes/org/attendance.tsx")).toContain("<PrintButton");
  });
});

describe("blocker 3: subject ink is the limited notebook series", () => {
  it("no algorithmic hue or pastel fill remains in product code", () => {
    for (const path of sourceFiles("src")) {
      const source = read(path);
      expect(source, path).not.toContain("subjectHue");
      expect(source, path).not.toMatch(/hsl\(\$\{/);
    }
    const timetable = read("src/routes/org/timetable.tsx");
    // Pictured timetable: white 18px lesson cards, pastel subject squares,
    // deterministic tones from the token set (never algorithmic hues).
    expect(timetable).toContain("pastelFor");
    expect(timetable).toContain("bg-card");
    expect(timetable).toContain("rounded-xl");
  });
});

describe("blocker 5: drawer inert isolation and focus return by cause", () => {
  const shell = read("src/components/app/AppShell.tsx");

  it("every region behind the drawer is inert and aria-hidden", () => {
    // skip link, rail, header+main wrapper, thumb bar
    expect(shell.match(/inert=\{drawerOpen\}/g)).toHaveLength(4);
    expect(shell.match(/aria-hidden=\{drawerOpen \|\| undefined\}/g)).toHaveLength(4);
    // The backdrop is not a focusable aria-hidden button any more.
    expect(shell).not.toContain('tabIndex={-1}\n            aria-hidden="true"');
  });

  it("openers control the drawer by id", () => {
    expect(shell.match(/aria-controls="madrasti-index-drawer"/g)).toHaveLength(2);
    expect(shell).toContain('id="madrasti-index-drawer"');
  });

  it("focus returns by close cause, never to a hidden opener", () => {
    expect(shell).toContain('setCloseReason("navigation")');
    expect(shell).toContain('setCloseReason("resize")');
    expect(shell).toContain("opener.getClientRects().length > 0");
    expect(shell).toContain('document.getElementById("main-content")?.focus()');
    expect(shell).toContain("openerRef.current?.focus()");
  });
});

describe("important notes closed with the blockers", () => {
  it("lucide names are the modern ones everywhere", () => {
    for (const path of sourceFiles("src")) {
      const source = read(path);
      for (const deprecated of ["AlertTriangle", "BarChart3", "Loader2", "MoreHorizontal"]) {
        expect(source, `${path} ${deprecated}`).not.toContain(deprecated);
      }
    }
  });

  it("command search options are not focusable (combobox pattern)", () => {
    const search = read("src/components/app/CommandSearch.tsx");
    expect(search).toContain('aria-autocomplete="list"');
    expect(search).toContain("tabIndex={-1}");
    expect(search).toContain('role="presentation"');
  });

  it("saved language/theme apply before first paint", () => {
    const root = read("src/routes/__root.tsx");
    expect(root).toContain("PREFS_BOOT_SCRIPT");
    expect(root).toContain("madrasti.lang");
    expect(root).toContain("madrasti.theme");
    expect(root).toContain("suppressHydrationWarning");
  });

  it("same-name guardians are told apart and focus lands on the first error", () => {
    const students = read("src/routes/org/students.tsx");
    expect(students).toContain("guardianPhone(g.id) ?? g.occupation");
    render(
      <form>
        <input id="first-field" />
        <input id="second-field" />
      </form>,
    );
    expect(
      focusFirstError({ second: "required" }, { first: "first-field", second: "second-field" }),
    ).toBe(true);
    expect(document.activeElement?.id).toBe("second-field");
    expect(focusFirstError({}, { first: "first-field" })).toBe(false);
  });
});

describe("final3 re-check: drawer navigation focus and blank-print refusals", () => {
  it("drawer link focus survives the shell remount on navigation", () => {
    const shell = read("src/components/app/AppShell.tsx");
    expect(shell).toContain("madrasti.focusMainAfterDrawerNav");
    expect(shell).toContain("writeFocusFlag()");
    expect(shell).toContain("consumeFocusFlag()");
    // The modal drawer also blocks the global search shortcut, whose
    // dialog portals outside the inert regions.
    expect(shell).toContain("<CommandSearch disabled={drawerOpen} />");
    expect(read("src/components/app/CommandSearch.tsx")).toContain("!disabled &&");
  });

  it("results print refuses stale paper; zero statement prints by decision", () => {
    // g31-01-e: printing during a background refetch would paper the
    // stale sheet, so the button keys on isFetching, not isLoading.
    const grades = read("src/routes/org/grades.tsx");
    expect(grades).toContain("results.isFetching || results.isError || ranked.length === 0");
    // Documented product decision: an official zero-balance statement
    // is printable (explicit no-invoices/no-payments sheet), so the
    // empty-statement block is gone; unresolved lines still block.
    const fees = read("src/routes/org/fees.tsx");
    expect(fees).not.toContain("invoices.length === 0 && payments.length === 0");
    expect(fees).toContain("zero-balance statement IS printable");
    expect(fees).toContain("disabled={Boolean(selected) && (lines.isPending || lines.isError)}");
  });
});

describe("g31-01-d: drawer focus flag and command search disable", () => {
  const shell = read("src/components/app/AppShell.tsx");
  const search = read("src/components/app/CommandSearch.tsx");

  it("storage access is guarded and the flag expires", () => {
    expect(shell).toContain("FOCUS_FLAG_TTL_MS");
    expect(shell).toContain("Date.now() - writtenAt <= FOCUS_FLAG_TTL_MS");
    // Every sessionStorage touch sits inside a try in the helpers.
    const touches = shell.match(/sessionStorage\.(getItem|setItem|removeItem)/g) ?? [];
    expect(touches).toHaveLength(4);
    expect(shell.match(/} catch \{/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it("a manual close never consumes the flag; same page closes to opener", () => {
    // Only the remounted shell (drawer never open here) consumes it;
    // cancelled/same-page navigation cannot steal a later close.
    expect(shell).toContain("if (!wasOpenRef.current && consumeFocusFlag())");
    expect(shell).toContain("onSamePage");
    expect(shell).toContain("if (active) onSamePage?.()");
    expect(shell).toContain("else writeFocusFlag()");
  });

  it("disabling command search closes an already-open dialog", () => {
    expect(search).toContain("if (disabled !== wasDisabled)");
    expect(search).toContain("if (disabled) setOpen(false);");
    expect(search).toContain("disabled={disabled}");
  });
});

describe("g31-04: voided receipt stamp and reason reach paper", () => {
  const fees = read("src/routes/org/fees.tsx");
  const styles = read("src/styles.css");
  const receipt = fees.slice(fees.indexOf("receipt-slip"));

  it("voided receipt shows the stamp and the void reason, print-visible", () => {
    expect(receipt).toContain('receipt.status === "voided" ? (');
    expect(receipt).toContain("stamp-outline");
    expect(receipt).toContain('t("finance.paymentStatus.voided")');
    expect(receipt).toContain('receipt.status === "voided" && receipt.void_reason');
    expect(receipt).toContain("{receipt.void_reason}");
    // The stamp/reason live in the slip, not a print:hidden region,
    // and the stamp ink is forced onto paper.
    const stampBlock = receipt.slice(0, receipt.indexOf("finance.columns.student"));
    expect(stampBlock).not.toContain("print:hidden");
    expect(styles).toContain(".stamp-outline {\n      print-color-adjust: exact;");
  });

  it("completed receipt carries no stamp", () => {
    // Exactly one stamp in the file, guarded by the voided status.
    expect(fees.match(/stamp-outline/g)).toHaveLength(1);
    expect(receipt).not.toContain('receipt.status === "completed"');
  });
});

// Salvaged PR #46 responsive shell and dense sticky tables,
// notebook-adapted: register-cover thumb bar, drawer index mounted
// only while open, pinned table head/foot/first column, RTL-safe
// pagination. Source assertions pin the shell geometry jsdom cannot
// lay out; table and pagination render for real.
import { readFileSync, readdirSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import "@/lib/i18n";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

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

describe("dense sticky register table", () => {
  it("scrolls inside its sheet with pinned head, foot and first column", () => {
    const { container } = render(
      <Table stickyFirstColumn aria-label="كشف الشعبة">
        <TableHeader>
          <TableRow>
            <TableHead>الطالب</TableHead>
            <TableHead>المعدل</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>أحمد</TableCell>
            <TableCell>90</TableCell>
          </TableRow>
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>المجموع</TableCell>
            <TableCell>90</TableCell>
          </TableRow>
        </TableFooter>
      </Table>,
    );
    const region = screen.getByRole("region", { name: "كشف الشعبة" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.className).toContain("max-h-[70dvh]");
    expect(region.className).toContain("overscroll-contain");
    expect(region.className).toContain("print:max-h-none");
    const table = container.querySelector("table");
    expect(table?.className).toContain("tabular-nums");
    expect(table?.className).toContain("[&_td:first-child]:sticky");
    expect(table?.className).toContain("[&_td:first-child]:start-0");
    expect(container.querySelector("thead")?.className).toContain("[&_th]:sticky");
    expect(container.querySelector("thead")?.className).toContain("bg-chip-sand");
    expect(container.querySelector("tfoot")?.className).toContain("[&_td]:bottom-0");
    expect(screen.getByText("أحمد")).toBeInTheDocument();
  });

  it("leaves the first column unpinned unless asked", () => {
    const { container } = render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>سارة</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(container.querySelector("table")?.className).not.toContain("first-child]:sticky");
  });
});

describe("thumb pagination", () => {
  it("wraps, keeps 44px targets and mirrors chevrons in RTL", () => {
    const { container } = render(
      <Pagination>
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious href="#" />
          </PaginationItem>
          <PaginationItem>
            <PaginationLink href="#" isActive>
              2
            </PaginationLink>
          </PaginationItem>
          <PaginationItem>
            <PaginationEllipsis />
          </PaginationItem>
          <PaginationItem>
            <PaginationNext href="#" />
          </PaginationItem>
        </PaginationContent>
      </Pagination>,
    );
    const active = screen.getByRole("link", { name: "2" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(active.className).toContain("min-h-11");
    expect(active.className).toContain("border-brass");
    const previous = screen.getByRole("link", { name: ar.common.previousPage });
    expect(previous.className).toContain("ps-2.5");
    expect(previous.className).not.toContain("pl-2.5");
    expect(container.innerHTML).toContain("rtl:-scale-x-100");
    expect(container.querySelector("ul")?.className).toContain("flex-wrap");
  });
});

describe("responsive register shell", () => {
  const shell = read("src/components/app/AppShell.tsx");

  it("has three bands: thumb bar, icon rail and full index", () => {
    expect(shell).toContain("function SidebarBody");
    expect(shell).toContain("const primaryNav");
    expect(shell).toContain("md:grid-cols-[4.75rem_minmax(0,1fr)]");
    expect(shell).toContain("lg:grid-cols-[16.5rem_minmax(0,1fr)]");
    expect(shell).toContain("fixed inset-x-0 bottom-0");
    expect(shell).toContain("md:hidden print:hidden");
    expect(shell).toContain("border-sidebar-border bg-sidebar");
    expect(shell).toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]");
    expect(shell).toContain('aria-label={t("nav.primary")}');
    expect(shell).toContain('aria-label={t("nav.index")}');
    expect(shell).not.toContain("backdrop-blur");
    expect(shell).not.toContain("bg-gradient");
    expect(shell).not.toContain("rounded-3xl");
  });

  it("mounts the drawer only while open and closes it on Escape/navigation", () => {
    expect(shell).toContain("{drawerOpen ? (");
    expect(shell).toContain('event.key === "Escape"');
    expect(shell).toContain("if (drawerPathname !== pathname)");
    expect(shell).toContain("aria-expanded={drawerOpen}");
    expect(shell).not.toContain("aria-hidden={!drawerOpen}");
    expect(shell).toContain("w-[min(19rem,88vw)]");
    expect(shell).toContain("start-0");
  });

  it("keeps short thumb labels and index names in both locales", () => {
    for (const locale of [ar, en]) {
      expect(locale.nav.index.length).toBeGreaterThan(0);
      expect(locale.nav.primary.length).toBeGreaterThan(0);
      expect(locale.nav.dashboardShort.length).toBeGreaterThan(0);
      expect(locale.nav.studentsShort.length).toBeGreaterThan(0);
      expect(locale.nav.attendanceShort.length).toBeGreaterThan(0);
      expect(locale.nav.feesShort.length).toBeGreaterThan(0);
    }
    expect(ar.nav.index).toBe("فهرس الدفتر");
    expect(read("src/components/app/Brand.tsx")).toContain("hideTextOnTablet");
    expect(read("src/routes/org/grades.tsx")).toContain("<Table stickyFirstColumn>");
  });
});

describe("index drawer focus trap", () => {
  it("cycles Tab inside the drawer and never into the dimmed sheet", async () => {
    const { trapTabWithin } = await import("@/lib/focus-trap");
    const { container } = render(
      <div>
        <button type="button">outside</button>
        <aside aria-label="drawer">
          <button type="button">close</button>
          <a href="/org/students">students</a>
          <button type="button">last</button>
        </aside>
      </div>,
    );
    const drawer = container.querySelector("aside") as HTMLElement;
    const [outside, close, , last] = Array.from(
      container.querySelectorAll<HTMLElement>("button, a"),
    ) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    const tab = (shiftKey = false) =>
      new KeyboardEvent("keydown", { key: "Tab", shiftKey, cancelable: true });

    last.focus();
    const forward = tab();
    expect(trapTabWithin(forward, drawer)).toBe(true);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);

    const backward = tab(true);
    expect(trapTabWithin(backward, drawer)).toBe(true);
    expect(document.activeElement).toBe(last);

    outside.focus();
    expect(trapTabWithin(tab(), drawer)).toBe(true);
    expect(document.activeElement).toBe(close);

    close.focus();
    const middle = tab();
    expect(trapTabWithin(middle, drawer)).toBe(false);
    expect(middle.defaultPrevented).toBe(false);
  });

  it("shell wires the trap, focus return and desktop-band close", () => {
    const shell = read("src/components/app/AppShell.tsx");
    expect(shell).toContain("trapTabWithin(event, drawerRef.current)");
    expect(shell).toContain('role="dialog"');
    expect(shell).toContain('aria-modal="true"');
    expect(shell).toContain("openerRef.current?.focus()");
    expect(shell).toContain('window.matchMedia("(min-width: 1024px)")');
    expect(shell).toContain("inert={drawerOpen}");
  });
});

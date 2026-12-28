import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import "@/lib/i18n";

/**
 * Team G (wave300-live) — account-free structural a11y checks.
 * Runs with zero new dependencies. Complements (does not replace)
 * the axe-core suite in a11y-axe.test.tsx,
 * and never substitutes for a real screen-reader / paper print pass
 * (see docs/qa-seed.md).
 */
const read = (path: string) => readFileSync(`src/${path}`, "utf8");
const styles = read("styles.css");

describe("document language and direction", () => {
  it("declares Arabic RTL at the document root", () => {
    const root = read("routes/__root.tsx");
    expect(root).toContain('lang="ar"');
    expect(root).toContain('dir="rtl"');
  });
});

describe("keyboard and focus affordances", () => {
  it("ships a skip-to-content link that becomes visible on focus", () => {
    const shell = read("components/app/AppShell.tsx");
    expect(shell).toContain("sr-only focus:not-sr-only");
    expect(shell).toContain("common.skipToContent");
  });

  it("keeps a visible focus ring on buttons and a global focus-visible rule", () => {
    expect(read("components/ui/button-variants.ts")).toContain("focus-visible:ring-[3px]");
    expect(styles).toContain(":focus-visible");
  });

  it("honours prefers-reduced-motion", () => {
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
  });
});

describe("accessible names on account-free primitives", () => {
  it("exposes button, labelled input, checkbox and switch by accessible name", () => {
    render(
      <div>
        <Button>حفظ</Button>
        <Label htmlFor="student-name">اسم الطالب</Label>
        <Input id="student-name" />
        <Label htmlFor="present">حاضر</Label>
        <Checkbox id="present" />
        <Label htmlFor="notify">إشعارات</Label>
        <Switch id="notify" />
      </div>,
    );
    expect(screen.getByRole("button", { name: "حفظ" })).toBeInTheDocument();
    expect(screen.getByLabelText("اسم الطالب")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "حاضر" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "إشعارات" })).toBeInTheDocument();
  });

  it("announces async states politely instead of silently swapping content", () => {
    const states = read("components/app/states.tsx");
    expect(states).toContain('role="status"');
    expect(states).toContain('aria-live="polite"');
  });
});

describe("print stylesheet contract (structural only — no paper was printed)", () => {
  it("hides app chrome and forces light tokens when printing", () => {
    // Chrome hiding lives in AppShell print:hidden utilities; the print
    // stylesheet owns light tokens and table pagination.
    const shell = read("components/app/AppShell.tsx");
    expect(shell.match(/print:hidden/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    const printBlock = styles.slice(styles.indexOf("@media print"));
    expect(printBlock).toContain("color-scheme: light");
    expect(printBlock).toContain("--background: oklch(1 0 0)");
    expect(printBlock).toContain("display: table-header-group");
    expect(printBlock).toContain("break-inside: avoid");
  });
});

describe("no leaked English accessible names", () => {
  // Arabic-first product: screen-reader names must come from locales,
  // never hard-coded English literals (the shadcn defaults "Close",
  // "Toggle Sidebar", "More pages", ... were arabized via common.* keys;
  // this scan keeps them from creeping back).
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "test" ? [] : walk(path);
      return entry.name.endsWith(".tsx") ? [path] : [];
    });

  it("has no English literal in sr-only text, aria-label or title", () => {
    const patterns = [/sr-only">\s*[A-Za-z]/, /aria-label="[A-Za-z]/, /\btitle="[A-Za-z]/];
    const offenders = walk("src").flatMap((path) =>
      patterns
        .filter((pattern) => pattern.test(readFileSync(path, "utf8")))
        .map((pattern) => `${path}: ${pattern.source}`),
    );
    expect(offenders).toEqual([]);
  });

  it("has no English literal accessibility label in live Expo chrome", () => {
    // wave307-E: Android header/menu/swipe chrome and the notification
    // primer carried hard-coded English screen-reader names ("Back",
    // "Close menu", "More options", ...) in an Arabic-first app. They
    // now resolve through expo i18n + useDirection locale; this scan
    // covers the live native/os chrome so they cannot creep back.
    // (Unused scaffolding under expo/components/ui is out of scope.)
    const patterns = [/accessibilityLabel="[A-Za-z]/, /accessibilityHint="[A-Za-z]/];
    const offenders = [...walk("expo/components/native"), ...walk("expo/components/os")].flatMap(
      (path) =>
        patterns
          .filter((pattern) => pattern.test(readFileSync(path, "utf8")))
          .map((pattern) => `${path}: ${pattern.source}`),
    );
    expect(offenders).toEqual([]);
  });

  it("has no English JSX text literal in ui primitives", () => {
    const pattern = />\s*[A-Z][a-z]+(?: [A-Za-z]+)*\s*</;
    const offenders = walk("src/components/ui").filter((path) =>
      pattern.test(readFileSync(path, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});

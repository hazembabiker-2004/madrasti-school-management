import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(`src/${path}`, "utf8");
const styles = read("styles.css");

describe("mobile / accessibility / dark / print / motion (notebook skin)", () => {
  it("defines safe-area and scrollbar helpers as utilities so they beat py-* utilities", () => {
    expect(styles).toContain("@utility pt-safe");
    expect(styles).toContain("@utility pb-safe");
    expect(styles).toContain("calc(0.75rem + env(safe-area-inset-top))");
    expect(styles).toContain("calc(1.5rem + env(safe-area-inset-bottom))");
    expect(styles).not.toContain(".pb-safe {");
  });

  it("keeps the iOS zoom guard unlayered and 44px coarse targets without distorting toggles", () => {
    expect(styles).toContain("@media (max-width: 767px)");
    expect(styles).toContain('button:not([role="checkbox"]):not([role="switch"])');
    expect(styles).toContain("min-width: 2.75rem");
    expect(styles).not.toContain("td button");
  });

  it("uses AA foregrounds on primary and stamp surfaces in both themes", () => {
    // Light: sheet on chalkboard green 7.86:1, sheet on stamp red 6.26:1.
    // Dark: night-ink text on the lightened green 7.67:1, on stamp 6.78:1.
    expect(styles).toContain("--primary-foreground: oklch(1 0 0)"); // white on chalkboard green
    expect(styles).toContain("--primary-foreground: oklch(0.236 0.031 162.3)");
    expect(styles).toContain("--destructive-foreground: oklch(0.216 0.042 35)");
    // Field boundaries stay identifiable (>= 3:1) in both themes.
    expect(styles).toContain("--input: oklch(0.593 0.05 89)");
    expect(styles).toContain("--input: oklch(0.663 0.021 152.6)");
  });

  it("respects forced-colors and reduced motion, and stamps only when welcome", () => {
    expect(styles).toContain("@media (forced-colors: active)");
    expect(styles).toContain("outline: 2px solid Highlight !important");
    expect(styles).toContain("@utility stamp-in");
    expect(styles).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("prints as an official form: light tokens forced, heads repeat, rows unbroken", () => {
    expect(styles).toContain("@media print");
    expect(styles).toContain("display: table-header-group");
    expect(styles).toContain("break-inside: avoid");
    const shell = read("components/app/AppShell.tsx");
    expect(shell).toContain("print:hidden");
    expect(shell).toContain("print:max-w-none");
  });

  it("gives the shell a skip link, a main landmark and a pressed theme toggle", () => {
    const shell = read("components/app/AppShell.tsx");
    expect(shell).toContain('href="#main-content"');
    expect(shell).toContain('id="main-content"');
    expect(shell).toContain('aria-pressed={theme === "dark"}');
    expect(shell).toContain("min-h-dvh");
    expect(shell).not.toContain("backdrop-blur");
    expect(shell).not.toContain("tracking-wide");
  });

  it("keeps select text at 16px on mobile and pictured 48px buttons", () => {
    expect(read("components/ui/select.tsx")).toContain("text-base");
    expect(read("components/ui/button-variants.ts")).toContain('icon: "size-12"');
    expect(read("components/ui/button-variants.ts")).toContain('default: "h-12 px-5 py-2"');
  });

  it("makes wide register tables a labelled, focusable scroll region", () => {
    const table = read("components/ui/table.tsx");
    expect(table).toContain('role="region"');
    expect(table).toContain("tabIndex={0}");
    expect(table).toContain('t("common.scrollableTable")');
    expect(table).not.toContain("pr-0");
  });
});

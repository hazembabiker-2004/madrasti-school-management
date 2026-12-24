import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const styles = read("src/styles.css");

describe("«دفتر المدرسة» identity tokens", () => {
  it("derives the palette from paper, ink, chalkboard green and stamp red", () => {
    expect(styles).toContain("--background: oklch(0.959 0.014 84.6)"); // paper #F6F1E7
    expect(styles).toContain("--foreground: oklch(0.275 0.02 169.2)"); // ink #1E2B26
    expect(styles).toContain("--primary: oklch(0.423 0.088 157.2)"); // green #175C3A
    expect(styles).toContain("--stamp: oklch(0.503 0.148 31.8)"); // stamp #A83A28
    expect(styles).toContain("--background: oklch(0.21 0.011 163.7)"); // night ink
    expect(styles).not.toContain("deep navy, modern blue");
    expect(styles).not.toContain("oklch(0.5 0.19 258)"); // old SaaS blue
  });

  it("keeps paper geometry: small radii, hairline lift, named notebook patterns", () => {
    expect(styles).toContain("--radius: 0.375rem");
    expect(styles).toContain("@utility notebook-surface");
    expect(styles).toContain("@utility ledger-margin");
    expect(styles).toContain("@utility double-rule");
    expect(styles).toContain("@utility stamp-outline");
    expect(styles).toContain("border-inline-start: 3px solid");
  });

  it("draws the brand as a register page, not a generic open book", () => {
    const brand = read("src/components/app/Brand.tsx");
    expect(brand).toContain("stroke-stamp");
    expect(brand).toContain("stroke-brass");
    expect(brand).toContain('rx="10"');
  });
});

describe("design22 surfaces carry no generic AI skin", () => {
  const surfaces = [
    "src/routes/org/registration.tsx",
    "src/routes/org/audit.tsx",
    "src/routes/org/branding.tsx",
    "src/routes/org/subscription.tsx",
  ];
  it.each(surfaces)("%s uses notebook patterns without gradients or bubble cards", (path) => {
    const source = read(path);
    expect(source).toContain("notebook-surface");
    expect(source).not.toContain("rounded-3xl");
    expect(source).not.toContain("bg-gradient");
    expect(source).not.toContain("shadow-[var(--shadow-card)]");
    expect(source).not.toContain("tracking-tight");
  });

  it("keeps the engineering mechanisms of the old polish", () => {
    const registration = read("src/routes/org/registration.tsx");
    expect(registration).toContain('aria-live="polite"');
    expect(registration).toContain("tabular-nums");
    expect(registration).toContain("min-h-11");
    const audit = read("src/routes/org/audit.tsx");
    expect(audit).toContain('aria-live="polite"');
    expect(audit).toContain("h-11 w-56");
  });
});

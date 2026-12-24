import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(`src/${path}`, "utf8");
const styles = read("styles.css");

describe("mobile / accessibility / dark / motion polish", () => {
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

  it("uses AA dark-mode foregrounds for primary and destructive surfaces", () => {
    expect(styles).toContain("--primary-foreground: oklch(0.15 0.04 262)");
    expect(styles).toContain("--destructive-foreground: oklch(0.16 0.03 25)");
  });

  it("gives alert dialogs the same mobile bounds as dialogs", () => {
    const alert = read("components/ui/alert-dialog.tsx");
    expect(alert).toContain("max-h-[92dvh]");
    expect(alert).toContain("w-[calc(100%-2rem)]");
    expect(alert).not.toContain("sm:space-x-2");
  });

  it("keeps select text at 16px on mobile and icon buttons at 44px", () => {
    expect(read("components/ui/select.tsx")).toContain("text-base");
    expect(read("components/ui/button-variants.ts")).toContain('icon: "size-11"');
  });
});

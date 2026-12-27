// Download page in its published state (g-tech §6-9): with both
// variants filled from one measured build, the page must show both
// https download buttons with size, version and both SHA-256
// fingerprints (file + signing certificate). The real
// This test's module mock pins its own filled values.
import { render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: unknown) => ({ options, path }),
  Link: ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => (
    <a href={typeof to === "string" ? to : "#"} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/downloads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/downloads")>();
  const filled = (variant: "lite" | "modern", minAndroid: string) => ({
    variant,
    url: `https://madrasti-azure.vercel.app/downloads/madrasti-${variant}-1.0.0.apk`,
    sizeMiB: variant === "lite" ? 42 : 38.1,
    sha256: (variant === "lite" ? "a" : "c").repeat(64),
    signingCertSha256: "b".repeat(64),
    minAndroid,
    version: "1.0.0",
  });
  return { ...actual, ANDROID_DOWNLOADS: [filled("lite", "8.0"), filled("modern", "11")] };
});

import i18n from "@/lib/i18n";
import { Route as DownloadRoute } from "@/routes/download";

function pageComponent(route: { path: string; options: unknown }): ComponentType {
  const options = route.options as { component?: unknown };
  if (typeof options.component !== "function") throw new Error(`${route.path} has no component`);
  return options.component as ComponentType;
}

describe("download page with both variants published", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ar");
  });

  it("shows both https buttons, sizes, version and both fingerprints", () => {
    const Page = pageComponent(DownloadRoute);
    const { container } = render(<Page />);
    const links = container.querySelectorAll("a[download]");
    expect(links).toHaveLength(2);
    expect(links[0]?.getAttribute("href")).toBe(
      "https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.0.0.apk",
    );
    expect(links[1]?.getAttribute("href")).toBe(
      "https://madrasti-azure.vercel.app/downloads/madrasti-modern-1.0.0.apk",
    );
    expect(screen.queryByText("قيد التجهيز")).toBeNull();
    // Whole-number sizes keep one decimal: 42.0 MiB, never "42 MiB".
    expect(screen.getByText(/42\.0 MiB/)).toBeInTheDocument();
    expect(screen.getByText(/38\.1 MiB/)).toBeInTheDocument();
    expect(screen.getAllByText(/الإصدار 1\.0\.0/)).toHaveLength(2);
    expect(screen.getAllByText("a".repeat(64))).toHaveLength(1);
    expect(screen.getAllByText("c".repeat(64))).toHaveLength(1);
    expect(screen.getAllByText("b".repeat(64))).toHaveLength(2);
    expect(screen.getAllByText(/بصمة ختم المطوّر الرقمية/)).toHaveLength(2);
    // Fingerprints fold inside the verify slip, not a table.
    expect(container.querySelectorAll("details")).toHaveLength(2);
    expect(container.querySelector("table")).toBeNull();
  });
});

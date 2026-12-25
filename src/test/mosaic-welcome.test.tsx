// Mosaic welcome (Front-end wave319): the organization name assembles
// tile by tile beside «دفتر» on every loading surface and the welcome
// sheet. jsdom only — motion itself is CSS and collapses under the
// global prefers-reduced-motion rule in styles.css.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WelcomeMosaic } from "@/components/app/MosaicWelcome";
import { mosaicTiles } from "@/lib/mosaic";
import { LoadingState } from "@/components/app/states";
import "@/lib/i18n";

describe("mosaicTiles", () => {
  it("splits Arabic and Latin names into perceived characters", () => {
    expect(mosaicTiles("النور")).toEqual(["ا", "ل", "ن", "و", "ر"]);
    expect(mosaicTiles("Al-Noor")).toHaveLength(7);
  });

  it("caps very long names for weak phones and trims empties", () => {
    const tiles = mosaicTiles("م".repeat(80));
    expect(tiles).toHaveLength(32);
    expect(tiles.at(-1)).toBe("…");
    expect(mosaicTiles("   ")).toEqual([]);
  });
});

describe("WelcomeMosaic", () => {
  it("announces the whole organization name once, tiles hidden", () => {
    const { container } = render(
      <WelcomeMosaic orgName="مدرسة النور" greeting="أهلاً بك في" hint="جارٍ التحميل…" />,
    );
    expect(screen.getByRole("img", { name: "مدرسة النور" })).toBeInTheDocument();
    // Per-word tiles keep Arabic letters joined inside each word.
    const tiles = container.querySelectorAll(".mosaic-tile");
    expect(tiles).toHaveLength(2);
    expect(tiles[0]?.textContent).toContain("مدرسة");
    expect(tiles[1]?.textContent).toContain("النور");
    expect(screen.getByText("أهلاً بك في")).toBeInTheDocument();
  });

  it("falls back to the app name before sign-in, never another org", () => {
    render(<WelcomeMosaic compact hint="جارٍ التحميل…" />);
    expect(screen.getByRole("img", { name: "مدرستي" })).toBeInTheDocument();
  });
});

describe("LoadingState mosaic greeting", () => {
  it("every loading surface greets with the organization mosaic", () => {
    render(<LoadingState orgName="مدرسة النور" label="جارٍ جلب الحضور…" />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("img", { name: "مدرسة النور" })).toBeInTheDocument();
    expect(status).toHaveTextContent("جارٍ جلب الحضور…");
  });
});

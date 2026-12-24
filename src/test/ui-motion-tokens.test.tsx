// Design 13 / PR #40 motion tokens, ported onto the notebook identity
// (wave302 team A). PR #40 was closed without landing, so these pins keep
// the unified enter/exit curves, RTL logical offsets and local
// reduced-motion cancellation from silently regressing again, while also
// pinning the newer notebook surfaces the port must not overwrite.
import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const read = (name: string) => readFileSync(`src/components/ui/${name}.tsx`, "utf8");

const ENTER =
  "data-[state=open]:animation-duration-200 data-[state=open]:ease-[cubic-bezier(0.16,1,0.3,1)]";
const EXIT =
  "data-[state=closed]:animation-duration-150 data-[state=closed]:ease-[cubic-bezier(0.5,0,0.75,0)]";
const OVERLAYS = ["dialog", "alert-dialog", "dropdown-menu", "popover", "accordion", "sheet"];
const ALL_TEN = [
  "dialog",
  "alert-dialog",
  "dropdown-menu",
  "popover",
  "tooltip",
  "tabs",
  "accordion",
  "sheet",
  "drawer",
  "sonner",
];

describe("design13 motion tokens on main (PR #40 port)", () => {
  it("every overlay carries the unified enter/exit curves and local reduced-motion cancel", () => {
    for (const name of OVERLAYS) {
      const source = read(name);
      expect(source, name).toContain(ENTER);
      expect(source, name).toContain(EXIT);
      expect(source, name).toContain("motion-reduce:animate-none");
    }
  });

  it("no component keeps the old harsh zoom-95; gentle zoom-98 replaces it", () => {
    for (const name of ALL_TEN) {
      expect(read(name), name).not.toContain("zoom-in-95");
      expect(read(name), name).not.toContain("zoom-out-95");
    }
    for (const name of ["dialog", "alert-dialog", "dropdown-menu", "popover", "tooltip"]) {
      expect(read(name), name).toContain("zoom-in-98");
    }
  });

  it("dialogs slide 8px in and 4px out; menus slide out toward their source", () => {
    for (const name of ["dialog", "alert-dialog"]) {
      expect(read(name), name).toContain("data-[state=open]:slide-in-from-bottom-2");
      expect(read(name), name).toContain("data-[state=closed]:slide-out-to-bottom-1");
    }
    for (const name of ["dropdown-menu", "popover"]) {
      expect(read(name), name).toContain(
        "data-[state=closed]:data-[side=bottom]:slide-out-to-top-1",
      );
    }
    const tooltip = read("tooltip");
    expect(tooltip).toContain("animation-duration-150");
    expect(tooltip).toContain("data-[side=bottom]:slide-in-from-top-1");
    expect(tooltip).toContain("motion-reduce:animate-none");
  });

  it("sheet and drawer use the slower 250/200 surface timing, not 500/300", () => {
    const sheet = read("sheet");
    expect(sheet).toContain("data-[state=open]:animation-duration-250");
    expect(sheet).toContain("data-[state=closed]:animation-duration-200");
    expect(sheet).not.toContain("duration-500");
    const drawer = read("drawer");
    expect(drawer).toContain("data-[state=open]:animation-duration-250");
    expect(drawer).toContain("data-[state=closed]:animation-duration-200");
    expect(drawer).toContain("motion-reduce:[animation-duration:0.01ms]");
  });

  it("drawer never scales the background under reduced motion and tracks changes", () => {
    const drawer = read("drawer");
    expect(drawer).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(drawer).toContain("shouldScaleBackground={shouldScaleBackground && !reducedMotion}");
    expect(drawer).toContain('query.addEventListener("change", onChange)');
    expect(drawer).toContain("useSyncExternalStore");
    expect(drawer).toContain("cursor-grab");
    expect(drawer).toContain("active:cursor-grabbing");
  });

  it("RTL: submenu chevron flips, sheet header is logical, close buttons stay at end-3", () => {
    expect(read("dropdown-menu")).toContain("rtl:rotate-180");
    expect(read("sheet")).toContain("sm:text-start");
    expect(read("sheet")).not.toContain("sm:text-left");
    for (const name of ["dialog", "sheet"]) {
      expect(read(name), name).toContain("absolute end-3 top-3");
    }
  });

  it("menu items transition colour only (100ms) and indicators zoom in", () => {
    const menu = read("dropdown-menu");
    expect(menu.match(/transition-colors duration-100 ease-out/g)).toHaveLength(4);
    expect(menu.match(/zoom-in-75 animation-duration-150/g)).toHaveLength(2);
    expect(menu).toContain("motion-reduce:transition-none");
  });

  it("tabs and accordion triggers give press feedback cancelled under reduced motion", () => {
    const tabs = read("tabs");
    expect(tabs).toContain("active:scale-[0.98]");
    expect(tabs).toContain("motion-reduce:active:scale-100");
    expect(tabs).toContain("animate-in fade-in-0 slide-in-from-bottom-1 animation-duration-200");
    const accordion = read("accordion");
    expect(accordion).toContain("focus-visible:ring-2 focus-visible:ring-ring");
    expect(accordion).not.toContain("transition-all");
  });

  it("sonner toast and its buttons stop transitioning under reduced motion", () => {
    const sonner = read("sonner");
    expect(sonner.match(/motion-reduce:transition-none/g)).toHaveLength(4);
    expect(sonner).toContain("closeButton:");
    expect(sonner).toContain("active:scale-95");
  });

  it("notebook identity is preserved: pop shadow, double rule, ink overlay, 44px targets", () => {
    for (const name of ["dialog", "alert-dialog", "dropdown-menu", "popover", "sheet", "sonner"]) {
      expect(read(name), name).toContain("shadow-[var(--shadow-pop)]");
    }
    for (const name of ["dialog", "alert-dialog"]) {
      expect(read(name), name).toContain("bg-foreground/50");
      expect(read(name), name).not.toContain("bg-black/80");
      expect(read(name), name).toContain("double-rule");
    }
    expect(read("dialog")).toContain("size-11");
    expect(read("tabs")).toContain("min-h-11");
    // Alert actions already press via buttonVariants motion-safe scale;
    // the port must not stack a second scale on them.
    expect(read("alert-dialog")).not.toContain("active:scale");
    expect(readFileSync("src/components/ui/button-variants.ts", "utf8")).toContain(
      "motion-safe:active:scale-[0.98]",
    );
  });

  it("renders tabs and accordion with the motion classes applied", () => {
    render(
      <>
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">الأول</TabsTrigger>
          </TabsList>
          <TabsContent value="a">محتوى</TabsContent>
        </Tabs>
        <Accordion type="single" collapsible defaultValue="x">
          <AccordionItem value="x">
            <AccordionTrigger>عنوان</AccordionTrigger>
            <AccordionContent>نص</AccordionContent>
          </AccordionItem>
        </Accordion>
      </>,
    );
    expect(screen.getByRole("tab", { name: "الأول" }).className).toContain("active:scale-[0.98]");
    expect(screen.getByText("محتوى").className).toContain("motion-reduce:animate-none");
    expect(screen.getByRole("button", { name: "عنوان" }).className).toContain(
      "focus-visible:ring-2",
    );
  });
});

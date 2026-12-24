// Design 13 micro-motion (PR #40, closed unmerged) ported onto the
// «دفتر المدرسة» identity: unified enter/exit tokens, logical RTL
// offsets and a local reduced-motion cancellation in every overlay
// component, on top of the global rule in styles.css. Source pins
// cover the ten ui files; renders prove the tokens reach the DOM and
// the drawer stops scaling the page under reduced motion.
import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import "@/lib/i18n";

const read = (path: string) => readFileSync(path, "utf8");
const ui = (name: string) => read(`src/components/ui/${name}.tsx`);

const ENTER_EASE = "ease-[cubic-bezier(0.16,1,0.3,1)]";
const EXIT_EASE = "ease-[cubic-bezier(0.5,0,0.75,0)]";

describe("design13 motion tokens in the ten ui components", () => {
  it("enters in 200ms and exits in 150ms with the unified curves", () => {
    for (const name of ["dialog", "alert-dialog", "dropdown-menu", "popover", "accordion"]) {
      const source = ui(name);
      expect(source, name).toContain("data-[state=open]:animation-duration-200");
      expect(source, name).toContain("data-[state=closed]:animation-duration-150");
      expect(source, name).toContain(`data-[state=open]:${ENTER_EASE}`);
      expect(source, name).toContain(`data-[state=closed]:${EXIT_EASE}`);
    }
    // Sheet and drawer slide further, so they keep 250/200.
    for (const name of ["sheet", "drawer"]) {
      const source = ui(name);
      expect(source, name).toContain("data-[state=open]:animation-duration-250");
      expect(source, name).toContain("data-[state=closed]:animation-duration-200");
    }
    expect(ui("sheet")).toContain(`data-[state=open]:${ENTER_EASE}`);
    // Tooltip is a glance, not a surface: 150ms both ways.
    expect(ui("tooltip")).toContain("animation-duration-150");
    expect(ui("tooltip")).toContain(ENTER_EASE);
    expect(ui("tabs")).toContain("animation-duration-200");
    expect(ui("tabs")).toContain(ENTER_EASE);
  });

  it("zooms gently to 98% and slides 4-8px from the source side", () => {
    for (const name of ["dialog", "alert-dialog", "dropdown-menu", "popover", "tooltip"]) {
      const source = ui(name);
      expect(source, name).toContain("zoom-in-98");
      expect(source, name).toContain("zoom-out-98");
      expect(source, name).not.toContain("zoom-in-95");
      expect(source, name).not.toContain("zoom-out-95");
    }
    expect(ui("dialog")).toContain("data-[state=open]:slide-in-from-bottom-2");
    expect(ui("dialog")).toContain("data-[state=closed]:slide-out-to-bottom-1");
    expect(ui("popover")).toContain("data-[state=closed]:data-[side=bottom]:slide-out-to-top-1");
    expect(ui("tooltip")).toContain("data-[side=bottom]:slide-in-from-top-1");
  });

  it("cancels motion locally under prefers-reduced-motion in every component", () => {
    for (const name of [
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
    ]) {
      expect(ui(name), name).toContain("motion-reduce:");
    }
    for (const name of ["dialog", "alert-dialog", "dropdown-menu", "popover", "tooltip", "sheet"]) {
      expect(ui(name), name).toContain("motion-reduce:animate-none");
    }
    expect(ui("drawer")).toContain("motion-reduce:[animation-duration:0.01ms]");
    expect(ui("drawer")).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(ui("drawer")).toContain(
      "shouldScaleBackground={shouldScaleBackground && !reducedMotion}",
    );
    expect(ui("sonner")).toContain("motion-reduce:transition-none");
    expect(ui("sonner")).toContain("closeButton:");
  });

  it("uses logical RTL offsets, never physical ones, for the ported parts", () => {
    expect(ui("dropdown-menu")).toContain("rtl:rotate-180");
    expect(ui("dropdown-menu")).toContain("ms-auto");
    expect(ui("dialog")).toContain("absolute end-3 top-3");
    expect(ui("sheet")).toContain("absolute end-3 top-3");
    expect(ui("sheet")).toContain("sm:text-start");
    expect(ui("sheet")).not.toContain("sm:text-left");
    for (const name of ["dialog", "alert-dialog", "sheet"]) {
      expect(ui(name), name).not.toContain("space-x");
    }
  });

  it("keeps dense keyboard navigation still: menu items only fade colour in 100ms", () => {
    const menu = ui("dropdown-menu");
    expect(menu.match(/transition-colors duration-100 ease-out/g)?.length).toBeGreaterThanOrEqual(
      3,
    );
    expect(menu).toContain("active:bg-accent/70");
    expect(menu).toContain("zoom-in-75");
  });

  it("gives the accordion trigger the focus ring it was missing", () => {
    const accordion = ui("accordion");
    expect(accordion).toContain("focus-visible:ring-2 focus-visible:ring-ring");
    expect(accordion).not.toContain("transition-all");
  });

  it("keeps the notebook surfaces the motion sits on", () => {
    for (const name of ["dialog", "alert-dialog"]) {
      expect(ui(name), name).toContain("bg-card");
      expect(ui(name), name).toContain("shadow-[var(--shadow-pop)]");
      expect(ui(name), name).toContain("double-rule");
    }
    expect(ui("tabs")).toContain("data-[state=active]:bg-card");
    expect(ui("sheet")).toContain("shadow-[var(--shadow-pop)]");
    expect(ui("sonner")).toContain("shadow-[var(--shadow-pop)]");
  });
});

describe("design13 motion reaches the DOM", () => {
  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {},
      }),
    });
  });

  it("dialog content carries the enter token and reduced-motion cancel", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>عنوان</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("data-[state=open]:animation-duration-200");
    expect(dialog.className).toContain("data-[state=open]:zoom-in-98");
    expect(dialog.className).toContain("motion-reduce:animate-none");
  });

  it("tabs trigger and panel carry the press and enter tokens", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">أ</TabsTrigger>
          <TabsTrigger value="b">ب</TabsTrigger>
        </TabsList>
        <TabsContent value="a">محتوى أ</TabsContent>
        <TabsContent value="b">محتوى ب</TabsContent>
      </Tabs>,
    );
    const trigger = screen.getByRole("tab", { name: "أ" });
    expect(trigger.className).toContain("active:scale-[0.98]");
    expect(trigger.className).toContain("motion-reduce:active:scale-100");
    expect(screen.getByRole("tabpanel").className).toContain("animation-duration-200");
  });

  it("accordion trigger is focus-visible and its chevron eases", () => {
    render(
      <Accordion type="single" collapsible>
        <AccordionItem value="a">
          <AccordionTrigger>سؤال</AccordionTrigger>
          <AccordionContent>جواب</AccordionContent>
        </AccordionItem>
      </Accordion>,
    );
    const trigger = screen.getByRole("button", { name: "سؤال" });
    expect(trigger.className).toContain("focus-visible:ring-2");
    expect(trigger.querySelector("svg")?.getAttribute("class")).toContain(
      "motion-reduce:transition-none",
    );
  });

  it("drawer does not scale the page behind it under reduced motion", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {},
      }),
    });
    const { container } = render(
      <div data-vaul-drawer-wrapper="">
        <Drawer open>
          <DrawerContent>
            <DrawerTitle>درج</DrawerTitle>
          </DrawerContent>
        </Drawer>
      </div>,
    );
    const wrapper = container.querySelector("[data-vaul-drawer-wrapper]") as HTMLElement;
    expect(wrapper.getAttribute("style") ?? "").not.toContain("scale(");
  });

  it("drawer handle advertises the grab and content keeps the 250ms token", () => {
    render(
      <Drawer open>
        <DrawerContent>
          <DrawerTitle>درج</DrawerTitle>
        </DrawerContent>
      </Drawer>,
    );
    const drawer = screen.getByRole("dialog");
    expect(drawer.className).toContain("data-[state=open]:animation-duration-250");
    expect(drawer.querySelector(".cursor-grab")).not.toBeNull();
  });
});

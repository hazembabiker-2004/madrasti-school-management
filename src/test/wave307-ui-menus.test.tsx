// Wave-307 coverage: the last unexecuted ui primitives — context menu,
// menubar and carousel. Driven the way a user drives them (right-click,
// menu trigger click, item selection, previous/next buttons with their
// Arabic screen-reader labels). jsdom only.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarGroup,
  MenubarItem,
  MenubarLabel,
  MenubarMenu,
  MenubarRadioGroup,
  MenubarRadioItem,
  MenubarSeparator,
  MenubarShortcut,
  MenubarTrigger,
} from "@/components/ui/menubar";
import "@/lib/i18n";
import { ar } from "@/locales/ar";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
  root = null;
  rootMargin = "";
  thresholds = [];
} as typeof IntersectionObserver;
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};

describe("context menu", () => {
  it("opens on right-click and runs the chosen item", async () => {
    const onSelect = vi.fn();
    render(
      <ContextMenu>
        <ContextMenuTrigger>صف الطالب أحمد</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuLabel>إجراءات</ContextMenuLabel>
          <ContextMenuGroup>
            <ContextMenuItem onSelect={onSelect}>
              تعديل
              <ContextMenuShortcut>⌘E</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled>حذف</ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuCheckboxItem checked>إظهار في القائمة</ContextMenuCheckboxItem>
          <ContextMenuRadioGroup value="active">
            <ContextMenuRadioItem value="active">نشط</ContextMenuRadioItem>
            <ContextMenuRadioItem value="suspended">موقوف</ContextMenuRadioItem>
          </ContextMenuRadioGroup>
        </ContextMenuContent>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByText("صف الطالب أحمد"));
    const edit = await screen.findByRole("menuitem", { name: /تعديل/ });
    expect(screen.getByText("إجراءات")).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: "إظهار في القائمة" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("menuitemradio", { name: "نشط" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "حذف" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(edit);
    expect(onSelect).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });
});

describe("menubar", () => {
  it("opens a menu from its trigger and runs the chosen item", async () => {
    const onSelect = vi.fn();
    render(
      <Menubar>
        <MenubarMenu>
          <MenubarTrigger>ملف</MenubarTrigger>
          <MenubarContent>
            <MenubarLabel>الطلاب</MenubarLabel>
            <MenubarGroup>
              <MenubarItem onSelect={onSelect}>
                طالب جديد
                <MenubarShortcut>⌘N</MenubarShortcut>
              </MenubarItem>
              <MenubarItem disabled>استيراد</MenubarItem>
            </MenubarGroup>
            <MenubarSeparator />
            <MenubarCheckboxItem checked={false}>إظهار الشريط</MenubarCheckboxItem>
            <MenubarRadioGroup value="grid">
              <MenubarRadioItem value="grid">شبكة</MenubarRadioItem>
              <MenubarRadioItem value="list">قائمة</MenubarRadioItem>
            </MenubarRadioGroup>
          </MenubarContent>
        </MenubarMenu>
        <MenubarMenu>
          <MenubarTrigger>عرض</MenubarTrigger>
          <MenubarContent>
            <MenubarItem>تكبير</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>,
    );
    const trigger = screen.getByRole("menuitem", { name: "ملف" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const newStudent = await screen.findByRole("menuitem", { name: /طالب جديد/ });
    expect(screen.getByText("الطلاب")).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: "إظهار الشريط" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("menuitemradio", { name: "شبكة" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(newStudent);
    expect(onSelect).toHaveBeenCalled();
  });
});

describe("carousel", () => {
  it("renders slides in a labelled region with Arabic prev/next controls", () => {
    render(
      <Carousel aria-label="صور المدرسة">
        <CarouselContent>
          <CarouselItem>الشريحة الأولى</CarouselItem>
          <CarouselItem>الشريحة الثانية</CarouselItem>
          <CarouselItem>الشريحة الثالثة</CarouselItem>
        </CarouselContent>
        <CarouselPrevious />
        <CarouselNext />
      </Carousel>,
    );
    expect(screen.getByRole("region", { name: "صور المدرسة" })).toBeInTheDocument();
    expect(screen.getByText("الشريحة الأولى")).toBeInTheDocument();
    expect(screen.getByText("الشريحة الثالثة")).toBeInTheDocument();
    const previous = screen.getByRole("button", { name: ar.common.previousSlide });
    const next = screen.getByRole("button", { name: ar.common.nextSlide });
    // At the first slide there is nowhere to go back to.
    expect(previous).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("region", { name: "صور المدرسة" }), {
      key: "ArrowRight",
    });
    expect(next).toBeInTheDocument();
  });

  it("vertical orientation renders and keeps its controls", () => {
    render(
      <Carousel orientation="vertical" aria-label="إعلانات">
        <CarouselContent>
          <CarouselItem>إعلان واحد</CarouselItem>
        </CarouselContent>
        <CarouselPrevious />
        <CarouselNext />
      </Carousel>,
    );
    expect(screen.getByText("إعلان واحد")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ar.common.nextSlide })).toBeInTheDocument();
  });
});

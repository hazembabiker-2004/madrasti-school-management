// Wave-307 coverage: ui primitives that no route or test executed yet
// (breadcrumb, radio/toggle/slider controls, popover/tooltip/hover-card,
// sheet, calendar, form wiring, OTP input, navigation menu, command
// palette, drawer, resizable panels, sidebar, avatar/aspect/scroll/sonner).
// Each test drives the real interaction a user would — clicking, typing,
// keyboard, submit — and asserts the accessible state or callback, in
// Arabic where the primitive localizes itself. jsdom only; the few
// browser APIs Radix/cmdk measure with are stubbed below.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { describe, expect, it, vi } from "vitest";

import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Calendar } from "@/components/ui/calendar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuIndicator,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  NavigationMenuViewport,
} from "@/components/ui/navigation-menu";
import { navigationMenuTriggerStyle } from "@/components/ui/navigation-menu-variants";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarInput,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Slider } from "@/components/ui/slider";
import { Toaster } from "@/components/ui/sonner";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import "@/lib/i18n";
import { ar } from "@/locales/ar";

// Radix/cmdk measure with these; jsdom implements none of them.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};

describe("breadcrumb", () => {
  it("labels the nav in Arabic and marks the current page", () => {
    render(
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/org">المدرسة</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbEllipsis />
          </BreadcrumbItem>
          <BreadcrumbSeparator>/</BreadcrumbSeparator>
          <BreadcrumbItem>
            <BreadcrumbPage>الطلاب</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>,
    );
    expect(screen.getByRole("navigation", { name: ar.common.breadcrumb })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "المدرسة" })).toHaveAttribute("href", "/org");
    const page = screen.getByText("الطلاب");
    expect(page).toHaveAttribute("aria-current", "page");
    expect(page).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(ar.common.more)).toHaveClass("sr-only");
  });

  it("BreadcrumbLink asChild delegates to its child element", () => {
    render(
      <BreadcrumbLink asChild>
        <a href="/org/students">كل الطلاب</a>
      </BreadcrumbLink>,
    );
    expect(screen.getByRole("link", { name: "كل الطلاب" })).toHaveAttribute(
      "href",
      "/org/students",
    );
  });
});

describe("avatar and aspect ratio", () => {
  it("shows the fallback initials while no image has loaded", () => {
    render(
      <Avatar>
        <AvatarImage src="/missing.png" alt="صورة الطالب" />
        <AvatarFallback>ح ب</AvatarFallback>
      </Avatar>,
    );
    expect(screen.getByText("ح ب")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("AspectRatio reserves the requested ratio for its child", () => {
    const { container } = render(
      <AspectRatio ratio={16 / 9}>
        <div>شعار المدرسة</div>
      </AspectRatio>,
    );
    expect(screen.getByText("شعار المدرسة")).toBeInTheDocument();
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.style.paddingBottom).toBe("56.25%");
  });
});

describe("collapsible", () => {
  it("toggles content and aria-expanded from the trigger", () => {
    render(
      <Collapsible>
        <CollapsibleTrigger>تفاصيل الرسوم</CollapsibleTrigger>
        <CollapsibleContent>رسوم الفصل الأول</CollapsibleContent>
      </Collapsible>,
    );
    const trigger = screen.getByRole("button", { name: "تفاصيل الرسوم" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("رسوم الفصل الأول")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("رسوم الفصل الأول")).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.queryByText("رسوم الفصل الأول")).not.toBeInTheDocument();
  });
});

describe("radio group", () => {
  it("selects on click, reports the value and honours disabled items", () => {
    const onValueChange = vi.fn();
    render(
      <RadioGroup defaultValue="cash" onValueChange={onValueChange} aria-label="طريقة الدفع">
        <label>
          <RadioGroupItem value="cash" /> نقداً
        </label>
        <label>
          <RadioGroupItem value="transfer" /> تحويل
        </label>
        <label>
          <RadioGroupItem value="card" disabled /> بطاقة
        </label>
      </RadioGroup>,
    );
    const cash = screen.getByRole("radio", { name: "نقداً" });
    const transfer = screen.getByRole("radio", { name: "تحويل" });
    expect(cash).toHaveAttribute("aria-checked", "true");
    fireEvent.click(transfer);
    expect(onValueChange).toHaveBeenCalledWith("transfer");
    expect(transfer).toHaveAttribute("aria-checked", "true");
    expect(cash).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("radio", { name: "بطاقة" })).toBeDisabled();
  });
});

describe("toggle and toggle group", () => {
  it("Toggle flips aria-pressed and reports changes with variant/size classes", () => {
    const onPressedChange = vi.fn();
    render(
      <Toggle variant="outline" size="sm" onPressedChange={onPressedChange} aria-label="غامق">
        ب
      </Toggle>,
    );
    const toggle = screen.getByRole("button", { name: "غامق" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).toHaveClass("border-input");
    expect(toggle).toHaveClass("h-8");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(onPressedChange).toHaveBeenCalledWith(true);
  });

  it("ToggleGroup single-select moves the on state between items", () => {
    const onValueChange = vi.fn();
    render(
      <ToggleGroup type="single" variant="outline" onValueChange={onValueChange}>
        <ToggleGroupItem value="day">يومي</ToggleGroupItem>
        <ToggleGroupItem value="week">أسبوعي</ToggleGroupItem>
      </ToggleGroup>,
    );
    const day = screen.getByRole("radio", { name: "يومي" });
    const week = screen.getByRole("radio", { name: "أسبوعي" });
    expect(day).toHaveClass("border-input");
    fireEvent.click(day);
    expect(day).toHaveAttribute("data-state", "on");
    fireEvent.click(week);
    expect(week).toHaveAttribute("data-state", "on");
    expect(day).toHaveAttribute("data-state", "off");
    expect(onValueChange).toHaveBeenLastCalledWith("week");
  });
});

describe("slider", () => {
  it("exposes its value as a slider and steps with arrow keys", () => {
    const onValueChange = vi.fn();
    render(
      <Slider
        defaultValue={[40]}
        min={0}
        max={100}
        step={5}
        onValueChange={onValueChange}
        aria-label="نسبة الخصم"
      />,
    );
    const thumb = screen.getByRole("slider");
    expect(thumb).toHaveAttribute("aria-valuenow", "40");
    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    expect(onValueChange).toHaveBeenCalledWith([45]);
    expect(thumb).toHaveAttribute("aria-valuenow", "45");
    fireEvent.keyDown(thumb, { key: "Home" });
    expect(thumb).toHaveAttribute("aria-valuenow", "0");
  });
});

describe("popover, tooltip and hover card", () => {
  it("Popover opens from its trigger and closes on Escape", async () => {
    render(
      <Popover>
        <PopoverAnchor>
          <span>مرساة</span>
        </PopoverAnchor>
        <PopoverTrigger>خيارات</PopoverTrigger>
        <PopoverContent>محتوى الخيارات</PopoverContent>
      </Popover>,
    );
    expect(screen.queryByText("محتوى الخيارات")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "خيارات" }));
    expect(await screen.findByText("محتوى الخيارات")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("محتوى الخيارات")).not.toBeInTheDocument());
  });

  it("Tooltip appears when its trigger receives focus", async () => {
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger>حفظ</TooltipTrigger>
          <TooltipContent>حفظ التغييرات</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    fireEvent.focus(screen.getByRole("button", { name: "حفظ" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("حفظ التغييرات");
  });

  it("HoverCard renders its content when open", () => {
    render(
      <HoverCard open>
        <HoverCardTrigger href="/org/students/1">أحمد محمد</HoverCardTrigger>
        <HoverCardContent>طالب في الصف الخامس</HoverCardContent>
      </HoverCard>,
    );
    expect(screen.getByRole("link", { name: "أحمد محمد" })).toHaveAttribute(
      "href",
      "/org/students/1",
    );
    expect(screen.getByText("طالب في الصف الخامس")).toBeInTheDocument();
  });
});

describe("sheet", () => {
  it("opens as a dialog from the trigger and closes via its Arabic close button", async () => {
    render(
      <Sheet>
        <SheetTrigger>فتح الفلاتر</SheetTrigger>
        <SheetContent side="left">
          <SheetHeader>
            <SheetTitle>فلاتر الطلاب</SheetTitle>
            <SheetDescription>صفِّ حسب الصف والفرع</SheetDescription>
          </SheetHeader>
          <SheetFooter>
            <SheetClose>تطبيق</SheetClose>
          </SheetFooter>
        </SheetContent>
      </Sheet>,
    );
    fireEvent.click(screen.getByRole("button", { name: "فتح الفلاتر" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("فلاتر الطلاب");
    expect(dialog).toHaveTextContent("صفِّ حسب الصف والفرع");
    expect(dialog.className).toContain("left-0");
    fireEvent.click(screen.getByRole("button", { name: ar.common.close }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("scroll area and sonner toaster", () => {
  it("ScrollArea renders its viewport content and both scrollbar orientations", () => {
    const { container } = render(
      <ScrollArea className="h-40" type="always">
        <div>قائمة طويلة من الطلاب</div>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>,
    );
    expect(screen.getByText("قائمة طويلة من الطلاب")).toBeInTheDocument();
    expect(container.querySelector('[data-orientation="horizontal"]')).not.toBeNull();
  });

  it("Toaster displays a toast raised through sonner", async () => {
    render(<Toaster />);
    act(() => {
      toast.success("تم حفظ الطالب");
    });
    expect(await screen.findByText("تم حفظ الطالب")).toBeInTheDocument();
  });
});

describe("input OTP", () => {
  it("shows entered digits in slots and reports typing", () => {
    const onChange = vi.fn();
    const { container } = render(
      <InputOTP maxLength={4} value="12" onChange={onChange} aria-label="رمز التحقق">
        <InputOTPGroup>
          <InputOTPSlot index={0} />
          <InputOTPSlot index={1} />
        </InputOTPGroup>
        <InputOTPSeparator />
        <InputOTPGroup>
          <InputOTPSlot index={2} />
          <InputOTPSlot index={3} />
        </InputOTPGroup>
      </InputOTP>,
    );
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByRole("separator")).toBeInTheDocument();
    const input = container.querySelector("input");
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, { target: { value: "1234" } });
    expect(onChange).toHaveBeenCalledWith("1234");
  });
});

describe("calendar", () => {
  it("renders the fixed month with week numbers and reports day selection", () => {
    const onSelect = vi.fn();
    render(
      <Calendar
        mode="single"
        month={new Date(2026, 0, 1)}
        selected={new Date(2026, 0, 15)}
        onSelect={onSelect}
        showWeekNumber
      />,
    );
    expect(screen.getByText(/January 2026/)).toBeInTheDocument();
    const day20 = screen.getByRole("button", { name: /January 20/ });
    fireEvent.click(day20);
    expect(onSelect).toHaveBeenCalled();
    const picked = onSelect.mock.calls[0]?.[0] as Date;
    expect(picked.getFullYear()).toBe(2026);
    expect(picked.getMonth()).toBe(0);
    expect(picked.getDate()).toBe(20);
    const selected = screen.getByRole("button", { name: /January 15/ });
    expect(selected).toHaveAttribute("data-selected-single", "true");
  });
});

describe("form wiring (react-hook-form)", () => {
  function NameForm({ onSubmit }: { onSubmit: (values: { name: string }) => void }) {
    const form = useForm<{ name: string }>({ defaultValues: { name: "" } });
    return (
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)}>
          <FormField
            control={form.control}
            name="name"
            rules={{ required: "الاسم مطلوب" }}
            render={({ field }) => (
              <FormItem>
                <FormLabel>اسم الطالب</FormLabel>
                <FormControl>
                  <Input {...field} />
                </FormControl>
                <FormDescription>كما في شهادة الميلاد</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <button type="submit">حفظ</button>
        </form>
      </Form>
    );
  }

  it("links label, description and error to the input and blocks empty submit", async () => {
    const onSubmit = vi.fn();
    render(<NameForm onSubmit={onSubmit} />);
    const input = screen.getByLabelText("اسم الطالب");
    expect(input.getAttribute("aria-describedby")).toContain("-form-item-description");
    expect(input).toHaveAttribute("aria-invalid", "false");

    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("الاسم مطلوب");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toContain("-form-item-message");
    expect(screen.getByText("كما في شهادة الميلاد")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "سارة خالد" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ name: "سارة خالد" });
  });
});

describe("navigation menu", () => {
  it("opens its content panel with links and a styled trigger", async () => {
    render(
      <NavigationMenu>
        <NavigationMenuList>
          <NavigationMenuItem>
            <NavigationMenuTrigger>المدرسة</NavigationMenuTrigger>
            <NavigationMenuContent>
              <NavigationMenuLink href="/org/students">الطلاب</NavigationMenuLink>
              <NavigationMenuLink href="/org/staff">المعلمون</NavigationMenuLink>
            </NavigationMenuContent>
          </NavigationMenuItem>
          <NavigationMenuIndicator />
        </NavigationMenuList>
        <NavigationMenuViewport />
      </NavigationMenu>,
    );
    const trigger = screen.getByRole("button", { name: "المدرسة" });
    expect(trigger.className).toContain("inline-flex");
    fireEvent.click(trigger);
    const studentLinks = await screen.findAllByRole("link", { name: "الطلاب" });
    expect(studentLinks[0]).toHaveAttribute("href", "/org/students");
    expect(screen.getAllByRole("link", { name: "المعلمون" }).length).toBeGreaterThan(0);
  });

  it("navigationMenuTriggerStyle carries the open-state styling", () => {
    expect(navigationMenuTriggerStyle()).toContain("data-[state=open]:bg-accent/50");
  });
});

describe("command palette", () => {
  it("filters items as the user types, shows empty state and selects", async () => {
    const onSelect = vi.fn();
    render(
      <Command label="بحث سريع">
        <CommandInput placeholder="ابحث…" />
        <CommandList>
          <CommandEmpty>لا نتائج</CommandEmpty>
          <CommandGroup heading="الصفحات">
            <CommandItem value="students" onSelect={onSelect}>
              الطلاب
              <CommandShortcut>⌘S</CommandShortcut>
            </CommandItem>
            <CommandSeparator />
            <CommandItem value="fees">الرسوم</CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>,
    );
    const input = screen.getByPlaceholderText("ابحث…");
    expect(screen.getByText("الصفحات")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "fees" } });
    await waitFor(() => expect(screen.queryByText("الطلاب")).not.toBeInTheDocument());
    expect(screen.getByText("الرسوم")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(await screen.findByText("لا نتائج")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(await screen.findByText("الطلاب"));
    expect(onSelect).toHaveBeenCalledWith("students");
  });
});

describe("drawer", () => {
  it("opens from its trigger with title, description and close action", async () => {
    render(
      <Drawer>
        <DrawerTrigger>فتح الدرج</DrawerTrigger>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>إجراءات الطالب</DrawerTitle>
            <DrawerDescription>اختر إجراءً</DrawerDescription>
          </DrawerHeader>
          <DrawerFooter>
            <DrawerClose>إلغاء</DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>,
    );
    fireEvent.click(screen.getByRole("button", { name: "فتح الدرج" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("إجراءات الطالب");
    expect(dialog).toHaveTextContent("اختر إجراءً");
    fireEvent.click(screen.getByRole("button", { name: "إلغاء" }));
    // Vaul keeps the closed drawer mounted for its exit animation.
    await waitFor(() => expect(dialog).toHaveAttribute("data-state", "closed"));
  });
});

describe("resizable panels", () => {
  it("renders both panels and a keyboard-focusable separator with grip", () => {
    render(
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize={30}>قائمة الصفوف</ResizablePanel>
        <ResizableHandle withHandle aria-label="تغيير العرض" />
        <ResizablePanel defaultSize={70}>تفاصيل الصف</ResizablePanel>
      </ResizablePanelGroup>,
    );
    expect(screen.getByText("قائمة الصفوف")).toBeInTheDocument();
    expect(screen.getByText("تفاصيل الصف")).toBeInTheDocument();
    const separator = screen.getByRole("separator", { name: "تغيير العرض" });
    expect(separator).toHaveAttribute("aria-orientation", "vertical");
  });
});

describe("sidebar", () => {
  it("toggles expanded/collapsed from trigger, rail and keyboard, persisting a cookie", () => {
    const { container } = render(
      <SidebarProvider>
        <Sidebar collapsible="icon">
          <SidebarHeader>
            <SidebarInput placeholder="بحث في القائمة" />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>الإدارة</SidebarGroupLabel>
              <SidebarGroupAction aria-label="إضافة قسم">+</SidebarGroupAction>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton isActive tooltip="الطلاب">
                      الطلاب
                    </SidebarMenuButton>
                    <SidebarMenuBadge>12</SidebarMenuBadge>
                    <SidebarMenuAction aria-label="إجراءات الطلاب">…</SidebarMenuAction>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton />
                  </SidebarMenuItem>
                </SidebarMenu>
                <SidebarMenuSub>
                  <SidebarMenuSubItem>
                    <SidebarMenuSubButton href="/org/students" isActive>
                      كل الطلاب
                    </SidebarMenuSubButton>
                  </SidebarMenuSubItem>
                </SidebarMenuSub>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarSeparator />
          </SidebarContent>
          <SidebarFooter>مدرستي</SidebarFooter>
          <SidebarRail aria-label="طي القائمة" />
        </Sidebar>
        <SidebarInset>
          <SidebarTrigger />
          <p>محتوى الصفحة</p>
        </SidebarInset>
      </SidebarProvider>,
    );

    const sidebar = container.querySelector('[data-variant="sidebar"]');
    expect(sidebar).toHaveAttribute("data-state", "expanded");
    expect(screen.getByRole("main")).toHaveTextContent("محتوى الصفحة");
    expect(screen.getByPlaceholderText("بحث في القائمة")).toBeInTheDocument();
    expect(screen.getByText("الإدارة")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "كل الطلاب" })).toHaveAttribute(
      "href",
      "/org/students",
    );

    fireEvent.click(container.querySelector('[data-sidebar="trigger"]') as HTMLElement);
    expect(sidebar).toHaveAttribute("data-state", "collapsed");
    expect(document.cookie).toContain("sidebar_state=false");

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-state", "expanded");

    fireEvent.click(screen.getByRole("button", { name: "طي القائمة" }));
    expect(sidebar).toHaveAttribute("data-state", "collapsed");
  });

  it("collapsible=none renders a plain always-visible column", () => {
    render(
      <SidebarProvider defaultOpen={false}>
        <Sidebar collapsible="none">
          <SidebarContent>قائمة ثابتة</SidebarContent>
        </Sidebar>
      </SidebarProvider>,
    );
    expect(screen.getByText("قائمة ثابتة")).toBeInTheDocument();
  });
});

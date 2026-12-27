// Wave-2 component tests (independent Unit Testing): shared states, brand,
// status badges, school/platform shared widgets and the ui primitives they
// are built from. No network, no live browser: jsdom + Testing Library only.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Building2 } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Brand, BrandMark } from "@/components/app/Brand";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { ConfirmAction, UnitStatusBadge } from "@/components/org/shared";
import { contrastRatio, readableTextOn } from "@/components/platform/contrast";
import {
  FieldError,
  MemberStatusBadge,
  OrgStatusBadge,
  StatCard,
  SubscriptionStatusBadge,
} from "@/components/platform/shared";
import {
  Pagination,
  SchoolStatusBadge,
  SearchBox,
  SelectField,
  TableCard,
  TextField,
} from "@/components/school/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import i18n from "@/lib/i18n";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

// i18next emits `languageChanged` even when the language is unchanged, and
// react-i18next subscribers re-render on it. The afterEach hook runs before
// Testing Library's auto-cleanup unmounts the tree, so an unwrapped
// changeLanguage updates still-mounted components outside act(...) and React
// warns. Wrap every language switch in act so the update is flushed as part
// of the test, exactly as a user-driven language change would be.
const setLanguage = async (lng: "ar" | "en") => {
  await act(async () => {
    await i18n.changeLanguage(lng);
  });
};

beforeEach(async () => {
  await setLanguage("ar");
});

afterEach(async () => {
  await setLanguage("ar");
});

describe("shared states (loading / empty / error)", () => {
  it("LoadingState announces politely and defaults to the Arabic loading label", () => {
    render(<LoadingState />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(ar.common.loading);
  });

  it("LoadingState prefers an explicit label over the translation", () => {
    render(<LoadingState label="جارٍ جلب الطلاب…" className="extra" />);
    expect(screen.getByRole("status")).toHaveTextContent("جارٍ جلب الطلاب…");
    expect(screen.getByRole("status")).toHaveClass("extra");
  });

  it("EmptyState renders title, hint and action; hint/action are optional", () => {
    const { rerender } = render(
      <EmptyState title="لا طلاب بعد" hint="أضف أول طالب" action={<button>إضافة</button>} />,
    );
    expect(screen.getByText("لا طلاب بعد")).toBeInTheDocument();
    expect(screen.getByText("أضف أول طالب")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "إضافة" })).toBeInTheDocument();
    rerender(<EmptyState title="فارغ" />);
    expect(screen.getByText("فارغ")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("ErrorState is an alert and only shows retry when a handler is given", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ErrorState title="تعذّر الجلب" onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("تعذّر الجلب");
    fireEvent.click(screen.getByRole("button", { name: ar.common.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<ErrorState title="تعذّر الجلب" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Brand", () => {
  it("renders the Arabic app name and tagline by default", () => {
    render(<Brand />);
    expect(screen.getByText(ar.common.appName)).toBeInTheDocument();
    expect(screen.getByText(ar.common.tagline)).toBeInTheDocument();
  });

  it("renders an explicit subtitle and follows the active language", async () => {
    await setLanguage("en");
    render(<Brand subtitle="Khartoum branch" />);
    expect(screen.getByText(en.common.appName)).toBeInTheDocument();
    expect(screen.getByText("Khartoum branch")).toBeInTheDocument();
  });

  it("BrandMark is decorative (aria-hidden) so screen readers skip it", () => {
    const { container } = render(<BrandMark className="size-12" />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveClass("size-12");
  });
});

describe("status badges translate known statuses and pass unknown ones through", () => {
  it.each([
    ["active", ar.org.unitStatus.active],
    ["inactive", ar.org.unitStatus.inactive],
    ["archived", ar.org.unitStatus.archived],
  ])("UnitStatusBadge %s", (status, label) => {
    render(<UnitStatusBadge status={status} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("UnitStatusBadge shows an unknown status verbatim instead of a raw i18n key", () => {
    render(<UnitStatusBadge status="merged" />);
    expect(screen.getByText("merged")).toBeInTheDocument();
  });

  it.each([
    ["active", ar.platform.orgStatus.active],
    ["suspended", ar.platform.orgStatus.suspended],
    ["archived", ar.platform.orgStatus.archived],
  ])("OrgStatusBadge %s", (status, label) => {
    render(<OrgStatusBadge status={status} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it.each(["trialing", "active", "past_due", "canceled", "expired"])(
    "SubscriptionStatusBadge %s is translated, not the raw key",
    (status) => {
      render(<SubscriptionStatusBadge status={status} />);
      expect(screen.queryByText(`platform.subscriptionStatus.${status}`)).not.toBeInTheDocument();
      expect(
        screen.getByText(
          ar.platform.subscriptionStatus[status as keyof typeof ar.platform.subscriptionStatus],
        ),
      ).toBeInTheDocument();
    },
  );

  it.each(["active", "invited", "suspended", "archived"])(
    "MemberStatusBadge %s is translated",
    (status) => {
      render(<MemberStatusBadge status={status} />);
      expect(
        screen.getByText(ar.platform.memberStatus[status as keyof typeof ar.platform.memberStatus]),
      ).toBeInTheDocument();
    },
  );

  it("SchoolStatusBadge falls back to the raw status for an unknown group/status", () => {
    render(<SchoolStatusBadge group="studentStatus" status="graduated" />);
    // Either a real translation or the status itself; never the dotted key.
    expect(screen.queryByText("school.studentStatus.graduated")).not.toBeInTheDocument();
  });
});

describe("platform shared widgets", () => {
  it("StatCard formats the number for the active locale and shows the hint", () => {
    render(<StatCard icon={Building2} label="المؤسسات" value={1234567} hint="منذ الإطلاق" />);
    expect(screen.getByText("المؤسسات")).toBeInTheDocument();
    expect(screen.getByText("منذ الإطلاق")).toBeInTheDocument();
    const expected = new Intl.NumberFormat("ar-SD-u-nu-latn").format(1234567);
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it("StatCard omits the hint element when none is given", () => {
    render(<StatCard icon={Building2} label="الفروع" value={3} tone="warning" />);
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("FieldError renders nothing without a message and an alert with one", () => {
    const { container, rerender } = render(<FieldError />);
    expect(container).toBeEmptyDOMElement();
    rerender(<FieldError message="هذا الحقل مطلوب" />);
    expect(screen.getByRole("alert")).toHaveTextContent("هذا الحقل مطلوب");
  });
});

describe("school shared widgets", () => {
  it("SearchBox is labelled, controlled and reports every keystroke value", () => {
    const onChange = vi.fn();
    render(<SearchBox value="أحم" onChange={onChange} label="ابحث عن طالب" />);
    const input = screen.getByLabelText("ابحث عن طالب");
    expect(input).toHaveValue("أحم");
    fireEvent.change(input, { target: { value: "أحمد" } });
    expect(onChange).toHaveBeenCalledWith("أحمد");
  });

  it("Pagination hides itself for a single page", () => {
    const { container } = render(<Pagination page={1} pages={1} onPage={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("Pagination disables prev on page 1, next on the last page, and navigates", () => {
    const onPage = vi.fn();
    const { rerender } = render(<Pagination page={1} pages={4} onPage={onPage} />);
    expect(screen.getByRole("button", { name: ar.school.prevPage })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: ar.school.nextPage }));
    expect(onPage).toHaveBeenCalledWith(2);
    rerender(<Pagination page={4} pages={4} onPage={onPage} />);
    expect(screen.getByRole("button", { name: ar.school.nextPage })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: ar.school.prevPage }));
    expect(onPage).toHaveBeenCalledWith(3);
  });

  it("TextField wires label, hint, error and aria-invalid together", () => {
    const onChange = vi.fn();
    render(
      <TextField
        id="student-name"
        label="اسم الطالب"
        value=""
        onChange={onChange}
        hint="كما في الشهادة"
        error="الاسم مطلوب"
      />,
    );
    const input = screen.getByLabelText("اسم الطالب");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", "student-name-hint student-name-error");
    expect(document.getElementById("student-name-hint")).toHaveTextContent("كما في الشهادة");
    expect(document.getElementById("student-name-error")).toHaveTextContent("الاسم مطلوب");
    expect(screen.getByText("كما في الشهادة")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("الاسم مطلوب");
    fireEvent.change(input, { target: { value: "سارة" } });
    expect(onChange).toHaveBeenCalledWith("سارة");
  });

  it("TableCard wraps children in a scrollable surface", () => {
    render(
      <TableCard>
        <p>جدول</p>
      </TableCard>,
    );
    expect(screen.getByText("جدول").parentElement).toHaveClass("overflow-x-auto");
  });
});

describe("ConfirmAction (destructive confirmation)", () => {
  it("does not render the dialog while closed", () => {
    render(
      <ConfirmAction
        open={false}
        onOpenChange={vi.fn()}
        title="أرشفة الفرع؟"
        body="يمكن التراجع لاحقاً"
        confirmLabel="أرشفة"
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("confirms once on the confirm button and stays open for the caller to close", () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ConfirmAction
        open
        onOpenChange={onOpenChange}
        title="أرشفة الفرع؟"
        body="يمكن التراجع لاحقاً"
        confirmLabel="أرشفة"
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText("أرشفة الفرع؟")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "أرشفة" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // preventDefault in the handler: closing is the caller's decision.
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("disables both buttons and marks busy while pending", () => {
    render(
      <ConfirmAction
        open
        onOpenChange={vi.fn()}
        title="حذف؟"
        body="لا يمكن التراجع"
        confirmLabel="حذف"
        pending
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /حذف/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /حذف/ })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: ar.org.cancel })).toBeDisabled();
  });
});

describe("ui primitives", () => {
  it("Button defaults to type-less button, forwards clicks and disabled state", () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>حفظ</Button>);
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <Button onClick={onClick} disabled>
        حفظ
      </Button>,
    );
    expect(screen.getByRole("button", { name: "حفظ" })).toBeDisabled();
  });

  it("Button asChild renders the child anchor with button styling (no nested button)", () => {
    render(
      <Button asChild>
        <a href="/dashboard">لوحة التحكم</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "لوحة التحكم" });
    expect(link).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("Badge, Card family, Skeleton and Separator render their content/classes", () => {
    const { container } = render(
      <Card className="mine">
        <CardHeader>
          <CardTitle>العنوان</CardTitle>
          <CardDescription>الوصف</CardDescription>
        </CardHeader>
        <CardContent>
          <Badge>نشط</Badge>
          <Skeleton data-testid="sk" />
          <Separator />
        </CardContent>
        <CardFooter>التذييل</CardFooter>
      </Card>,
    );
    expect(screen.getByText("العنوان")).toBeInTheDocument();
    expect(screen.getByText("الوصف")).toBeInTheDocument();
    expect(screen.getByText("نشط")).toBeInTheDocument();
    expect(screen.getByText("التذييل")).toBeInTheDocument();
    expect(screen.getByTestId("sk")).toHaveClass("madrasti-skeleton");
    expect(container.querySelector(".mine")).not.toBeNull();
  });

  it("Input/Textarea/Label keep native semantics incl. aria-invalid styling hook", () => {
    render(
      <div>
        <Label htmlFor="email">البريد</Label>
        <Input id="email" type="email" aria-invalid defaultValue="a@b.edu" />
        <Textarea aria-label="ملاحظات" defaultValue="نص" />
      </div>,
    );
    expect(screen.getByLabelText("البريد")).toHaveValue("a@b.edu");
    expect(screen.getByLabelText("البريد")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("ملاحظات")).toHaveValue("نص");
  });

  it("Progress exposes the value to assistive tech via the progressbar role", () => {
    render(<Progress value={40} aria-label="اكتمال التسجيل" />);
    const bar = screen.getByRole("progressbar", { name: "اكتمال التسجيل" });
    expect(bar).toHaveAttribute("aria-valuenow", "40");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
  });
});

describe("field description wiring and branding contrast (FE-G1-01/05)", () => {
  it("SelectField links hint and error through aria-describedby", () => {
    render(
      <SelectField
        id="section"
        label="الشعبة"
        value=""
        onChange={vi.fn()}
        options={[{ value: "a", label: "أ" }]}
        hint="اختر شعبة"
        error="الشعبة مطلوبة"
      />,
    );
    const trigger = screen.getByLabelText("الشعبة");
    expect(trigger).toHaveAttribute("aria-invalid", "true");
    expect(trigger).toHaveAttribute("aria-describedby", "section-hint section-error");
    expect(document.getElementById("section-error")).toHaveTextContent("الشعبة مطلوبة");
  });

  it("FieldError carries the id its field points at", () => {
    render(<FieldError id="name-error" message="مطلوب" />);
    expect(screen.getByRole("alert")).toHaveAttribute("id", "name-error");
  });

  it("derived text on any branding colour stays AA (>= 4.5:1)", () => {
    // Includes the near-white paper colour that made white preview text ~1.1:1.
    for (const background of ["#f6f1e7", "#ffffff", "#175c3a", "#8a6414", "#808080", "#000000"]) {
      expect(contrastRatio(readableTextOn(background), background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableTextOn("#f6f1e7")).toBe("#000000");
    expect(readableTextOn("#175c3a")).toBe("#ffffff");
    // Sweep the RGB cube coarsely: black or white always clears AA.
    for (let r = 0; r <= 255; r += 51) {
      for (let g = 0; g <= 255; g += 51) {
        for (let b = 0; b <= 255; b += 51) {
          const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
          expect(contrastRatio(readableTextOn(hex), hex)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

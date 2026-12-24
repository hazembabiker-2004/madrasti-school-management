import { render } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import "@/lib/i18n";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/**
 * Team G (wave300-live) — axe-core in the existing jsdom/vitest setup.
 *
 * Merged into the live tree with the devDependency documented in
 * docs/qa-seed.md ("axe-core": "^4.14.1", lockfile regenerated and
 * OSV re-checked in the same slice). The dependency-free
 * a11y-structural.test.tsx remains the always-on structural gate.
 *
 * jsdom limits (documented, not hidden): no layout engine, so
 * color-contrast is disabled here and must be verified in a real
 * browser; axe also cannot judge Arabic copy quality, focus order
 * sanity across a full page, or screen-reader announcement wording.
 */
// Radix Checkbox measures itself with ResizeObserver, which jsdom lacks.
// Stubbed here (not in shared setup.ts) to keep this delta self-contained;
// moving it to src/test/setup.ts is the cleaner long-term home.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

async function expectNoViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
  ).toEqual([]);
}

describe("axe-core: account-free primitives", () => {
  it("form controls with Arabic labels have no axe violations", async () => {
    const { container } = render(
      <form>
        <Label htmlFor="student-name">اسم الطالب</Label>
        <Input id="student-name" autoComplete="name" />
        <Label htmlFor="present">حاضر</Label>
        <Checkbox id="present" />
        <Label htmlFor="notify">إشعارات ولي الأمر</Label>
        <Switch id="notify" />
        <Button type="submit">حفظ</Button>
      </form>,
    );
    await expectNoViolations(container);
  });

  it("alert and data table have no axe violations", async () => {
    const { container } = render(
      <div>
        <Alert>
          <AlertTitle>تنبيه</AlertTitle>
          <AlertDescription>تم حفظ الحضور بنجاح.</AlertDescription>
        </Alert>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>الطالب</TableHead>
              <TableHead>الحالة</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>طالب تجريبي</TableCell>
              <TableCell>حاضر</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>,
    );
    await expectNoViolations(container);
  });
});

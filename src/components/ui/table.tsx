import * as React from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * Dense register table (salvaged from PR #46, notebook-adapted): the
 * wrapper is the only scroll region — horizontal for wide ledgers,
 * capped at 70dvh vertically so a long class list scrolls inside its
 * sheet with the header row pinned like the ruled head of a register
 * page, instead of pushing the whole page. Overscroll is contained so
 * a swipe on the table never chains to the page behind it.
 * `stickyFirstColumn` pins the identifying first column to the
 * inline-start edge (right in RTL, left in LTR) while the rest
 * scrolls; totals in the footer stay pinned at the foot. Alignment
 * uses logical properties so RTL mirrors, never patches, and figures
 * are tabular so dense columns of amounts and counts line up. Print
 * unpins everything: paper repeats the head and breaks rows whole.
 */
const Table = React.forwardRef<
  HTMLTableElement,
  React.HTMLAttributes<HTMLTableElement> & { stickyFirstColumn?: boolean }
>(({ className, stickyFirstColumn = false, "aria-label": ariaLabel, ...props }, ref) => {
  const { t } = useTranslation();
  return (
    <div
      className="relative max-h-[70dvh] w-full max-w-full overflow-auto overscroll-contain [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring print:max-h-none print:overflow-visible"
      tabIndex={0}
      role="region"
      aria-label={ariaLabel ?? t("common.scrollableTable")}
    >
      <table
        ref={ref}
        className={cn(
          "w-full caption-bottom text-[13px] leading-5 tabular-nums sm:text-sm sm:leading-6",
          "max-md:[&_a]:min-h-11 max-md:[&_button]:min-h-11",
          stickyFirstColumn &&
            "[&_td:first-child]:sticky [&_td:first-child]:start-0 [&_td:first-child]:z-10 [&_td:first-child]:border-e [&_td:first-child]:bg-card [&_th:first-child]:start-0 [&_th:first-child]:z-20 [&_th:first-child]:border-e print:[&_td:first-child]:static print:[&_th:first-child]:static",
          className,
        )}
        {...props}
      />
    </div>
  );
});
Table.displayName = "Table";

const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead
    ref={ref}
    className={cn(
      // Pinned register head: each head cell sticks to the top of the
      // scroll region on an opaque muted sheet, brass rule beneath,
      // so rows pass cleanly underneath.
      "[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:border-b [&_th]:border-line [&_th]:bg-chip-sand print:[&_th]:static",
      className,
    )}
    {...props}
  />
));
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody ref={ref} className={cn("[&_tr:last-child]:border-0", className)} {...props} />
));
TableBody.displayName = "TableBody";

const TableFooter = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tfoot
    ref={ref}
    className={cn(
      // Totals stay visible at the foot of a long ledger, like the head.
      "border-t bg-chip-sand font-medium [&>tr]:last:border-b-0 [&_td]:sticky [&_td]:bottom-0 [&_td]:bg-chip-sand print:[&_td]:static",
      className,
    )}
    {...props}
  />
));
TableFooter.displayName = "TableFooter";

const TableRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => (
    <tr
      ref={ref}
      className={cn(
        "border-b border-line transition-colors even:bg-paper-deep/40 hover:bg-chip-green/60 data-[state=selected]:bg-chip-green motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  ),
);
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <th
    ref={ref}
    className={cn(
      "h-11 whitespace-nowrap px-3 text-start align-middle text-[13px] font-semibold text-ink-navy first:ps-4 last:pe-4 sm:first:ps-5 sm:last:pe-5 [&:has([role=checkbox])]:pe-0 [&>[role=checkbox]]:translate-y-[2px]",
      className,
    )}
    {...props}
  />
));
TableHead.displayName = "TableHead";

const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn(
      "px-3 py-2.5 align-middle first:ps-4 last:pe-4 sm:first:ps-5 sm:last:pe-5 [&:has([role=checkbox])]:pe-0 [&>[role=checkbox]]:translate-y-[2px]",
      className,
    )}
    {...props}
  />
));
TableCell.displayName = "TableCell";

const TableCaption = React.forwardRef<
  HTMLTableCaptionElement,
  React.HTMLAttributes<HTMLTableCaptionElement>
>(({ className, ...props }, ref) => (
  <caption
    ref={ref}
    className={cn(
      "px-4 py-3 text-start text-xs text-muted-foreground sm:px-5 sm:text-sm",
      className,
    )}
    {...props}
  />
));
TableCaption.displayName = "TableCaption";

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };

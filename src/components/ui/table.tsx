import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Dense data table that stays comfortable on every screen:
 * - The wrapper is the only scroll region: horizontal for wide tables,
 *   capped at 70dvh vertically so long lists scroll inside the card with
 *   the header pinned, instead of pushing the whole page. Overscroll is
 *   contained so a swipe on the table never chains to the page behind it.
 * - `stickyFirstColumn` pins the identifying first column to the
 *   inline-start edge (right in RTL, left in LTR) while the rest scrolls.
 * - Alignment and padding use logical properties (start/end) so RTL is
 *   mirrored, never patched; numbers use tabular figures so dense columns
 *   of amounts, dates and counts line up.
 * - Interactive elements inside cells get a 44px minimum height on touch
 *   widths and return to desktop density from md up.
 */
const Table = React.forwardRef<
  HTMLTableElement,
  React.HTMLAttributes<HTMLTableElement> & { stickyFirstColumn?: boolean }
>(({ className, stickyFirstColumn = false, ...props }, ref) => (
  <div className="relative max-h-[70dvh] w-full max-w-full overflow-auto overscroll-contain [scrollbar-width:thin] print:max-h-none print:overflow-visible">
    <table
      ref={ref}
      className={cn(
        "w-full caption-bottom text-[13px] leading-5 tabular-nums sm:text-sm sm:leading-6",
        "max-md:[&_a]:min-h-11 max-md:[&_button]:min-h-11",
        stickyFirstColumn &&
          "[&_td:first-child]:sticky [&_td:first-child]:start-0 [&_td:first-child]:z-10 [&_td:first-child]:border-e [&_td:first-child]:bg-card [&_th:first-child]:start-0 [&_th:first-child]:z-20 [&_th:first-child]:border-e",
        className,
      )}
      {...props}
    />
  </div>
));
Table.displayName = "Table";

const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead
    ref={ref}
    className={cn(
      // Pinned header: each head cell sticks to the top of the scroll
      // region with an opaque surface so rows pass cleanly underneath.
      "[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:border-b [&_th]:bg-muted print:[&_th]:static",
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
      // Totals stay visible at the bottom of long tables, like the header.
      "border-t bg-muted font-medium [&>tr]:last:border-b-0 [&_td]:sticky [&_td]:bottom-0 [&_td]:bg-muted print:[&_td]:static",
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
        "border-b transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted motion-reduce:transition-none",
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
      "h-11 whitespace-nowrap px-3 text-start align-middle text-xs font-semibold text-muted-foreground first:ps-4 last:pe-4 sm:px-4 sm:first:ps-5 sm:last:pe-5 [&:has([role=checkbox])]:pe-0 [&>[role=checkbox]]:translate-y-[2px]",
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
      "px-3 py-2.5 align-middle first:ps-4 last:pe-4 sm:px-4 sm:py-3 sm:first:ps-5 sm:last:pe-5 [&:has([role=checkbox])]:pe-0 [&>[role=checkbox]]:translate-y-[2px]",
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

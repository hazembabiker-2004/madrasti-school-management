import { Printer } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { BrandMark } from "@/components/app/Brand";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Clean printing for reports, timetables, receipts and lists.
 *
 * Mount <PrintStyles /> once on any page that can be printed (ideally once
 * in the app shell), then compose with <PrintHeader />, <PrintFooter />,
 * <PrintButton />, <NoPrint> and <PrintOnly>. Mark anything else that must
 * not reach paper with data-print-hide, and any card that must not split
 * across pages with data-print-card.
 *
 * The print stylesheet forces the light palette even from dark mode, hides
 * the shell navigation, removes shadows, repeats table headers and keeps
 * rows/cards intact. Direction is inherited, so Arabic pages print RTL.
 */

function cssString(value: string): string {
  return `"${value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\n\r]/g, " ")}"`;
}

export function PrintStyles({
  footerText,
  landscape,
}: {
  /** Small line repeated at the bottom of every page, before the page number. */
  footerText?: string | undefined;
  landscape?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const footer = cssString(footerText ?? t("common.appName"));
  const css = `
@page {
  size: A4 ${landscape ? "landscape" : "portrait"};
  margin: 14mm 12mm 16mm;
  @bottom-center {
    content: ${footer} " · " counter(page) " / " counter(pages);
    font-size: 9pt;
    color: oklch(0.48 0.035 258);
  }
}
@media print {
  :root, .dark {
    color-scheme: light;
    --background: oklch(1 0 0);
    --foreground: oklch(0.21 0.045 262);
    --card: oklch(1 0 0);
    --card-foreground: oklch(0.21 0.045 262);
    --popover: oklch(1 0 0);
    --popover-foreground: oklch(0.21 0.045 262);
    --primary: oklch(0.5 0.19 258);
    --primary-foreground: oklch(0.99 0.003 250);
    --secondary: oklch(0.955 0.012 252);
    --secondary-foreground: oklch(0.25 0.05 262);
    --muted: oklch(0.96 0.008 252);
    --muted-foreground: oklch(0.42 0.035 258);
    --accent: oklch(0.945 0.022 255);
    --accent-foreground: oklch(0.25 0.06 262);
    --destructive: oklch(0.56 0.22 27);
    --border: oklch(0.85 0.012 255);
    --input: oklch(0.85 0.014 255);
    --success: oklch(0.5 0.13 155);
    --warning: oklch(0.6 0.15 75);
    --shadow-card: none;
    --shadow-pop: none;
  }
  html, body { background: #fff !important; }
  body { font-size: 11pt; line-height: 1.55; }
  aside, nav, header, [data-print-hide] { display: none !important; }
  main { max-width: none !important; width: 100% !important; margin: 0 !important; padding: 0 !important; }
  * {
    box-shadow: none !important;
    text-shadow: none !important;
    animation: none !important;
    transition: none !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  section, article, [data-print-card] { break-inside: avoid; }
  h1, h2, h3 { break-after: avoid; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr, img, svg { break-inside: avoid; }
  a { color: inherit; text-decoration: none; }
  [data-print-break] { break-before: page; }
}`;
  return <style data-print-styles>{css}</style>;
}

/** Letterhead shown only on paper: brand, document title and print date. */
export function PrintHeader({
  title,
  subtitle,
  className,
}: {
  title: string;
  subtitle?: string | undefined;
  className?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const printedOn = new Intl.DateTimeFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
    dateStyle: "long",
  }).format(new Date());
  return (
    <div
      className={cn(
        "mb-6 hidden items-center gap-3 border-b-2 border-primary/30 pb-4 print:flex",
        className,
      )}
    >
      <BrandMark className="size-11" />
      <div className="min-w-0">
        <p className="text-lg font-bold leading-7">{title}</p>
        {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
      </div>
      <p className="ms-auto shrink-0 text-end text-xs leading-5 text-muted-foreground">
        <span className="block font-semibold text-foreground">{t("common.appName")}</span>
        {t("states.printedOn", { date: printedOn })}
      </p>
    </div>
  );
}

/** Closing line shown only on paper, after the document body. */
export function PrintFooter({
  text,
  className,
}: {
  text?: string | undefined;
  className?: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <p
      className={cn(
        "mt-8 hidden border-t pt-3 text-center text-xs text-muted-foreground print:block",
        className,
      )}
    >
      {text ?? t("common.tagline")}
    </p>
  );
}

export function PrintButton({
  label,
  className,
  disabled,
}: {
  label?: string | undefined;
  className?: string | undefined;
  disabled?: boolean | undefined;
}) {
  const { t } = useTranslation();
  return (
    <Button
      variant="outline"
      disabled={disabled}
      onClick={() => window.print()}
      className={cn("print:hidden", className)}
    >
      <Printer className="size-4" aria-hidden />
      {label ?? t("states.print")}
    </Button>
  );
}

/** Screen-only wrapper (toolbars, filters, actions). */
export function NoPrint({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("print:hidden", className)}>{children}</div>;
}

/** Paper-only wrapper (signatures, stamps, totals repeated for print). */
export function PrintOnly({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("hidden print:block", className)}>{children}</div>;
}

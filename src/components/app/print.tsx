import { Printer } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { BrandMark } from "@/components/app/Brand";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Paper components for reports, timetables, receipts and lists, in the
 * «دفتر المدرسة» identity. The print stylesheet itself (A4 page, light
 * notebook tokens forced from dark mode, repeated table heads, unbroken
 * rows) already lives in src/styles.css — there is deliberately no
 * PrintStyles component injecting a second, competing palette. Compose
 * with <PrintHeader /> (letterhead), <PrintFooter /> (closing line),
 * <PrintButton />, <NoPrint> and <PrintOnly>; mark anything else that
 * must not reach paper with print:hidden. Direction is inherited, so
 * Arabic pages print RTL with the margin line at the reading start.
 */

/** Letterhead shown only on paper: brand, document title, print date. */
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
    <div className={cn("double-rule mb-6 hidden items-center gap-3 pb-4 print:flex", className)}>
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
      type="button"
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

import { Printer } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { BrandMark } from "@/components/app/Brand";
import { Button } from "@/components/ui/button";
import { safePrintText, safePrintValue } from "@/lib/report";
import { cn } from "@/lib/utils";

/**
 * Paper components for reports, timetables, receipts and lists, in the
 * «دفتر المدرسة» identity. The print stylesheet itself (A4 portrait by
 * default, a named A4 landscape page for wall timetables and wide
 * ledgers, light notebook tokens forced from dark mode, repeated table
 * heads, unbroken rows) lives in src/styles.css — there is deliberately
 * no PrintStyles component injecting a second, competing palette.
 *
 * Every official document carries the same letterhead anatomy: the
 * document title, then the organization, branch and scope it belongs
 * to, and the issue date-time (and issuer, when known) at the closing
 * edge. A sheet that cannot say whose it is, which branch it covers
 * and what period/scope it spans is not an official document.
 *
 * AppShell renders a shell letterhead/footer on every page so Ctrl+P
 * from any of the organization/platform surfaces is attributed; a page
 * that renders its own PrintHeader/PrintFooter (receipt, statement,
 * timetable, report…) suppresses the shell copy via the `:has()` rules
 * in styles.css, so paper never carries two letterheads. Wide
 * documents wrap header + body + footer together in `.print-landscape`
 * so the whole document — letterhead included — lands on the named
 * landscape page instead of stranding the header on a portrait sheet.
 */

function usePrintedAt(): string {
  const { i18n } = useTranslation();
  return new Intl.DateTimeFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date());
}

/** Letterhead shown only on paper: brand, document, organization/branch/scope, issue time. */
export function PrintHeader({
  title,
  subtitle,
  organization,
  branch,
  scope,
  issuedBy,
  shell = false,
  className,
}: {
  title: string;
  subtitle?: string | undefined;
  organization?: string | undefined;
  branch?: string | undefined;
  scope?: string | undefined;
  issuedBy?: string | undefined;
  /** The AppShell fallback letterhead; suppressed when the page has its own. */
  shell?: boolean | undefined;
  className?: string | undefined;
}) {
  const { t } = useTranslation();
  const printedAt = usePrintedAt();
  const meta = [
    organization ? `${t("states.organization")}: ${safePrintValue(organization)}` : null,
    branch ? `${t("states.branch")}: ${safePrintValue(branch)}` : null,
    scope ? `${t("states.scope")}: ${safePrintValue(scope)}` : null,
  ].filter((part): part is string => Boolean(part));
  return (
    <div
      className={cn(
        "print-letterhead double-rule mb-6 hidden items-start gap-3 pb-4 print:flex",
        shell && "shell-print-letterhead",
        className,
      )}
    >
      <BrandMark className="size-11 shrink-0" />
      <div className="min-w-0">
        <p className="text-lg font-bold leading-7">{safePrintText(title)}</p>
        {subtitle ? (
          <p className="text-sm text-muted-foreground">{safePrintText(subtitle)}</p>
        ) : null}
        {meta.length > 0 ? (
          <p className="mt-1 text-sm font-medium leading-6">{meta.join(" · ")}</p>
        ) : null}
      </div>
      <p className="ms-auto shrink-0 text-end text-xs leading-5 text-muted-foreground">
        <span className="block font-semibold text-foreground">{t("common.appName")}</span>
        <span className="block">{t("states.printedOn", { date: printedAt })}</span>
        {issuedBy ? (
          <span className="block">{t("states.issuedBy", { name: safePrintValue(issuedBy) })}</span>
        ) : null}
      </p>
    </div>
  );
}

/** Closing line shown only on paper: tagline, issuer and issue time. */
export function PrintFooter({
  text,
  issuedBy,
  shell = false,
  className,
}: {
  text?: string | undefined;
  issuedBy?: string | undefined;
  /** The AppShell fallback footer; suppressed when the page has its own. */
  shell?: boolean | undefined;
  className?: string | undefined;
}) {
  const { t } = useTranslation();
  const printedAt = usePrintedAt();
  return (
    <div
      className={cn(
        "print-footer mt-8 hidden border-t pt-3 text-center text-xs text-muted-foreground print:block",
        shell && "shell-print-footer",
        className,
      )}
    >
      <p className="print:block">{text ? safePrintText(text) : t("common.tagline")}</p>
      <p>
        {issuedBy ? `${t("states.issuedBy", { name: safePrintValue(issuedBy) })} · ` : ""}
        {t("states.printedOn", { date: printedAt })}
      </p>
    </div>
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

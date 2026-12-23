import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={cn("size-9 shrink-0", className)}>
      <rect width="64" height="64" rx="14" className="fill-sidebar" />
      <path
        d="M32 20c-5-3.4-11-4.4-17-3.6v26c6-.8 12 .2 17 3.6 5-3.4 11-4.4 17-3.6v-26c-6-.8-12 .2-17 3.6z"
        fill="none"
        strokeWidth="3.5"
        strokeLinejoin="round"
        className="stroke-sidebar-foreground"
      />
      <path
        d="M32 20v26"
        strokeWidth="3.5"
        strokeLinecap="round"
        className="stroke-sidebar-primary"
      />
    </svg>
  );
}

export function Brand({ className, subtitle }: { className?: string; subtitle?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <BrandMark />
      <div className="min-w-0">
        <div className="truncate text-base font-bold leading-tight">{t("common.appName")}</div>
        <div className="truncate text-xs opacity-70">{subtitle ?? t("common.tagline")}</div>
      </div>
    </div>
  );
}

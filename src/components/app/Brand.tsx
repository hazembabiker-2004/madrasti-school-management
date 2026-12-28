import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  /*
   * «م» drawn as an open register page: the two leaves, the spine, the red
   * margin line on the start leaf (right in Arabic), ruled lines, and the
   * head-and-stem of the letter itself. Original geometry, legible at 16px
   * because it is three strokes and a dot, not a detailed illustration.
   */
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={cn("size-9 shrink-0", className)}>
      <rect
        width="64"
        height="64"
        rx="14"
        className="fill-card stroke-border-green"
        strokeWidth="2"
      />
      <path
        d="M32 17c-4.6-2.9-10-3.8-15.5-3v33c5.5-.8 10.9.1 15.5 3 4.6-2.9 10-3.8 15.5-3V14c-5.5-.8-10.9.1-15.5 3z"
        fill="none"
        strokeWidth="3.2"
        strokeLinejoin="round"
        className="fill-chip-green stroke-primary"
      />
      <path d="M32 17v33" strokeWidth="3.2" strokeLinecap="round" className="stroke-primary-deep" />
      <path d="M43.5 15.2v32.6" strokeWidth="2.4" strokeLinecap="round" className="stroke-stamp" />
      <circle cx="32" cy="24" r="5" strokeWidth="3.2" className="fill-card stroke-ink-navy" />
      <circle cx="22" cy="42" r="2.4" className="fill-stamp" />
    </svg>
  );
}

export function Brand({
  className,
  subtitle,
  hideTextOnTablet = false,
}: {
  className?: string;
  subtitle?: string;
  /** Tablet icon rail: keep only the register mark between md and lg. */
  hideTextOnTablet?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <BrandMark />
      <div className={cn("min-w-0", hideTextOnTablet && "md:max-lg:hidden")}>
        <div className="truncate font-display text-xl font-extrabold leading-tight">
          {t("common.appName")}
        </div>
        <div className="truncate text-[13px] opacity-85">{subtitle ?? t("common.tagline")}</div>
      </div>
    </div>
  );
}

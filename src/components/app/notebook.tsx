import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { pastelClass, type PastelTone } from "@/components/app/notebook-pastel";
import { cn } from "@/lib/utils";

/**
 * Shared pictured-notebook pieces (16 reference sheets): hand squiggle,
 * circular/tilted stamps, pastel icon squares, status chips, دفتر's
 * speech bubble and a tiny Sudan flag. One home so every page and role
 * inherits the same shapes; colours come only from styles.css tokens.
 */

/** Icon in a 48px pastel square (14px corners), as pictured in list rows. */
export function PastelIcon({
  icon: Icon,
  tone = "green",
  className,
  iconClassName,
}: {
  icon: LucideIcon;
  tone?: PastelTone;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-12 shrink-0 place-items-center rounded-[14px]",
        pastelClass(tone),
        className,
      )}
    >
      <Icon className={cn("size-5", iconClassName)} aria-hidden />
    </span>
  );
}

/** Status chip: pill, pastel ground, meaning carried by text + icon. */
export function StatusChip({
  tone = "green",
  icon: Icon,
  children,
  className,
}: {
  tone?: PastelTone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold leading-4",
        pastelClass(tone),
        className,
      )}
    >
      {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
      {children}
    </span>
  );
}

/** Hand-drawn pen squiggle under a heading (never a straight CSS rule). */
export function Squiggle({
  className,
  tone = "green",
}: {
  className?: string;
  tone?: "green" | "red";
}) {
  return (
    <svg
      viewBox="0 0 120 8"
      aria-hidden="true"
      className={cn("h-2 w-28", tone === "red" ? "text-margin-red" : "text-primary", className)}
      preserveAspectRatio="none"
    >
      <path
        d="M2 5c14-3.5 26 3 40-.5S68 2 82 4.5 106 7 118 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Circular double-ring stamp, tilted, stamped onto a card — not a button. */
export function StampCircle({
  children,
  tone = "green",
  className,
}: {
  children: ReactNode;
  tone?: "green" | "red";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "stamp-in grid size-20 shrink-0 -rotate-8 place-items-center rounded-full border-2 text-center font-display text-xs font-bold leading-tight opacity-90 motion-reduce:animate-none",
        tone === "red" ? "border-stamp text-stamp" : "border-primary text-primary",
        className,
      )}
    >
      <span className="grid size-[4.25rem] place-items-center rounded-full border border-current px-1">
        {children}
      </span>
    </span>
  );
}

/** Tilted dashed badge (الأخف/الأحدث/مدفوع/الآن), as pictured. */
export function TiltBadge({
  children,
  tone = "green",
  className,
}: {
  children: ReactNode;
  tone?: "green" | "red" | "amber";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex -rotate-6 items-center gap-1 rounded-md border-[1.5px] border-dashed bg-card px-2.5 py-1 text-xs font-bold",
        tone === "red"
          ? "border-stamp text-stamp"
          : tone === "amber"
            ? "border-chip-amber-foreground text-chip-amber-foreground"
            : "border-primary text-primary",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** دفتر's speech bubble. */
export function SpeechBubble({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "relative inline-block rounded-[14px] border border-border-green bg-card px-3 py-1.5 text-sm font-semibold text-primary-deep shadow-[var(--shadow-card)]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Tiny Sudan flag drawn from three bands and a green triangle. */
export function SudanFlag({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 24" aria-hidden="true" className={cn("h-6 w-9 shrink-0", className)}>
      <rect width="36" height="24" rx="3" className="fill-card stroke-border" />
      <path d="M0 3a3 3 0 0 1 3-3h33v8H0z" className="fill-stamp" />
      <rect y="8" width="36" height="8" className="fill-card" />
      <path d="M0 16h36v5a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3z" className="fill-foreground" />
      <path d="M0 0l13 12L0 24z" className="fill-primary" />
    </svg>
  );
}

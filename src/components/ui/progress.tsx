"use client";

import * as React from "react";
import * as ProgressPrimitive from "@radix-ui/react-progress";

import { cn } from "@/lib/utils";

/**
 * Semantic progress bar in the «دفتر المدرسة» identity (salvaged from
 * PR #59 / design14, re-inked): a ruled line filling with register ink,
 * never a tinted SaaS pill.
 *
 * - Tones map to notebook tokens only: chalkboard green (primary/success),
 *   brass for warning (the pale --warning ground is never ink), stamp red
 *   for destructive, muted ink otherwise — so light, night-ink dark and
 *   print (which forces the light tokens) stay coherent.
 * - RTL-correct: the indicator is sized by width inside a flex row, so it
 *   grows from the inline-start edge (right in Arabic, left in English)
 *   instead of the old translateX trick that assumed LTR.
 * - Values are clamped to 0..max; Radix exposes role="progressbar" with
 *   aria-valuenow/min/max, and callers add an aria-label.
 */
export type ProgressTone = "primary" | "success" | "warning" | "destructive" | "muted";

const toneTrack: Record<ProgressTone, string> = {
  primary: "bg-chip-green",
  success: "bg-chip-green",
  warning: "bg-chip-amber",
  destructive: "bg-chip-rose",
  muted: "bg-paper-deep",
};

const toneIndicator: Record<ProgressTone, string> = {
  primary: "bg-primary-bright",
  success: "bg-primary-bright",
  warning: "bg-brass",
  destructive: "bg-stamp",
  muted: "bg-muted-foreground",
};

const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root> & {
    tone?: ProgressTone;
    size?: "sm" | "md" | "lg";
    indicatorClassName?: string;
  }
>(
  (
    { className, value, max = 100, tone = "primary", size = "md", indicatorClassName, ...props },
    ref,
  ) => {
    const safeMax = max > 0 ? max : 100;
    const clamped = Math.min(safeMax, Math.max(0, value ?? 0));
    const percent = (clamped / safeMax) * 100;
    return (
      <ProgressPrimitive.Root
        ref={ref}
        value={clamped}
        max={safeMax}
        data-tone={tone}
        className={cn(
          "relative flex w-full overflow-hidden rounded-full [print-color-adjust:exact]",
          size === "sm" && "h-1.5",
          size === "md" && "h-2",
          size === "lg" && "h-3",
          toneTrack[tone],
          className,
        )}
        {...props}
      >
        <ProgressPrimitive.Indicator
          className={cn(
            "h-full rounded-full transition-[width] duration-500 ease-out [print-color-adjust:exact] motion-reduce:transition-none",
            toneIndicator[tone],
            indicatorClassName,
          )}
          style={{ width: `${percent}%` }}
        />
      </ProgressPrimitive.Root>
    );
  },
);
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };

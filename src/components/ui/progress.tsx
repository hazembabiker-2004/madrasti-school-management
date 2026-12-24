"use client";

import * as React from "react";
import * as ProgressPrimitive from "@radix-ui/react-progress";

import { cn } from "@/lib/utils";

/**
 * Semantic progress bar (design 14 — data visualisation).
 *
 * - Tones map to design tokens only (primary/success/warning/destructive),
 *   never ad-hoc colours, so light/dark themes stay consistent.
 * - RTL-correct: the indicator is sized by width inside a flex row, so it
 *   grows from the inline-start edge (right in Arabic, left in English)
 *   instead of the old translateX trick that assumed LTR.
 * - Values are clamped to 0..max; Radix exposes role="progressbar" with
 *   aria-valuenow/min/max, and callers add an aria-label.
 */
export type ProgressTone = "primary" | "success" | "warning" | "destructive" | "muted";

const toneTrack: Record<ProgressTone, string> = {
  primary: "bg-primary/15",
  success: "bg-success/15",
  warning: "bg-warning/20",
  destructive: "bg-destructive/15",
  muted: "bg-muted",
};

const toneIndicator: Record<ProgressTone, string> = {
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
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
          "relative flex w-full overflow-hidden rounded-full",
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
            "h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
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

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/*
 * Badge — status pill aligned to the semantic tokens (docs/design-system.md).
 * Status variants use the soft surface/foreground pairs (WCAG AA in both modes);
 * the solid fill stays reserved for primary emphasis. Status is never
 * conveyed by colour alone — always pair with a text label (and an icon if useful).
 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [&>svg]:size-3.5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-destructive/25 bg-destructive-soft text-destructive-soft-foreground hover:bg-destructive-soft/80",
        success:
          "border-success/25 bg-success-soft text-success-soft-foreground hover:bg-success-soft/80",
        warning:
          "border-warning/30 bg-warning-soft text-warning-soft-foreground hover:bg-warning-soft/80",
        info: "border-info/25 bg-info-soft text-info-soft-foreground hover:bg-info-soft/80",
        outline: "border-border bg-transparent text-foreground hover:bg-accent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge };

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * Inline notice on a register sheet: ledger margin at the reading start,
 * icon in logical position for RTL and LTR alike. Tones match the state
 * system in components/app/states.tsx (chalkboard, stamp, brass, success).
 */
const alertVariants = cva(
  "notebook-surface ledger-margin relative w-full px-4 py-3.5 text-start text-sm leading-6 [&>svg]:absolute [&>svg]:start-4 [&>svg]:top-4 [&>svg]:size-5 [&>svg]:text-primary [&>svg~*]:ps-8",
  {
    variants: {
      variant: {
        default: "text-foreground",
        destructive: "border-margin-red/40 bg-chip-rose/60 text-stamp [&>svg]:text-stamp",
        warning:
          "border-chip-amber-foreground/40 bg-chip-amber/70 text-foreground [&>svg]:text-brass",
        success: "border-border-green bg-chip-green/70 text-foreground [&>svg]:text-primary",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

const Alert = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>
>(({ className, variant, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="alert"
    role="alert"
    className={cn(alertVariants({ variant }), className)}
    {...props}
  />
));
Alert.displayName = "Alert";

const AlertTitle = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h5
      ref={ref}
      data-slot="alert-title"
      className={cn("mb-1 font-semibold leading-6", className)}
      {...props}
    />
  ),
);
AlertTitle.displayName = "AlertTitle";

const AlertDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="alert-description"
    className={cn("text-sm leading-6 text-muted-foreground [&_p]:leading-relaxed", className)}
    {...props}
  />
));
AlertDescription.displayName = "AlertDescription";

export { Alert, AlertTitle, AlertDescription };

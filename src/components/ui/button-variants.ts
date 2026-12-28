import { cva } from "class-variance-authority";

/*
 * Pictured buttons: 14px corners, chalkboard green with a light vertical
 * settle to primary-deep, 48px touch target on web. The press is a stamp
 * settling onto the sheet (motion-safe only).
 */
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-bold cursor-pointer transition-[background-color,color,border-color,box-shadow,transform] focus-visible:outline-hidden focus-visible:ring-[3px] focus-visible:ring-chip-green focus-visible:border-primary motion-safe:active:scale-[0.98] disabled:pointer-events-none disabled:bg-paper-deep disabled:text-muted-foreground disabled:shadow-none disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary bg-gradient-to-b from-primary to-primary-deep text-primary-foreground shadow-[var(--shadow-card)] hover:from-primary-deep hover:to-primary-deep",
        destructive: "bg-destructive text-destructive-foreground hover:bg-stamp",
        outline:
          "border-[1.5px] border-primary bg-card text-primary hover:bg-chip-green hover:text-primary-deep",
        secondary: "bg-chip-green text-chip-green-foreground hover:bg-accent",
        ghost: "text-primary hover:bg-chip-green hover:text-primary-deep",
        link: "font-semibold text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-12 px-5 py-2",
        xs: "h-7 gap-1 rounded-md px-2 text-xs [&_svg]:size-3",
        sm: "h-10 rounded-lg px-3.5 text-sm",
        lg: "h-12 rounded-lg px-6 text-base",
        icon: "size-12",
        "icon-xs": "size-7 [&_svg]:size-3",
        "icon-sm": "size-9",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

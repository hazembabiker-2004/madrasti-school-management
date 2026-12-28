import { cva } from "class-variance-authority";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold leading-4 transition-colors focus:outline-hidden focus:ring-[3px] focus:ring-chip-green [&_svg]:size-3.5",
  {
    variants: {
      variant: {
        default: "bg-chip-green text-chip-green-foreground",
        secondary: "bg-chip-sand text-chip-sand-foreground",
        destructive: "bg-chip-rose text-chip-rose-foreground",
        outline: "border border-border bg-card text-foreground",
        success: "bg-chip-green text-chip-green-foreground",
        warning: "bg-chip-amber text-chip-amber-foreground",
        info: "bg-chip-blue text-chip-blue-foreground",
        lavender: "bg-chip-lavender text-chip-lavender-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

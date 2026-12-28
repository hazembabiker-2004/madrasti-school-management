import * as React from "react";

import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={cn(
          "flex min-h-24 w-full rounded-lg border-[1.5px] border-border bg-card px-4 py-3 text-base leading-6 text-foreground transition-[border-color,box-shadow,background-color] duration-150 placeholder:text-muted-foreground hover:border-border-green focus-visible:border-primary focus-visible:outline-hidden focus-visible:shadow-[0_0_0_3px_var(--chip-green-bg)] aria-invalid:border-margin-red aria-invalid:shadow-[0_0_0_3px_var(--chip-rose-bg)] disabled:cursor-not-allowed disabled:bg-paper-deep disabled:text-muted-foreground md:text-[15px]",
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };

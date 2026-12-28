import * as React from "react";

import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-14 w-full rounded-lg border-[1.5px] border-border bg-card px-4 py-2 text-base text-foreground transition-[border-color,box-shadow,background-color] duration-150 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground hover:border-border-green focus-visible:border-primary focus-visible:outline-hidden focus-visible:shadow-[0_0_0_3px_var(--chip-green-bg)] aria-invalid:border-margin-red aria-invalid:shadow-[0_0_0_3px_var(--chip-rose-bg)] disabled:cursor-not-allowed disabled:bg-paper-deep disabled:text-muted-foreground md:text-[15px]",
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export { Input };

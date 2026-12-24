import { cn } from "@/lib/utils";

/**
 * Decorative loading placeholder, ink fading on paper. Size it exactly
 * like the content it stands in for (same height/radius) so the layout
 * does not jump when data arrives. Always hidden from assistive tech:
 * the surrounding LoadingState announces the wait once, instead of every
 * block being read out.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-md bg-primary/10 motion-reduce:animate-none dark:bg-primary/15",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };

import { cn } from "@/lib/utils";

/**
 * Decorative loading placeholder: a ruled register line with ink
 * travelling along it (madrasti-skeleton in styles.css), never a
 * generic grey shimmer block. Size it exactly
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
        "madrasti-skeleton rounded-lg bg-paper-deep motion-reduce:animate-none",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };

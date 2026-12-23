import { AlertTriangle, Inbox, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function LoadingState({ label, className }: { label?: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cn("space-y-4", className)} role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        {label ?? t("common.loading")}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-32 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-3xl border border-dashed border-primary/25 bg-card/80 px-6 py-12 shadow-[var(--shadow-card)] text-center">
      <span className="grid size-14 place-items-center rounded-2xl bg-accent text-accent-foreground ring-8 ring-accent/40">
        <Inbox className="size-5" aria-hidden />
      </span>
      <p className="text-base font-bold">{title}</p>
      {hint ? <p className="max-w-md text-sm leading-6 text-muted-foreground">{hint}</p> : null}
      {action}
    </div>
  );
}

export function ErrorState({ title, onRetry }: { title: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-3xl border border-destructive/30 bg-card px-6 py-12 shadow-[var(--shadow-card)] text-center"
    >
      <span className="grid size-14 place-items-center rounded-2xl bg-destructive/10 text-destructive ring-8 ring-destructive/5">
        <AlertTriangle className="size-5" aria-hidden />
      </span>
      <p className="text-base font-bold">{title}</p>
      {onRetry ? (
        <Button variant="outline" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      ) : null}
    </div>
  );
}

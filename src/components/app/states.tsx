import {
  Check,
  Inbox,
  Loader2,
  LockKeyhole,
  RotateCcw,
  SearchX,
  Sparkles,
  TriangleAlert,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Shared page states: loading, empty, error, permission-denied and the
 * first-run guide. One visual language for every module — a soft tinted
 * icon chip, a short title, one guiding sentence and a single clear next
 * action — so a new school admin always knows what happened and what to do
 * next. All spacing is logical (ms/me/start/end) for Arabic RTL and English.
 */

type StateTone = "primary" | "destructive" | "warning" | "success";

const toneChip: Record<StateTone, string> = {
  primary: "bg-accent text-accent-foreground",
  destructive: "bg-destructive/10 text-destructive",
  warning: "bg-warning/15 text-warning",
  success: "bg-success/10 text-success",
};

function StateFrame({
  icon: Icon,
  tone,
  title,
  hint,
  action,
  secondaryAction,
  dashed,
  role,
  className,
}: {
  icon: LucideIcon;
  tone: StateTone;
  title: string;
  hint?: string | undefined;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  dashed?: boolean | undefined;
  role?: "alert" | "status" | undefined;
  className?: string | undefined;
}) {
  return (
    <div
      role={role}
      className={cn(
        "flex flex-col items-center gap-2 rounded-3xl border bg-card px-6 py-12 text-center shadow-[var(--shadow-card)] print:hidden",
        dashed && "border-dashed shadow-none",
        tone === "destructive" && "border-destructive/30",
        className,
      )}
    >
      <span
        className={cn("mb-1 grid size-14 place-items-center rounded-2xl", toneChip[tone])}
        aria-hidden
      >
        <Icon className="size-6" />
      </span>
      <h2 className="text-base font-bold leading-7">{title}</h2>
      {hint ? <p className="max-w-md text-sm leading-6 text-muted-foreground">{hint}</p> : null}
      {action || secondaryAction ? (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Loading: skeletons shaped like the real layout, so nothing jumps.  */
/* ------------------------------------------------------------------ */

export type LoadingVariant = "cards" | "table" | "list" | "form" | "page";

function CardsSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rounded-3xl border bg-card p-5">
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-4 w-24 rounded-md" />
            <Skeleton className="size-9 rounded-xl" />
          </div>
          <Skeleton className="mt-4 h-8 w-16 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function TableSkeleton({ rows }: { rows: number }) {
  return (
    <div className="overflow-hidden rounded-3xl border bg-card">
      <div className="flex items-center gap-4 border-b bg-muted/40 px-5 py-3.5">
        <Skeleton className="h-4 w-28 rounded-md" />
        <Skeleton className="hidden h-4 w-20 rounded-md sm:block" />
        <Skeleton className="hidden h-4 w-20 rounded-md md:block" />
        <Skeleton className="ms-auto h-4 w-16 rounded-md" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b px-5 py-4 last:border-b-0">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5 max-w-48 rounded-md" />
            <Skeleton className="h-3.5 w-3/5 max-w-64 rounded-md" />
          </div>
          <Skeleton className="hidden h-6 w-16 shrink-0 rounded-full sm:block" />
          <Skeleton className="h-8 w-20 shrink-0 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 rounded-3xl border bg-card px-5 py-4">
          <Skeleton className="size-11 shrink-0 rounded-2xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3 max-w-44 rounded-md" />
            <Skeleton className="h-3.5 w-1/2 max-w-72 rounded-md" />
          </div>
          <Skeleton className="h-8 w-24 shrink-0 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function FormSkeleton({ rows }: { rows: number }) {
  return (
    <div className="rounded-3xl border bg-card p-6">
      <div className="grid gap-5 sm:grid-cols-2">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24 rounded-md" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        ))}
      </div>
      <div className="mt-6 flex gap-3">
        <Skeleton className="h-10 w-32 rounded-lg" />
        <Skeleton className="h-10 w-24 rounded-lg" />
      </div>
    </div>
  );
}

export function LoadingState({
  label,
  className,
  variant = "cards",
  rows = 5,
}: {
  label?: string | undefined;
  className?: string | undefined;
  /** Match the layout that will replace this placeholder. */
  variant?: LoadingVariant | undefined;
  rows?: number | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn("space-y-4 print:hidden", className)}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        {label ?? t("common.loading")}
      </div>
      <div aria-hidden>
        {variant === "table" ? (
          <TableSkeleton rows={rows} />
        ) : variant === "list" ? (
          <ListSkeleton rows={rows} />
        ) : variant === "form" ? (
          <FormSkeleton rows={rows} />
        ) : variant === "page" ? (
          <div className="space-y-6">
            <div className="rounded-3xl border bg-card p-6">
              <div className="flex items-center gap-3">
                <Skeleton className="size-11 rounded-2xl" />
                <div className="space-y-2">
                  <Skeleton className="h-5 w-44 rounded-md" />
                  <Skeleton className="h-4 w-28 rounded-md" />
                </div>
              </div>
            </div>
            <CardsSkeleton />
          </div>
        ) : (
          <CardsSkeleton />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Empty: explains why it is empty and points at the next action.     */
/* ------------------------------------------------------------------ */

export function EmptyState({
  title,
  hint,
  action,
  secondaryAction,
  icon,
  kind = "empty",
  className,
}: {
  title: string;
  hint?: string | undefined;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  icon?: LucideIcon | undefined;
  /** "search" = nothing matched a filter; pair with a clear-filters action. */
  kind?: "empty" | "search" | undefined;
  className?: string | undefined;
}) {
  return (
    <StateFrame
      icon={icon ?? (kind === "search" ? SearchX : Inbox)}
      tone="primary"
      title={title}
      hint={hint}
      action={action}
      secondaryAction={secondaryAction}
      dashed
      className={className}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Error: recoverable, with retry. Never shows raw error details.     */
/* ------------------------------------------------------------------ */

export function ErrorState({
  title,
  hint,
  onRetry,
  retrying,
  secondaryAction,
  kind = "error",
  className,
}: {
  title: string;
  hint?: string | undefined;
  onRetry?: (() => void) | undefined;
  /** True while the retry is in flight: disables the button, shows progress. */
  retrying?: boolean | undefined;
  secondaryAction?: ReactNode;
  kind?: "error" | "network" | undefined;
  className?: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <StateFrame
      icon={kind === "network" ? WifiOff : TriangleAlert}
      tone="destructive"
      title={title}
      hint={hint ?? t("states.errorHint")}
      role="alert"
      className={className}
      action={
        onRetry ? (
          <Button onClick={onRetry} disabled={retrying} aria-busy={retrying || undefined}>
            {retrying ? (
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <RotateCcw className="size-4 rtl:-scale-x-100" aria-hidden />
            )}
            {retrying ? t("states.retrying") : t("common.retry")}
          </Button>
        ) : undefined
      }
      secondaryAction={secondaryAction}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Permission denied: respectful, reveals nothing about the data.     */
/* ------------------------------------------------------------------ */

export function PermissionDeniedState({
  title,
  hint,
  action,
  secondaryAction,
  className,
}: {
  title?: string | undefined;
  hint?: string | undefined;
  /** A safe way out, e.g. back to the dashboard. */
  action?: ReactNode;
  secondaryAction?: ReactNode;
  className?: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <StateFrame
      icon={LockKeyhole}
      tone="warning"
      title={title ?? t("states.deniedTitle")}
      hint={hint ?? t("states.deniedHint")}
      action={action}
      secondaryAction={secondaryAction}
      className={className}
    />
  );
}

/* ------------------------------------------------------------------ */
/* First run: a short, ordered path from an empty school to ready.    */
/* ------------------------------------------------------------------ */

export interface FirstRunStep {
  title: string;
  hint?: string | undefined;
  done?: boolean | undefined;
  action?: ReactNode;
}

export function FirstRunGuide({
  title,
  hint,
  steps,
  onDismiss,
  className,
}: {
  title?: string | undefined;
  hint?: string | undefined;
  steps: FirstRunStep[];
  onDismiss?: (() => void) | undefined;
  className?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const doneCount = steps.filter((step) => step.done).length;
  const nextIndex = steps.findIndex((step) => !step.done);
  const allDone = steps.length > 0 && nextIndex === -1;
  const number = new Intl.NumberFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB");

  return (
    <section
      aria-label={title ?? t("states.firstRunTitle")}
      className={cn(
        "relative rounded-3xl border border-primary/20 bg-card p-6 shadow-[var(--shadow-card)] print:hidden",
        className,
      )}
    >
      {onDismiss ? (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onDismiss}
          aria-label={t("states.dismiss")}
          className="absolute end-4 top-4 text-muted-foreground"
        >
          <X className="size-4" aria-hidden />
        </Button>
      ) : null}

      <div className="flex items-start gap-3 pe-10">
        <span
          className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-foreground"
          aria-hidden
        >
          <Sparkles className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="font-bold leading-7">{title ?? t("states.firstRunTitle")}</h2>
          <p className="text-sm leading-6 text-muted-foreground">
            {allDone ? t("states.firstRunAllDone") : (hint ?? t("states.firstRunHint"))}
          </p>
        </div>
        <span className="ms-auto shrink-0 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground">
          {t("states.firstRunProgress", {
            done: number.format(doneCount),
            total: number.format(steps.length),
          })}
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={doneCount}
        aria-label={t("states.firstRunProgress", {
          done: number.format(doneCount),
          total: number.format(steps.length),
        })}
        className="mt-5 h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
          style={{ width: `${steps.length === 0 ? 0 : (doneCount / steps.length) * 100}%` }}
        />
      </div>

      <ol className="mt-5 space-y-2">
        {steps.map((step, index) => {
          const isNext = index === nextIndex;
          return (
            <li
              key={step.title}
              aria-current={isNext ? "step" : undefined}
              className={cn(
                "flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3.5",
                isNext ? "border-primary/30 bg-primary/5" : "border-transparent bg-muted/40",
                step.done && "opacity-75",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold",
                  step.done
                    ? "bg-success text-success-foreground"
                    : isNext
                      ? "bg-primary text-primary-foreground"
                      : "bg-card text-muted-foreground ring-1 ring-border",
                )}
              >
                {step.done ? <Check className="size-4" /> : number.format(index + 1)}
              </span>
              <div className="min-w-0 flex-1 basis-48">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold leading-6">
                  {step.title}
                  {step.done ? (
                    <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                      {t("states.firstRunDone")}
                    </span>
                  ) : isNext ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                      {t("states.firstRunNext")}
                    </span>
                  ) : null}
                </p>
                {step.hint ? (
                  <p className="text-sm leading-6 text-muted-foreground">{step.hint}</p>
                ) : null}
              </div>
              {step.action && !step.done ? (
                <span className={cn("ms-auto shrink-0", !isNext && "opacity-80")}>
                  {step.action}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

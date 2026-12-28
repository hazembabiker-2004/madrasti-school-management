import {
  Check,
  Inbox,
  ListChecks,
  LoaderCircle,
  LockKeyhole,
  RotateCcw,
  SearchX,
  TriangleAlert,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { cacheDisplayState } from "@/lib/live-cache";
import { fmtDate, usePrefs } from "@/lib/prefs";
import { recordDaftarError } from "@/lib/ux/daftar-help";
import {
  DaftarMascot,
  MosaicProgress,
  WelcomeMosaic,
  type DaftarPose,
} from "@/components/app/MosaicWelcome";
import { Squiggle } from "@/components/app/notebook";
import { pastelClass, type PastelTone } from "@/components/app/notebook-pastel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Shared page states in the «دفتر المدرسة» identity: a sheet from the
 * register (notebook-surface), the red margin line at the reading start,
 * and the state icon inside a stamp outline — never a tinted bubble chip.
 * Loading, empty, error, permission-denied and the first-run guide share
 * one grammar: stamp, short title, one guiding sentence, one clear next
 * action. Spacing is logical (ms/me/start/end) so Arabic RTL and English
 * mirror without physical offsets, and states never reach paper.
 */

type StateTone = "primary" | "destructive" | "brass" | "success";

const toneInk: Record<StateTone, string> = {
  primary: "text-primary",
  destructive: "text-destructive",
  brass: "text-brass",
  success: "text-success",
};
const tonePastel: Record<StateTone, PastelTone> = {
  primary: "green",
  destructive: "rose",
  brass: "amber",
  success: "green",
};

function StateFrame({
  icon: Icon,
  tone,
  title,
  hint,
  action,
  secondaryAction,
  dashed,
  pose,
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
  pose?: DaftarPose | undefined;
  role?: "alert" | "status" | undefined;
  className?: string | undefined;
}) {
  return (
    <div
      role={role}
      className={cn(
        "ledger-margin flex flex-col items-center gap-2 px-6 py-12 text-center print:hidden",
        dashed ? "rounded-xl border border-dashed border-border-green bg-card" : "notebook-surface",
        tone === "destructive" && "border-margin-red/40 bg-chip-rose/40",
        className,
      )}
    >
      {pose ? <DaftarMascot pose={pose} className="size-20" /> : null}
      <span
        className={cn(
          "mb-1 grid size-12 place-items-center rounded-full",
          pastelClass(tonePastel[tone]),
          toneInk[tone],
        )}
        aria-hidden
      >
        <Icon className="size-6" />
      </span>
      <h2 className="text-lg font-bold leading-7">{title}</h2>
      <Squiggle className="w-16" tone={tone === "destructive" ? "red" : "green"} />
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
        <div key={i} className="notebook-surface p-5">
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="size-9 rounded-md" />
          </div>
          <Skeleton className="mt-4 h-8 w-16 rounded-md" />
        </div>
      ))}
    </div>
  );
}

function TableSkeleton({ rows }: { rows: number }) {
  return (
    <div className="notebook-surface overflow-hidden">
      <div className="flex items-center gap-4 border-b bg-muted/50 px-5 py-3.5">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="hidden h-4 w-20 sm:block" />
        <Skeleton className="hidden h-4 w-20 md:block" />
        <Skeleton className="ms-auto h-4 w-16" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b px-5 py-4 last:border-b-0">
          <Skeleton className="size-9 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5 max-w-48" />
            <Skeleton className="h-3.5 w-3/5 max-w-64" />
          </div>
          <Skeleton className="hidden h-6 w-16 shrink-0 rounded-md sm:block" />
          <Skeleton className="h-8 w-20 shrink-0 rounded-md" />
        </div>
      ))}
    </div>
  );
}

function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="notebook-surface flex items-center gap-4 px-5 py-4">
          <Skeleton className="size-11 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3 max-w-44" />
            <Skeleton className="h-3.5 w-1/2 max-w-72" />
          </div>
          <Skeleton className="h-8 w-24 shrink-0 rounded-md" />
        </div>
      ))}
    </div>
  );
}

function FormSkeleton({ rows }: { rows: number }) {
  return (
    <div className="notebook-surface p-6">
      <div className="grid gap-5 sm:grid-cols-2">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        ))}
      </div>
      <div className="mt-6 flex gap-3">
        <Skeleton className="h-11 w-32 rounded-lg" />
        <Skeleton className="h-11 w-24 rounded-lg" />
      </div>
    </div>
  );
}

export function LoadingState({
  label,
  className,
  variant = "cards",
  rows = 5,
  orgName,
  cachedContent,
  progress,
}: {
  label?: string | undefined;
  className?: string | undefined;
  /** Match the layout that will replace this placeholder. */
  variant?: LoadingVariant | undefined;
  rows?: number | undefined;
  /** Organization name for the mosaic greeting; defaults to the known session org. */
  orgName?: string | undefined;
  /**
   * Last saved copy, shown immediately while fresh data loads —
   * cache first, skeleton only when there is nothing saved yet.
   */
  cachedContent?: ReactNode;
  /** Honest progress from real counts; omit percent if unknown. */
  progress?: { label: string; percent?: number | undefined } | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn("space-y-4 print:hidden", className)}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      {/* Every wait is greeted the same way: دفتر waves while the
          organization name assembles as mosaic, then the data lands. */}
      <WelcomeMosaic
        compact
        {...(orgName ? { orgName } : {})}
        greeting={t("common.welcomeMosaic")}
        hint={label ?? t("common.loading")}
      />
      <span className="sr-only">
        <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
      </span>
      {progress ? (
        <div className="flex flex-wrap items-center gap-3 px-1">
          <MosaicProgress
            label={progress.label}
            {...(progress.percent === undefined ? {} : { percent: progress.percent })}
          />
          <span className="text-sm text-muted-foreground tabular-nums">{progress.label}</span>
        </div>
      ) : null}
      {cachedContent ? (
        <div aria-busy="true">{cachedContent}</div>
      ) : (
        <div aria-hidden>
          {variant === "table" ? (
            <TableSkeleton rows={rows} />
          ) : variant === "list" ? (
            <ListSkeleton rows={rows} />
          ) : variant === "form" ? (
            <FormSkeleton rows={rows} />
          ) : variant === "page" ? (
            <div className="space-y-6">
              <div className="notebook-surface p-6">
                <div className="flex items-center gap-3">
                  <Skeleton className="size-11 rounded-md" />
                  <div className="space-y-2">
                    <Skeleton className="h-5 w-44" />
                    <Skeleton className="h-4 w-28" />
                  </div>
                </div>
              </div>
              <CardsSkeleton />
            </div>
          ) : (
            <CardsSkeleton />
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Live skeleton for one section: register lines being ruled in,     */
/* shaped like the cards that will replace them. The sweep is ink    */
/* moving along the ruled line (styles.css madrasti-skeleton),       */
/* staggered per line, and stills completely under reduced motion.  */
/* ------------------------------------------------------------------ */

export function SectionSkeleton({ label, cards = 2 }: { label?: string; cards?: number }) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4 print:hidden">
      <span className="sr-only">{label ?? t("common.loading")}</span>
      <div aria-hidden className="live-skeleton-group grid gap-4 sm:grid-cols-2">
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className="notebook-surface ledger-margin space-y-3 p-5">
            <div className="flex items-center gap-3">
              <Skeleton className="size-10 rounded-md" />
              <Skeleton className="h-4 w-32" />
            </div>
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3.5 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Honest freshness caption for instantly-displayed cached data: a
 * small register stamp naming the real saved-at time while a
 * background refresh runs, or when the copy on screen is older than
 * the freshness window. Fresh data says nothing — no decoration,
 * no invented "just now". The stamp lands once (stamp-in) when the
 * state changes, like a clerk stamping the page corner.
 */
export function CacheFreshness({
  dataUpdatedAt,
  isFetching,
  hasData = true,
}: {
  dataUpdatedAt: number;
  isFetching: boolean;
  hasData?: boolean;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const state = cacheDisplayState({ hasData, dataUpdatedAt, isFetching });
  if (state === "loading" || state === "instant-fresh" || dataUpdatedAt <= 0) return null;
  const time = fmtDate(new Date(dataUpdatedAt).toISOString(), lang, true);
  return (
    <p
      key={state}
      role="status"
      className="stamp-in inline-flex items-center gap-2 text-xs font-medium text-muted-foreground print:hidden"
    >
      <span className="stamp-outline grid size-6 place-items-center text-brass" aria-hidden>
        <RotateCcw
          className={cn("size-3.5", isFetching && "animate-spin motion-reduce:animate-none")}
        />
      </span>
      {state === "instant-refreshing"
        ? t("common.refreshingSaved", { time })
        : t("common.savedAt", { time })}
    </p>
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
      pose={kind === "search" ? "search" : "sleep"}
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
  // Daftar help: a screen whose error state repeats earns one
  // contextual explanation banner in the shell (never a nag loop).
  useEffect(() => {
    recordDaftarError(window.location.pathname);
  }, []);
  // Duplicate-tap guard: one retry per press burst, then re-armed so a
  // genuinely failed retry can be pressed again.
  const [justRetried, setJustRetried] = useState(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    [],
  );
  const guardedRetry = () => {
    if (retrying || justRetried || !onRetry) return;
    setJustRetried(true);
    retryTimer.current = setTimeout(() => setJustRetried(false), 800);
    onRetry();
  };
  return (
    <StateFrame
      icon={kind === "network" ? WifiOff : TriangleAlert}
      tone="destructive"
      pose="trip"
      title={title}
      hint={hint ?? t("states.errorHint")}
      role="alert"
      className={className}
      action={
        onRetry ? (
          <Button
            variant="outline"
            onClick={guardedRetry}
            disabled={retrying || justRetried}
            aria-busy={retrying || justRetried || undefined}
          >
            {retrying ? (
              <LoaderCircle
                className="size-4 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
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
/* The one compliance surface every gate renders (org, platform, …):  */
/* a brass stamp, not an alarm — the register simply is not yours.    */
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
      tone="brass"
      pose="shield"
      title={title ?? t("states.deniedTitle")}
      hint={hint ?? t("states.deniedHint")}
      action={action}
      secondaryAction={secondaryAction}
      className={className}
    />
  );
}

/* ------------------------------------------------------------------ */
/* First run: the opening page of the register — a short, ordered     */
/* path from an empty school to ready, ticked off like a checklist    */
/* written in the margin.                                             */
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
  const progressLabel = t("states.firstRunProgress", {
    done: number.format(doneCount),
    total: number.format(steps.length),
  });

  return (
    <section
      aria-label={title ?? t("states.firstRunTitle")}
      className={cn("notebook-surface ledger-margin relative p-6 print:hidden", className)}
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

      <div className="double-rule flex items-start gap-3 pb-4 pe-10">
        <span
          className="stamp-outline grid size-11 shrink-0 place-items-center text-primary"
          aria-hidden
        >
          <ListChecks className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="font-bold leading-7">{title ?? t("states.firstRunTitle")}</h2>
          <p className="text-sm leading-6 text-muted-foreground">
            {allDone ? t("states.firstRunAllDone") : (hint ?? t("states.firstRunHint"))}
          </p>
        </div>
        <span className="stamp-outline ms-auto shrink-0 px-2.5 py-1 text-xs font-bold tabular-nums text-primary">
          {progressLabel}
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={doneCount}
        aria-label={progressLabel}
        className="mt-5 h-2 overflow-hidden rounded-md bg-muted"
      >
        <div
          className="h-full rounded-md bg-primary transition-[width] duration-500 motion-reduce:transition-none"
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
                "flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3.5",
                isNext ? "border-primary/40 bg-accent/50" : "border-transparent bg-muted/40",
                step.done && "opacity-75",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-8 shrink-0 place-items-center text-sm font-bold tabular-nums",
                  step.done
                    ? "stamp-in rounded-md bg-success text-success-foreground"
                    : isNext
                      ? "rounded-md bg-primary text-primary-foreground"
                      : "stamp-outline text-muted-foreground",
                )}
              >
                {step.done ? <Check className="size-4" /> : number.format(index + 1)}
              </span>
              <div className="min-w-0 flex-1 basis-48">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold leading-6">
                  {step.title}
                  {step.done ? (
                    <span className="rounded-md border border-success/40 px-2 py-0.5 text-xs font-medium text-success">
                      {t("states.firstRunDone")}
                    </span>
                  ) : isNext ? (
                    <span className="rounded-md border border-primary/40 px-2 py-0.5 text-xs font-medium text-primary">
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

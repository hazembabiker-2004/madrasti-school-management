import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { DeltaChip, ShareBar } from "@/components/app/dashboard-ui";
import { Badge } from "@/components/ui/badge";
import { orgStatusVariant, subscriptionStatusVariant } from "@/lib/platform";
import { cn } from "@/lib/utils";

export function OrgStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const known = ["active", "suspended", "archived"].includes(status);
  return (
    <Badge variant={orgStatusVariant(status)}>
      {known ? t(`platform.orgStatus.${status}`) : status}
    </Badge>
  );
}

export function SubscriptionStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const known = ["trialing", "active", "past_due", "canceled", "expired"].includes(status);
  return (
    <Badge variant={subscriptionStatusVariant(status)}>
      {known ? t(`platform.subscriptionStatus.${status}`) : status}
    </Badge>
  );
}

export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  tone,
  delta,
  deltaLabel,
  deltaInvert,
  share,
  shareLabel,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  hint?: string | undefined;
  tone?: "warning" | "destructive" | undefined;
  /** Signed percent change vs the previous period; null hides the chip. */
  delta?: number | null | undefined;
  deltaLabel?: string | undefined;
  deltaInvert?: boolean | undefined;
  /** 0–100 proportion bar under the value (e.g. active share). */
  share?: number | undefined;
  shareLabel?: string | undefined;
}) {
  const { i18n } = useTranslation();
  const formatted = new Intl.NumberFormat(
    i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB",
  ).format(value);
  return (
    <section className="rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)] transition-shadow hover:shadow-lg motion-reduce:transition-none">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{label}</p>
        <span
          className={cn(
            "grid size-9 place-items-center rounded-xl bg-accent text-accent-foreground",
            tone === "warning" && "bg-warning/15 text-warning-text",
            tone === "destructive" && "bg-destructive/10 text-destructive",
          )}
        >
          <Icon className="size-4" aria-hidden />
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="text-3xl font-bold leading-none tabular-nums">{formatted}</p>
        {delta !== undefined && deltaLabel ? (
          <DeltaChip value={delta} label={deltaLabel} invert={deltaInvert ?? false} />
        ) : null}
      </div>
      {share !== undefined ? (
        <div className="mt-3">
          <ShareBar percent={share} tone={tone} label={shareLabel ?? label} />
        </div>
      ) : null}
      {hint ? <p className="mt-2 text-xs leading-5 text-muted-foreground">{hint}</p> : null}
    </section>
  );
}

export function FieldError({ message }: { message?: string | undefined }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

export function MemberStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const known = ["active", "invited", "suspended", "archived"].includes(status);
  return (
    <Badge
      variant={
        status === "active" ? "default" : status === "suspended" ? "destructive" : "secondary"
      }
    >
      {known ? t(`platform.memberStatus.${status}`) : status}
    </Badge>
  );
}

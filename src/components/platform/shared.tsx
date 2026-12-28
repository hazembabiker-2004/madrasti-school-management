import { CircleAlert, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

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
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  hint?: string | undefined;
  tone?: "warning" | "destructive" | undefined;
}) {
  const { i18n } = useTranslation();
  const formatted = new Intl.NumberFormat(
    i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB",
  ).format(value);
  return (
    <section
      className={cn(
        "rounded-xl border border-border-green p-5 shadow-[var(--shadow-card)]",
        tone === "warning"
          ? "bg-chip-amber"
          : tone === "destructive"
            ? "bg-chip-rose"
            : "bg-chip-green",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-card">
          <Icon
            className={cn(
              "size-5 shrink-0 text-primary",
              tone === "warning" && "text-brass",
              tone === "destructive" && "text-stamp",
            )}
            aria-hidden
          />
        </span>
        <p className="text-sm font-semibold text-foreground/80">{label}</p>
      </div>
      <p className="mt-2 font-display text-[30px] font-extrabold leading-9 tabular-nums text-ink-navy">
        {formatted}
      </p>
      {hint ? <p className="mt-2 text-xs leading-5 text-muted-foreground">{hint}</p> : null}
    </section>
  );
}

export function FieldError({
  id,
  message,
}: {
  id?: string | undefined;
  message?: string | undefined;
}) {
  if (!message) return null;
  return (
    <p
      {...(id ? { id } : {})}
      role="alert"
      className="flex items-start gap-1.5 text-[0.8125rem] font-medium leading-5 text-destructive"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{message}</span>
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

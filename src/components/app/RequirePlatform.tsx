import { Link } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import { RequireAuth } from "@/components/app/RequireAuth";
import { ErrorState, LoadingState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { hasPlatformPerm, PLATFORM_PERMS, type PlatformPerm } from "@/lib/platform";
import { useCtx } from "@/lib/session";

/**
 * Interface gate for platform pages. Hiding is not security: RLS policies and
 * the RPC guards re-check the same permission in the database.
 */
export function RequirePlatform({
  perm = PLATFORM_PERMS.view,
  title,
  subtitle,
  children,
}: {
  perm?: PlatformPerm;
  title: string;
  subtitle?: string | undefined;
  children: ReactNode;
}) {
  return (
    <RequireAuth>
      <PlatformGate perm={perm} title={title} subtitle={subtitle}>
        {children}
      </PlatformGate>
    </RequireAuth>
  );
}

function PlatformGate({
  perm,
  title,
  subtitle,
  children,
}: {
  perm: PlatformPerm;
  title: string;
  subtitle?: string | undefined;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ctx = useCtx();

  return (
    <AppShell title={title} {...(subtitle ? { subtitle } : {})}>
      {ctx.isLoading ? (
        <LoadingState />
      ) : ctx.isError || !ctx.data ? (
        <ErrorState title={t("dashboard.contextError")} onRetry={() => void ctx.refetch()} />
      ) : !hasPlatformPerm(ctx.data.platform_permissions, perm) ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed bg-card px-6 py-12 text-center">
          <span className="grid size-11 place-items-center rounded-full bg-destructive/10 text-destructive">
            <ShieldAlert className="size-5" aria-hidden />
          </span>
          <p className="font-semibold">{t("platform.noAccess")}</p>
          <p className="max-w-md text-sm leading-6 text-muted-foreground">
            {t("platform.noAccessHint")}
          </p>
          <Button asChild variant="outline">
            <Link to="/dashboard">{t("nav.dashboard")}</Link>
          </Button>
        </div>
      ) : (
        children
      )}
    </AppShell>
  );
}

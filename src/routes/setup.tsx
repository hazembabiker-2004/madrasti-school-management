import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CheckCircle2, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import { RequireAuth } from "@/components/app/RequireAuth";
import { ErrorState, LoadingState } from "@/components/app/states";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { isAlreadyClaimed } from "@/lib/auth-flow";
import { errorKey } from "@/lib/errors";
import { useCtx } from "@/lib/session";

export const Route = createFileRoute("/setup")({
  head: () => ({ meta: [{ title: "إعداد المنصة | مدرستي" }] }),
  component: () => (
    <RequireAuth>
      <SetupPage />
    </RequireAuth>
  ),
});

function SetupPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const ctx = useCtx();
  const [claiming, setClaiming] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  async function claim() {
    setClaiming(true);
    setMessage(null);
    try {
      const { error } = await supabase.rpc("claim_platform_admin");
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["ctx"] });
      await navigate({ to: "/dashboard", replace: true });
    } catch (error) {
      setMessage({
        kind: "error",
        text: isAlreadyClaimed(error) ? t("setup.alreadyClaimed") : t(errorKey(error)),
      });
      await queryClient.invalidateQueries({ queryKey: ["ctx"] });
    } finally {
      setClaiming(false);
    }
  }

  return (
    <AppShell title={t("setup.title")}>
      {ctx.isLoading ? (
        <LoadingState />
      ) : ctx.isError ? (
        <ErrorState title={t("dashboard.contextError")} onRetry={() => void ctx.refetch()} />
      ) : !ctx.data?.needs_setup ? (
        <div className="max-w-2xl rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)] sm:p-8">
          <p className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="size-5 text-success" aria-hidden />
            {t("setup.notNeeded")}
          </p>
          <Button asChild className="mt-5">
            <Link to="/dashboard">{t("setup.toDashboard")}</Link>
          </Button>
        </div>
      ) : (
        <div
          aria-busy={claiming}
          className="max-w-2xl rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)] sm:p-8"
        >
          <span className="mb-5 grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary">
            <ShieldCheck className="size-7" aria-hidden />
          </span>
          <p className="leading-7 text-muted-foreground">{t("setup.body")}</p>
          <ol className="mt-6 space-y-3">
            {[t("setup.step1"), t("setup.step2"), t("setup.step3")].map((step, i) => (
              <li
                key={step}
                className="flex items-center gap-3 rounded-2xl border bg-muted/40 px-4 py-3 text-sm font-medium"
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <Alert className="mt-5 border-warning/50 bg-warning/10">
            <TriangleAlert className="size-4" aria-hidden />
            <AlertDescription>{t("setup.warning")}</AlertDescription>
          </Alert>
          <p role="status" aria-live="polite" className="sr-only">
            {claiming ? t("setup.claiming") : ""}
          </p>
          {message ? (
            <Alert
              variant={message.kind === "error" ? "destructive" : "default"}
              aria-live={message.kind === "error" ? "assertive" : "polite"}
              className="mt-4"
            >
              <AlertDescription>{message.text}</AlertDescription>
            </Alert>
          ) : null}
          <Button
            size="lg"
            className="mt-6 h-12 rounded-2xl px-6 text-base font-semibold shadow-[var(--shadow-card)]"
            disabled={claiming}
            aria-busy={claiming}
            onClick={() => void claim()}
          >
            {claiming ? (
              <>
                <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
                {t("setup.claiming")}
              </>
            ) : (
              <>
                <CheckCircle2 className="size-4" aria-hidden />
                {t("setup.claim")}
              </>
            )}
          </Button>
        </div>
      )}
    </AppShell>
  );
}

import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import { RequireAuth } from "@/components/app/RequireAuth";
import { ErrorState, LoadingState } from "@/components/app/states";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { isAlreadyClaimed, scrubCredentialUrl } from "@/lib/auth-flow";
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

  useEffect(() => {
    // Credential parameters belong on /set-password only; scrub any
    // token/code that landed on /setup out of the address bar/history.
    scrubCredentialUrl();
  }, []);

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
        <div className="max-w-2xl notebook-surface p-6 sm:p-8">
          <p className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="size-5 text-success" aria-hidden />
            {t("setup.notNeeded")}
          </p>
          <Button asChild className="mt-5">
            <Link to="/dashboard">{t("setup.toDashboard")}</Link>
          </Button>
        </div>
      ) : (
        <div className="max-w-2xl notebook-surface p-6 sm:p-8">
          <p className="leading-7 text-muted-foreground">{t("setup.body")}</p>
          <Alert className="mt-5">
            <TriangleAlert className="size-4" aria-hidden />
            <AlertDescription>{t("setup.warning")}</AlertDescription>
          </Alert>
          {message ? (
            <Alert variant={message.kind === "error" ? "destructive" : "default"} className="mt-4">
              <AlertDescription>{message.text}</AlertDescription>
            </Alert>
          ) : null}
          <Button
            size="lg"
            className="mt-6 h-11 rounded-xl"
            disabled={claiming}
            onClick={() => void claim()}
          >
            {claiming ? t("setup.claiming") : t("setup.claim")}
          </Button>
        </div>
      )}
    </AppShell>
  );
}

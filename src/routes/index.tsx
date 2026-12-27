import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Brand } from "@/components/app/Brand";
import { ConnectionErrorPage } from "@/components/app/ConnectionState";
import { LoadingState } from "@/components/app/states";
import { supabase } from "@/integrations/supabase/client";
import { destinationFor, isSupabaseConfigError } from "@/lib/auth-flow";
import { parseCtx, type Ctx } from "@/lib/session";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "مدرستي | Madrasti" },
      { name: "description", content: "منصة عربية لإدارة المدارس والمؤسسات التعليمية." },
    ],
  }),
  component: Index,
});

/** Entry point: route by session, then by whether the platform still needs setup. */
function Index() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [configError, setConfigError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session) {
          if (!cancelled) await navigate({ to: "/login", replace: true });
          return;
        }
        let ctx: Ctx | null = null;
        const { data: ctxData, error } = await supabase.rpc("my_context");
        if (!error) ctx = parseCtx(ctxData);
        // Seed the query cache with the context just fetched, so the
        // dashboard shell does not pay for my_context a second time
        // on arrival (it still background-refreshes when stale).
        if (ctx) queryClient.setQueryData(["ctx"], ctx);
        if (!cancelled) await navigate({ to: destinationFor(true, ctx), replace: true });
      } catch (error) {
        if (cancelled) return;
        // Only a genuine configuration failure (missing environment, a
        // non-publishable key, a project-guard rejection) earns the
        // "connection settings are incomplete" alert. A transient
        // network/session failure is not a configuration problem:
        // send the visitor to /login, which handles the retry there,
        // instead of raising a false alert.
        if (isSupabaseConfigError(error)) {
          setConfigError(true);
        } else {
          await navigate({ to: "/login", replace: true });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate, queryClient, attempt]);

  // A genuine configuration failure gets the full دفتر connection
  // page: human reason, real retry, public pages open, and sign-in
  // disabled until the connection works — never a small alert over
  // an enabled button that can only fail.
  if (configError) {
    return (
      <ConnectionErrorPage
        reason="server"
        retrying={false}
        onRetry={() => {
          setConfigError(false);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
      <Brand className="mb-8" />
      <LoadingState />
    </main>
  );
}

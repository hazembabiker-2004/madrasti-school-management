import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { captchaRedirectUrl, renderCaptcha, webCaptchaState } from "@/lib/captcha";

export const Route = createFileRoute("/captcha")({
  head: () => ({ meta: [{ title: "التحقق الأمني | مدرستي" }] }),
  component: CaptchaPage,
});

/**
 * Captcha landing page for the mobile app: Expo opens this page in an auth
 * browser session (EXPO_PUBLIC_CAPTCHA_URL points here on the production
 * domain) and the solved token returns to the app through its fixed
 * madrasti://captcha redirect. The redirect target is hard-coded — no
 * caller-supplied return URL is ever honoured, so this page cannot be used
 * as an open redirector carrying tokens elsewhere.
 */
function CaptchaPage() {
  const { t } = useTranslation();
  const [state] = useState(webCaptchaState);
  const [done, setDone] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (state.kind !== "on" || !containerRef.current) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    renderCaptcha(containerRef.current, state.config, (token) => {
      if (!token) return;
      // Echo the app's one-time state (V-08, pentest3 #9) through the
      // single redirect builder: no well-formed state (>= 32 chars) or
      // a malformed token means no redirect at all, so the app never
      // receives a token it cannot bind to the attempt that asked.
      const attempt = new URLSearchParams(window.location.search).get("state");
      const redirect = captchaRedirectUrl(token, attempt);
      if (!redirect) return;
      setDone(true);
      window.location.href = redirect;
    })
      .then((widget) => {
        if (cancelled) widget.destroy();
        else destroy = widget.destroy;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [state]);

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10 sm:px-8">
      <div className="w-full max-w-md">
        <div className="mb-8">
          <Brand />
        </div>
        <div className="mb-6">
          <h1 className="text-3xl font-bold leading-tight">{t("auth.captchaPageTitle")}</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {t("auth.captchaPageBody")}
          </p>
        </div>
        <div className="space-y-5 notebook-surface p-6 sm:p-8">
          {state.kind === "off" ? (
            <p className="text-sm text-muted-foreground">{t("auth.captchaPageOff")}</p>
          ) : state.kind === "invalid" ? (
            <Alert variant="destructive">
              <AlertDescription>{t("auth.captchaConfigError")}</AlertDescription>
            </Alert>
          ) : done ? (
            <p className="text-sm" role="status">
              {t("auth.captchaPageDone")}
            </p>
          ) : (
            <div ref={containerRef} aria-label={t("auth.captchaLabel")} />
          )}
        </div>
      </div>
    </main>
  );
}

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  captchaOptions,
  renderCaptcha,
  webCaptchaState,
  type CaptchaState,
  type CaptchaWidget,
} from "@/lib/captcha";

export type CaptchaField = {
  /** True when Captcha is configured and a token is required to submit. */
  required: boolean;
  /** True when submission must stop: broken config, or required token missing. */
  blocked: boolean;
  /** Translation key explaining the block, when blocked. */
  blockedKey: "auth.captchaRequired" | "auth.captchaConfigError" | null;
  /** Options fragment for the Supabase Auth call; undefined when off. */
  options: { captchaToken: string } | undefined;
  /** Clears the single-use token and re-arms the widget after an attempt. */
  reset: () => void;
  /** The widget (or config-error alert); null when Captcha is off. */
  element: ReactNode;
};

/**
 * Captcha for an auth form. With no configuration this is inert: no widget,
 * no script, no options — sign-in behaves exactly as it did before. The
 * optional `state` override exists for tests and the /captcha landing page.
 */
export function useCaptchaField(provided?: CaptchaState): CaptchaField {
  const { t } = useTranslation();
  // Configuration is fixed for the page load; pinning it keeps the widget
  // effect from re-rendering the provider widget on every form render.
  const [state] = useState<CaptchaState>(() => provided ?? webCaptchaState());
  const [token, setToken] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<CaptchaWidget | null>(null);
  const config = state.kind === "on" ? state.config : null;

  useEffect(() => {
    if (!config || !containerRef.current) return;
    let cancelled = false;
    renderCaptcha(containerRef.current, config, setToken)
      .then((widget) => {
        if (cancelled) widget.destroy();
        else widgetRef.current = widget;
      })
      .catch(() => setToken(null));
    return () => {
      cancelled = true;
      widgetRef.current?.destroy();
      widgetRef.current = null;
    };
  }, [config]);

  const reset = useCallback(() => {
    setToken(null);
    widgetRef.current?.reset();
  }, []);

  const blockedKey =
    state.kind === "invalid"
      ? ("auth.captchaConfigError" as const)
      : config && !token
        ? ("auth.captchaRequired" as const)
        : null;

  const element =
    state.kind === "off" ? null : state.kind === "invalid" ? (
      <Alert variant="destructive">
        <AlertDescription>{t("auth.captchaConfigError")}</AlertDescription>
      </Alert>
    ) : (
      <div ref={containerRef} aria-label={t("auth.captchaLabel")} />
    );

  return {
    required: Boolean(config),
    blocked: blockedKey !== null,
    blockedKey,
    options: captchaOptions(token),
    reset,
    element,
  };
}

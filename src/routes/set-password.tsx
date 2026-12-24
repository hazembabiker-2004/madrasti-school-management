import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { useCaptchaField } from "@/components/app/CaptchaField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  authLinkNeedsConfirmation,
  decodeAuthTokenIdentity,
  looksLikeSetPasswordCredential,
  mayAcceptInvitations,
  parseSetPasswordLink,
  sessionIdentityTracker,
  validateLogin,
  validateNewPassword,
  type NewPasswordErrors,
  type SetPasswordLink,
} from "@/lib/auth-flow";
import { errorKey } from "@/lib/errors";
import { usePrefs } from "@/lib/prefs";

export const Route = createFileRoute("/set-password")({
  head: () => ({ meta: [{ title: "تعيين كلمة المرور | مدرستي" }] }),
  component: SetPasswordPage,
});

type Phase = "checking" | "confirm" | "set" | "request";

type PendingLink = {
  link: SetPasswordLink;
  // Explicit session-existence flag: an existing user may have no
  // e-mail on the session, and that must never read as a fresh
  // sign-in. currentEmail is display-only.
  hasExistingUser: boolean;
  currentEmail: string;
  incomingEmail: string | null;
};

/**
 * Landing page for invite and password-recovery links, and the recovery
 * request form for visitors without a session.
 *
 * Supabase email links land here with a credential in the URL (fragment
 * tokens for invitations, a PKCE `code` for client-requested recovery,
 * or a token hash). The client never auto-consumes it
 * (detectSessionInUrl is off): this page parses the link strictly,
 * scrubs it from the address bar, and -- when it would replace an
 * active session belonging to a different (or unknown) account --
 * asks for explicit confirmation showing both e-mails before any
 * setSession/exchange. Then updateUser sets the password, with the
 * account e-mail shown on the form. The redirect target must be allow-listed in
 * the Supabase Auth configuration (additional_redirect_urls) at the
 * production domain — until then this screen works for links the operator
 * generates against an allow-listed origin.
 */
function SetPasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { lang, setLang } = usePrefs();
  const [phase, setPhase] = useState<Phase>("checking");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<NewPasswordErrors>({});
  const [emailError, setEmailError] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingLink | null>(null);
  const captcha = useCaptchaField();
  const startedRef = useRef(false);

  async function consumeLink(link: SetPasswordLink) {
    const incoming = link.kind === "tokens" ? decodeAuthTokenIdentity(link.accessToken) : null;
    const result =
      link.kind === "tokens"
        ? await supabase.auth.setSession({
            access_token: link.accessToken,
            refresh_token: link.refreshToken,
          })
        : link.kind === "code"
          ? await supabase.auth.exchangeCodeForSession(link.code)
          : await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
    const user = result.data?.user ?? result.data?.session?.user ?? null;
    // The identity shown before consumption must be the identity the
    // server actually signed in; a forged token payload ends here.
    if (result.error || !user || (incoming && user.id !== incoming.userId)) {
      if (!result.error && user) await supabase.auth.signOut({ scope: "local" });
      setPending(null);
      setNotice({ kind: "error", text: t("auth.setPasswordLinkInvalid") });
      setPhase("request");
      return;
    }
    setPending(null);
    setAccountEmail(user.email ?? incoming?.email ?? null);
    setPhase("set");
  }

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    async function resolveSession() {
      const url = window.location.href;
      const link = parseSetPasswordLink(url);
      // Scrub any credential-shaped parameter from the address bar and
      // history immediately, valid link or not.
      if (looksLikeSetPasswordCredential(url)) {
        window.history.replaceState(null, "", "/set-password");
      }
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const existing = data.session?.user ?? null;
      if (!link) {
        if (looksLikeSetPasswordCredential(url)) {
          setNotice({ kind: "error", text: t("auth.setPasswordLinkInvalid") });
          setPhase("request");
          return;
        }
        setAccountEmail(existing?.email ?? null);
        setPhase(existing ? "set" : "request");
        return;
      }
      const incoming = link.kind === "tokens" ? decodeAuthTokenIdentity(link.accessToken) : null;
      if (authLinkNeedsConfirmation(existing?.id, incoming)) {
        setPending({
          link,
          hasExistingUser: existing !== null,
          currentEmail: existing?.email ?? "",
          incomingEmail: incoming?.email ?? null,
        });
        setPhase("confirm");
        return;
      }
      await consumeLink(link);
    }
    void resolveSession();
    // Runs once on mount; consumeLink/t are read through the closure of
    // the first render, which is the render that captured the link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onSetPassword(event: FormEvent) {
    event.preventDefault();
    const errors = validateNewPassword(password, confirm);
    setFieldErrors(errors);
    setNotice(null);
    if (Object.keys(errors).length > 0) return;
    setSubmitting(true);
    try {
      const { data, error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      await queryClient.cancelQueries();
      queryClient.clear();
      sessionIdentityTracker.record(data.user?.id ?? null);
      // An invited user sets their password before claiming memberships.
      if (mayAcceptInvitations(data.user)) {
        await supabase.rpc("accept_invitations").then(
          () => undefined,
          () => undefined,
        );
      }
      await navigate({ to: "/", replace: true });
    } catch (error) {
      setNotice({ kind: "error", text: t(errorKey(error)) });
    } finally {
      setSubmitting(false);
    }
  }

  async function onRequestLink(event: FormEvent) {
    event.preventDefault();
    const invalid = Boolean(validateLogin(email, "long-enough").email);
    setEmailError(invalid);
    setNotice(null);
    if (invalid) return;
    if (captcha.blocked && captcha.blockedKey) {
      setNotice({ kind: "error", text: t(captcha.blockedKey) });
      return;
    }
    setSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/set-password`,
        ...(captcha.options ?? {}),
      });
      if (error) throw error;
      // Generic wording either way: never reveal whether the email exists.
      setNotice({ kind: "info", text: t("auth.resetLinkSent") });
    } catch (error) {
      captcha.reset();
      setNotice({ kind: "error", text: t(errorKey(error)) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10 sm:px-8">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center justify-between">
          <Brand />
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("common.language")}
            onClick={() => setLang(lang === "ar" ? "en" : "ar")}
          >
            {lang === "ar" ? "EN" : "عربي"}
          </Button>
        </div>
        <div className="mb-6">
          <h1 className="text-3xl font-bold leading-tight">
            {t(
              phase === "confirm"
                ? "auth.setPasswordConfirmTitle"
                : phase === "set"
                  ? "auth.setPasswordTitle"
                  : "auth.resetLinkTitle",
            )}
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {phase === "confirm" && pending
              ? pending.hasExistingUser
                ? pending.currentEmail
                  ? pending.incomingEmail
                    ? t("auth.setPasswordConfirmKnown", {
                        current: pending.currentEmail,
                        incoming: pending.incomingEmail,
                      })
                    : t("auth.setPasswordConfirmUnknown", { current: pending.currentEmail })
                  : pending.incomingEmail
                    ? t("auth.setPasswordConfirmSessionKnown", {
                        incoming: pending.incomingEmail,
                      })
                    : t("auth.setPasswordConfirmSessionUnknown")
                : pending.incomingEmail
                  ? t("auth.setPasswordConfirmFreshKnown", { incoming: pending.incomingEmail })
                  : t("auth.setPasswordConfirmFreshUnknown")
              : t(phase === "set" ? "auth.setPasswordBody" : "auth.resetLinkBody")}
          </p>
        </div>

        {notice ? (
          <Alert variant={notice.kind === "error" ? "destructive" : "default"} className="mb-5">
            <AlertDescription>{notice.text}</AlertDescription>
          </Alert>
        ) : null}

        {phase === "checking" ? (
          <p className="notebook-surface p-6 text-sm text-muted-foreground" role="status">
            {t("common.loading")}
          </p>
        ) : phase === "confirm" && pending ? (
          <div className="space-y-3 notebook-surface p-6 sm:p-8">
            <Button
              type="button"
              size="lg"
              className="h-11 w-full rounded-xl"
              disabled={submitting}
              onClick={() => {
                setSubmitting(true);
                void consumeLink(pending.link).finally(() => setSubmitting(false));
              }}
            >
              {t("auth.setPasswordConfirmContinue")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="lg"
              className="h-11 w-full rounded-xl"
              disabled={submitting}
              onClick={() => {
                setPending(null);
                void navigate({ to: "/", replace: true });
              }}
            >
              {t(
                pending.hasExistingUser
                  ? "auth.setPasswordConfirmCancel"
                  : "auth.setPasswordConfirmFreshCancel",
              )}
            </Button>
          </div>
        ) : phase === "set" ? (
          <form
            onSubmit={onSetPassword}
            noValidate
            className="space-y-5 notebook-surface p-6 sm:p-8"
          >
            {accountEmail ? (
              <p className="text-sm font-medium" dir="auto">
                {t("auth.setPasswordFor", { email: accountEmail })}
              </p>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="new-password">{t("auth.newPassword")}</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                dir="ltr"
                className="h-11 rounded-xl text-start"
                placeholder={t("auth.passwordPlaceholder")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? "new-password-error" : undefined}
              />
              {fieldErrors.password ? (
                <p id="new-password-error" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.password}`)}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">{t("auth.confirmPassword")}</Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                dir="ltr"
                className="h-11 rounded-xl text-start"
                placeholder={t("auth.passwordPlaceholder")}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                aria-invalid={Boolean(fieldErrors.confirm)}
                aria-describedby={fieldErrors.confirm ? "confirm-password-error" : undefined}
              />
              {fieldErrors.confirm ? (
                <p id="confirm-password-error" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.confirm}`)}
                </p>
              ) : null}
            </div>
            <Button
              type="submit"
              size="lg"
              className="h-11 w-full rounded-xl"
              disabled={submitting}
            >
              {submitting ? t("auth.savingPassword") : t("auth.savePassword")}
            </Button>
          </form>
        ) : (
          <form
            onSubmit={onRequestLink}
            noValidate
            className="space-y-5 notebook-surface p-6 sm:p-8"
          >
            <div className="space-y-2">
              <Label htmlFor="reset-email">{t("auth.email")}</Label>
              <Input
                id="reset-email"
                type="email"
                autoComplete="email"
                dir="ltr"
                className="h-11 rounded-xl text-start"
                placeholder={t("auth.emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={emailError}
                aria-describedby={emailError ? "reset-email-error" : undefined}
              />
              {emailError ? (
                <p id="reset-email-error" className="text-sm text-destructive">
                  {t("auth.invalidEmail")}
                </p>
              ) : null}
            </div>
            {captcha.element}
            <Button
              type="submit"
              size="lg"
              className="h-11 w-full rounded-xl"
              disabled={submitting}
            >
              {submitting ? t("auth.sendingResetLink") : t("auth.sendResetLink")}
            </Button>
          </form>
        )}

        <p className="mt-5 text-center text-sm">
          <Link
            to="/login"
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {t("auth.backToLogin")}
          </Link>
        </p>
      </div>
    </main>
  );
}

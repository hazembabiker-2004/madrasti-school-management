import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { ArrowRight, Check, Eye, EyeOff, Info, Lock } from "lucide-react";

import { Brand } from "@/components/app/Brand";
import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { Squiggle } from "@/components/app/notebook";
import { useCaptchaField } from "@/components/app/CaptchaField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  authLinkNeedsConfirmation,
  isReauthenticationRequired,
  looksLikeSetPasswordCredential,
  parseSetPasswordLink,
  sessionIdentityTracker,
  validateLogin,
  validateNewPassword,
  type NewPasswordErrors,
  type SetPasswordLink,
} from "@/lib/auth-flow";
import { takeCredentialLink } from "@/lib/device-security";
import { errorKey } from "@/lib/errors";
import { usePrefs } from "@/lib/prefs";

export const Route = createFileRoute("/set-password")({
  head: () => ({ meta: [{ title: "تعيين كلمة المرور | مدرستي" }] }),
  component: SetPasswordPage,
});

type Phase = "checking" | "confirm" | "set" | "request";

/**
 * How the set-password session was obtained. A credential link
 * (recovery/invite) proves mailbox control, so no current password is
 * asked; a pre-existing session changing its password in place must
 * re-prove the current password (and a reauthentication code when
 * Supabase's secure-password-change window has passed).
 */
type PasswordSource = "link" | "session";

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
  const [source, setSource] = useState<PasswordSource>("link");
  const [email, setEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [currentPasswordError, setCurrentPasswordError] = useState(false);
  const [reauthCode, setReauthCode] = useState("");
  const [reauthNeeded, setReauthNeeded] = useState(false);
  const [reauthError, setReauthError] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<NewPasswordErrors>({});
  const [emailError, setEmailError] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  // Identity the form was opened for; re-checked immediately before
  // updateUser so a session switch in another tab cannot redirect
  // the new password to a different account (pentest5 retest).
  const [accountUserId, setAccountUserId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingLink | null>(null);
  const captcha = useCaptchaField();
  const startedRef = useRef(false);

  async function consumeLink(link: SetPasswordLink) {
    const result =
      link.kind === "code"
        ? await supabase.auth.exchangeCodeForSession(link.code)
        : await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
    const user = result.data?.user ?? result.data?.session?.user ?? null;
    // The identity shown before consumption must be the identity the
    // server actually signed in; a forged token payload ends here.
    if (result.error || !user) {
      if (!result.error && user) await supabase.auth.signOut({ scope: "local" });
      setPending(null);
      setNotice({ kind: "error", text: t("auth.setPasswordLinkInvalid") });
      setPhase("request");
      return;
    }
    setPending(null);
    setSource("link");
    setAccountUserId(user.id);
    setAccountEmail(user.email ?? null);
    setPhase("set");
  }

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    async function resolveSession() {
      // The boot script already scrubbed the credential from the URL
      // (before the bundle loaded) and stashed the link in page
      // memory; fall back to the live URL for client-side arrivals.
      const url = takeCredentialLink() ?? window.location.href;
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
        setAccountUserId(existing?.id ?? null);
        setAccountEmail(existing?.email ?? null);
        // No credential link: this is an in-session password change,
        // which must re-prove the current password below.
        setSource("session");
        setPhase(existing ? "set" : "request");
        return;
      }
      if (authLinkNeedsConfirmation(existing?.id, null)) {
        setPending({
          link,
          hasExistingUser: existing !== null,
          currentEmail: existing?.email ?? "",
          incomingEmail: null,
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
    const missingCurrent = source === "session" && !currentPassword;
    setCurrentPasswordError(missingCurrent);
    const missingReauth = reauthNeeded && !reauthCode.trim();
    setReauthError(missingReauth);
    if (Object.keys(errors).length > 0 || missingCurrent || missingReauth) return;
    setSubmitting(true);
    try {
      const { data: sessionData } = await supabase.auth
        .getSession()
        .catch(() => ({ data: { session: null } }));
      if (!accountUserId || sessionData.session?.user?.id !== accountUserId) {
        setNotice({ kind: "error", text: t("auth.setPasswordLinkInvalid") });
        setPhase("request");
        return;
      }
      const { data, error } = await supabase.auth.updateUser({
        password,
        // In-session change: prove the current password. Server-side
        // this is enforced when the project requires it, and ignored
        // harmlessly where it does not.
        ...(source === "session" ? { current_password: currentPassword } : {}),
        // Secure password change: after reauthenticate() the emailed
        // code rides along as the nonce that authorizes the update.
        ...(reauthNeeded ? { nonce: reauthCode.trim() } : {}),
      });
      if (!error && data.user && data.user.id !== accountUserId) {
        setNotice({ kind: "error", text: t("auth.setPasswordLinkInvalid") });
        setPhase("request");
        return;
      }
      if (error) {
        if (source === "session" && !reauthNeeded && isReauthenticationRequired(error)) {
          // Session is older than Supabase's recent-sign-in window:
          // email a reauthentication code and let the user retry with
          // it, instead of dead-ending the password change.
          const { error: reauthSendError } = await supabase.auth.reauthenticate();
          if (reauthSendError) throw reauthSendError;
          setReauthNeeded(true);
          setNotice({ kind: "info", text: t("auth.reauthCodeSent") });
          return;
        }
        throw error;
      }
      // A password change — above all a recovery, where the old
      // password may be compromised — must evict every other session;
      // only this device stays signed in. Failure is surfaced and the
      // form stays put so saving again retries the eviction.
      const { error: othersError } = await supabase.auth.signOut({ scope: "others" });
      if (othersError) {
        setNotice({ kind: "error", text: t("auth.otherSessionsSignOutFailed") });
        return;
      }
      await queryClient.cancelQueries();
      queryClient.clear();
      sessionIdentityTracker.record(data.user?.id ?? null);
      // Setting a password never accepts invitations automatically
      // (wave324 vuln 7): each organization invitation is accepted or
      // rejected explicitly on the dashboard.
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

  const strengthScore =
    (password.length >= 10 ? 1 : 0) +
    (password.length >= 14 ? 1 : 0) +
    (/[0-9]/.test(password) && /[^0-9A-Za-z]/.test(password) ? 1 : 0) +
    (/[a-z]/.test(password) && /[A-Z]/.test(password) ? 1 : 0);
  const strengthLabel =
    strengthScore >= 3
      ? t("auth.strengthStrong")
      : strengthScore >= 2
        ? t("auth.strengthMedium")
        : t("auth.strengthWeak");

  return (
    <main className="spiral-holes flex min-h-screen items-center justify-center px-4 py-10 pe-6 sm:px-8">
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
          <div className="relative mb-5 flex items-center justify-center gap-3 rounded-[22px] bg-primary-deep px-5 py-4 text-white">
            <DaftarMascot pose="key" className="size-20 shrink-0" />
            <span className="font-display text-3xl font-extrabold text-white">
              {t("common.daftarName")}
            </span>
          </div>
          <h1 className="text-[28px] font-extrabold leading-[34px]">
            {t(
              phase === "confirm"
                ? "auth.setPasswordConfirmTitle"
                : phase === "set"
                  ? "auth.setPasswordTitle"
                  : "auth.resetLinkTitle",
            )}
          </h1>
          <Squiggle className="mt-1.5" />
          <p className="mt-2 text-base leading-7 text-muted-foreground">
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
              className="min-h-[54px] w-full text-[17px]"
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
              className="min-h-[54px] w-full text-[17px]"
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
            {source === "session" ? (
              <div className="space-y-2">
                <Label htmlFor="current-password">{t("auth.currentPassword")}</Label>
                <div className="relative">
                  <span
                    aria-hidden
                    className="pointer-events-none absolute start-2.5 top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-chip-amber text-chip-amber-foreground"
                  >
                    <Lock className="size-4" aria-hidden />
                  </span>
                  <Input
                    id="current-password"
                    type="password"
                    autoComplete="current-password"
                    dir="ltr"
                    className="ps-14 text-start"
                    placeholder={t("auth.passwordPlaceholder")}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    aria-invalid={currentPasswordError}
                    aria-describedby={currentPasswordError ? "current-password-error" : undefined}
                  />
                </div>
                {currentPasswordError ? (
                  <p id="current-password-error" className="text-sm text-destructive">
                    {t("auth.currentPasswordRequired")}
                  </p>
                ) : null}
              </div>
            ) : null}
            {reauthNeeded ? (
              <div className="space-y-2">
                <Label htmlFor="reauth-code">{t("auth.reauthCode")}</Label>
                <Input
                  id="reauth-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  dir="ltr"
                  className="text-start"
                  value={reauthCode}
                  onChange={(e) => setReauthCode(e.target.value)}
                  aria-invalid={reauthError}
                  aria-describedby={reauthError ? "reauth-code-error" : undefined}
                />
                {reauthError ? (
                  <p id="reauth-code-error" className="text-sm text-destructive">
                    {t("auth.reauthCodeRequired")}
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="new-password">{t("auth.newPassword")}</Label>
              <div className="relative">
                <span
                  aria-hidden
                  className="pointer-events-none absolute start-2.5 top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-chip-amber text-chip-amber-foreground"
                >
                  <Lock className="size-4" aria-hidden />
                </span>
                <Input
                  id="new-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  dir="ltr"
                  className="pe-12 ps-14 text-start"
                  placeholder={t("auth.passwordPlaceholder")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? "new-password-error" : undefined}
                />
                <button
                  type="button"
                  className="absolute end-1.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-chip-sand focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green"
                  aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {fieldErrors.password ? (
                <p id="new-password-error" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.password}`)}
                </p>
              ) : null}
            </div>
            <div>
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold">{t("auth.passwordStrength")}</span>
                <span className="font-bold text-primary">{strengthLabel}</span>
              </div>
              <div
                role="progressbar"
                aria-label={t("auth.passwordStrength")}
                aria-valuemin={0}
                aria-valuemax={4}
                aria-valuenow={strengthScore}
                className="mt-2 flex gap-1.5"
              >
                {[0, 1, 2, 3].map((i) => (
                  <span
                    key={i}
                    aria-hidden
                    className={
                      i < strengthScore
                        ? "h-2 flex-1 rounded-full bg-primary-bright"
                        : "h-2 flex-1 rounded-full bg-paper-deep"
                    }
                  />
                ))}
              </div>
              <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Info className="size-4" aria-hidden />
                {t("auth.passwordRule")}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">{t("auth.confirmPassword")}</Label>
              <div className="relative">
                <span
                  aria-hidden
                  className="pointer-events-none absolute start-2.5 top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-chip-amber text-chip-amber-foreground"
                >
                  <Lock className="size-4" aria-hidden />
                </span>
                <Input
                  id="confirm-password"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  dir="ltr"
                  className="pe-12 ps-14 text-start"
                  placeholder={t("auth.passwordPlaceholder")}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.confirm)}
                  aria-describedby={fieldErrors.confirm ? "confirm-password-error" : undefined}
                />
                <button
                  type="button"
                  className="absolute end-1.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-chip-sand focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green"
                  aria-label={showConfirm ? t("auth.hidePassword") : t("auth.showPassword")}
                  onClick={() => setShowConfirm((v) => !v)}
                >
                  {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {fieldErrors.confirm ? (
                <p id="confirm-password-error" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.confirm}`)}
                </p>
              ) : null}
            </div>
            <Button
              type="submit"
              size="lg"
              className="min-h-[54px] w-full text-[17px]"
              disabled={submitting}
            >
              <Check className="size-5" aria-hidden />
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
                className="text-start"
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
              className="min-h-[54px] w-full text-[17px]"
              disabled={submitting}
            >
              {submitting ? t("auth.sendingResetLink") : t("auth.sendResetLink")}
            </Button>
          </form>
        )}

        <p className="mt-5 text-center text-sm">
          <Link
            to="/login"
            className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline-offset-4 hover:underline"
          >
            <ArrowRight className="size-4 rtl:rotate-0 ltr:rotate-180" aria-hidden />
            {t("auth.backToLogin")}
          </Link>
        </p>
      </div>
    </main>
  );
}

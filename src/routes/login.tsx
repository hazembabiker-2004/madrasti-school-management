import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Download,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Lock,
  Mail,
  ScrollText,
  ShieldCheck,
  Code2,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { ConnectionRetryButton } from "@/components/app/ConnectionState";
import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { SpeechBubble, Squiggle, StampCircle } from "@/components/app/notebook";
import { useCaptchaField } from "@/components/app/CaptchaField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import {
  isSupabaseConfigError,
  scrubCredentialUrl,
  sessionIdentityTracker,
  validateLogin,
  type LoginErrors,
} from "@/lib/auth-flow";
import { useConnection } from "@/lib/connection-context";
import { isSharedDevice, setSharedDevice } from "@/lib/device-security";
import { errorKey } from "@/lib/errors";
import { usePrefs } from "@/lib/prefs";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: "تسجيل الدخول | مدرستي" }] }),
  component: LoginPage,
});

function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const connection = useConnection();
  const { lang, setLang } = usePrefs();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LoginErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Once the connection itself is proven down, sign-in stays
  // disabled with the human reason — no repeated doomed submits.
  const [connectionDown, setConnectionDown] = useState(false);
  // Duplicate-submit guard: the ref closes the gap before the
  // disabled state re-renders (double tap / Enter repeat).
  const submittingRef = useRef(false);
  // Shared-device choice: server snapshot is off (no storage there),
  // the client snapshot reads the saved flag after hydration.
  const savedSharedDevice = useSyncExternalStore(
    () => () => undefined,
    isSharedDevice,
    () => false,
  );
  const [sharedDeviceOverride, setSharedDeviceState] = useState<boolean | null>(null);
  const sharedDevice = sharedDeviceOverride ?? savedSharedDevice;
  // Inert unless Captcha is configured (see src/lib/captcha.ts).
  const captcha = useCaptchaField();

  useEffect(() => {
    // A credential link belongs on /set-password only; scrub any
    // token/code that landed here out of the address bar and history.
    scrubCredentialUrl();
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (submittingRef.current) return;
    const errors = validateLogin(email, password);
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) return;
    if (captcha.blocked && captcha.blockedKey) {
      setFormError(t(captcha.blockedKey));
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
        ...(captcha.options ? { options: captcha.options } : {}),
      });
      if (error) throw error;
      // Drop any previous account's cached context/permissions (shared
      // device, expired session) before this session reads anything, and
      // record the new identity so RequireAuth's first mount compares
      // against it instead of treating the cache as unconfirmed.
      await queryClient.cancelQueries();
      queryClient.clear();
      sessionIdentityTracker.record(data.user?.id ?? null);
      // Invitations are never claimed automatically (wave324 vuln 7):
      // the dashboard lists each pending organization invitation for an
      // explicit accept/reject decision by the invitee.
      await navigate({ to: "/", replace: true });
    } catch (error) {
      // Captcha tokens are single-use; re-arm the widget for the retry.
      captcha.reset();
      // Every configuration failure the guards can throw (missing env,
      // non-publishable key, wrong project, …), not only the missing
      // one: sign-in pauses with the honest reason and a retry that
      // re-checks the connection and re-enables the form, instead of
      // a generic error on a button that can only fail again.
      if (isSupabaseConfigError(error)) {
        setConnectionDown(true);
        setFormError(t("connection.serverReason"));
      } else {
        setFormError(t(errorKey(error)));
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  // Retry is never a dead end: it re-checks the connection through
  // the root (runtime config fetch; failure settles onto the full
  // connection-error page) and re-enables sign-in right away, so a
  // repaired configuration works without reloading the page.
  function onRetryConnection() {
    setConnectionDown(false);
    setFormError(null);
    connection.retry();
  }

  const features = [
    { icon: ShieldCheck, label: t("auth.featureTenants") },
    { icon: KeyRound, label: t("auth.featureRoles") },
    { icon: ScrollText, label: t("auth.featureAudit") },
  ];

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-primary-deep text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="flex items-center gap-4">
          <Brand />
          <DaftarMascot className="size-20" />
        </div>
        <div className="max-w-lg">
          <h2 className="text-4xl font-extrabold leading-snug text-white">
            {t("auth.panelTitle")}
          </h2>
          <p className="mt-4 text-lg leading-9 opacity-90">{t("auth.panelBody")}</p>
          <ul className="mt-8 space-y-3">
            {features.map((f) => (
              <li key={f.label} className="flex items-center gap-3 text-base">
                <span className="grid size-11 place-items-center rounded-[14px] bg-chip-green text-primary">
                  <f.icon className="size-4" aria-hidden />
                </span>
                {f.label}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sm opacity-80">{t("common.tagline")}</p>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div className="relative mx-auto text-center lg:mx-0 lg:text-start">
              <div className="relative inline-block">
                <DaftarMascot className="size-24" />
                <SpeechBubble className="absolute -top-2 start-full ms-1 whitespace-nowrap">
                  {t("auth.welcomeBubble")}
                </SpeechBubble>
              </div>
              <StampCircle className="absolute -end-24 top-6 hidden sm:grid lg:hidden">
                {t("common.sudanStamp")}
              </StampCircle>
              <h1 className="mt-2 font-display text-5xl font-extrabold leading-tight text-ink-navy">
                {t("common.appName")}
              </h1>
              <p className="mt-1 text-lg font-semibold text-primary">{t("common.tagline")}</p>
              <Squiggle tone="red" className="mx-auto mt-2 lg:mx-0" />
              <p className="mt-2 text-base leading-7 text-muted-foreground">{t("auth.subtitle")}</p>
              <span className="sr-only">{t("auth.title")}</span>
            </div>
            <Button
              variant="ghost"
              className="min-h-11 text-base"
              aria-label={t("common.language")}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
            >
              {lang === "ar" ? "EN" : "عربي"}
            </Button>
          </div>

          <form
            onSubmit={onSubmit}
            noValidate
            className="notebook-surface ruled-paper ledger-margin space-y-5 p-6 sm:p-8"
          >
            {formError ? (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="email">{t("auth.email")}</Label>
              <div className="relative">
                <span
                  aria-hidden
                  className="pointer-events-none absolute start-2.5 top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-chip-green text-primary"
                >
                  <Mail className="size-4" aria-hidden />
                </span>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  dir="ltr"
                  className="ps-14 text-start"
                  placeholder={t("auth.emailPlaceholder")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? "email-error" : undefined}
                />
              </div>
              {fieldErrors.email ? (
                <p id="email-error" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.email}`)}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("auth.password")}</Label>
              <div className="relative">
                <span
                  aria-hidden
                  className="pointer-events-none absolute start-2.5 top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-chip-amber text-chip-amber-foreground"
                >
                  <Lock className="size-4" aria-hidden />
                </span>
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  dir="ltr"
                  className="pe-12 ps-14 text-start"
                  placeholder={t("auth.passwordPlaceholder")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? "password-error" : undefined}
                />
                <button
                  type="button"
                  className="absolute end-1.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-chip-sand focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green"
                  aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {fieldErrors.password ? (
                <p id="password-error" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.password}`)}
                </p>
              ) : null}
            </div>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-base">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0 accent-primary"
                checked={sharedDevice}
                onChange={(e) => {
                  setSharedDeviceState(e.target.checked);
                  setSharedDevice(e.target.checked);
                }}
              />
              <span>
                <span className="font-medium">{t("auth.sharedDevice")}</span>
                <span className="block text-muted-foreground">{t("auth.sharedDeviceHint")}</span>
              </span>
            </label>
            {captcha.element}
            {connectionDown ? (
              <div className="space-y-3">
                <p className="text-base font-medium text-stamp">{t("connection.signInDisabled")}</p>
                <ConnectionRetryButton
                  retrying={connection.retrying}
                  onRetry={onRetryConnection}
                  className="w-full"
                />
              </div>
            ) : null}
            <Button
              type="submit"
              size="lg"
              className="min-h-[54px] w-full text-[17px]"
              disabled={submitting || connectionDown}
              aria-busy={submitting || undefined}
            >
              {submitting ? t("auth.signingIn") : t("auth.signIn")}
              <ArrowLeft className="size-5 rtl:rotate-0 ltr:rotate-180" aria-hidden />
            </Button>
            <p className="text-start text-sm">
              <Link
                to="/set-password"
                className="inline-flex min-h-11 items-center px-2 font-semibold text-primary underline-offset-4 hover:underline"
              >
                {t("auth.forgotPassword")}
              </Link>
            </p>
          </form>
          <nav
            aria-label={t("public.nav.footerNav")}
            className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-1 text-base text-muted-foreground"
          >
            {(
              [
                ["/download", "public.nav.download", Download],
                ["/about", "public.nav.about", Info],
                ["/privacy", "public.nav.privacy", ShieldCheck],
                ["/developer", "public.nav.developer", Code2],
              ] as const
            ).map(([to, key, Icon]) => (
              <Link
                key={to}
                to={to}
                className="inline-flex min-h-11 flex-col items-center gap-1 rounded-[14px] px-3 py-2 font-semibold text-primary transition-colors hover:bg-chip-green focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green"
              >
                <Icon className="size-5" aria-hidden />
                {t(key)}
              </Link>
            ))}
          </nav>
        </div>
      </section>
    </main>
  );
}

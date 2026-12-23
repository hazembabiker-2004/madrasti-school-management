import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Eye, EyeOff, KeyRound, Loader2, Lock, Mail, ScrollText, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { mayAcceptInvitations, validateLogin, type LoginErrors } from "@/lib/auth-flow";
import { errorKey } from "@/lib/errors";
import { usePrefs } from "@/lib/prefs";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: "تسجيل الدخول | مدرستي" }] }),
  component: LoginPage,
});

function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { lang, setLang } = usePrefs();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LoginErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const errors = validateLogin(email, password);
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) return;
    setSubmitting(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      // Claim pending invitations only for a confirmed email; failure here
      // must not block sign-in — the dashboard context is the source of truth.
      if (mayAcceptInvitations(data.user)) {
        await supabase.rpc("accept_invitations").then(
          () => undefined,
          () => undefined,
        );
      }
      await navigate({ to: "/", replace: true });
    } catch (error) {
      const message = (error as { message?: string })?.message ?? "";
      setFormError(
        /Missing Supabase environment/i.test(message) ? t("auth.configError") : t(errorKey(error)),
      );
    } finally {
      setSubmitting(false);
    }
  }

  const features = [
    { icon: ShieldCheck, label: t("auth.featureTenants") },
    { icon: KeyRound, label: t("auth.featureRoles") },
    { icon: ScrollText, label: t("auth.featureAudit") },
  ];

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-gradient-to-bl from-sidebar via-sidebar to-sidebar-accent text-sidebar-foreground lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Brand />
        <div className="max-w-lg">
          <h2 className="text-5xl font-extrabold leading-snug tracking-tight">
            {t("auth.panelTitle")}
          </h2>
          <p className="mt-4 leading-8 text-sidebar-foreground/90">{t("auth.panelBody")}</p>
          <ul className="mt-8 space-y-3">
            {features.map((f) => (
              <li
                key={f.label}
                className="flex items-center gap-3 rounded-2xl border border-sidebar-border/60 bg-sidebar-accent/50 px-4 py-3 text-sm font-medium backdrop-blur"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sidebar-primary/25 text-sidebar-primary-foreground">
                  <f.icon className="size-4" aria-hidden />
                </span>
                {f.label}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-sidebar-foreground/85">{t("common.tagline")}</p>
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -end-32 size-96 rounded-full bg-sidebar-primary/30 blur-3xl motion-safe:animate-pulse"
        />
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden">
            <Brand />
            <ul className="mt-4 flex flex-wrap gap-2">
              {features.map((f) => (
                <li
                  key={f.label}
                  className="flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-xs font-medium"
                >
                  <f.icon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  {f.label}
                </li>
              ))}
            </ul>
          </div>
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold leading-tight">{t("auth.title")}</h1>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{t("auth.subtitle")}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("common.language")}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
            >
              {lang === "ar" ? "EN" : "عربي"}
            </Button>
          </div>

          <form
            onSubmit={onSubmit}
            noValidate
            aria-busy={submitting}
            className="space-y-5 rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)] sm:p-8"
          >
            <p role="status" aria-live="polite" className="sr-only">
              {submitting ? t("auth.signingIn") : ""}
            </p>
            {formError ? (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="email">{t("auth.email")}</Label>
              <div dir="ltr" className="relative">
                <Mail
                  className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  dir="ltr"
                  className="h-12 rounded-2xl ps-10 text-start transition-shadow focus-visible:shadow-[var(--shadow-card)]"
                  placeholder={t("auth.emailPlaceholder")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? "email-error" : undefined}
                />
              </div>
              {fieldErrors.email ? (
                <p id="email-error" role="alert" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.email}`)}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("auth.password")}</Label>
              <div dir="ltr" className="relative">
                <Lock
                  className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  dir="ltr"
                  className="h-12 rounded-2xl pe-12 ps-10 text-start transition-shadow focus-visible:shadow-[var(--shadow-card)]"
                  placeholder={t("auth.passwordPlaceholder")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? "password-error" : undefined}
                />
                <button
                  type="button"
                  className="absolute end-0.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? (
                    <EyeOff className="size-5" aria-hidden />
                  ) : (
                    <Eye className="size-5" aria-hidden />
                  )}
                </button>
              </div>
              {fieldErrors.password ? (
                <p id="password-error" role="alert" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.password}`)}
                </p>
              ) : null}
            </div>
            <Button
              type="submit"
              size="lg"
              className="h-12 w-full rounded-2xl text-base font-semibold shadow-[var(--shadow-card)] transition-transform motion-safe:active:scale-[0.99]"
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
                  {t("auth.signingIn")}
                </>
              ) : (
                t("auth.signIn")
              )}
            </Button>
          </form>
          <p className="mt-5 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            {t("auth.secureNote")}
          </p>
        </div>
      </section>
    </main>
  );
}

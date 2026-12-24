import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Eye, EyeOff, KeyRound, ScrollText, ShieldCheck } from "lucide-react";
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
  const queryClient = useQueryClient();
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
      // Drop any previous account's cached context/permissions (shared
      // device, expired session) before this session reads anything.
      await queryClient.cancelQueries();
      queryClient.clear();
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
      <section className="relative hidden overflow-hidden bg-sidebar text-sidebar-foreground lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Brand />
        <div className="max-w-lg">
          <h2 className="text-4xl font-bold leading-snug">{t("auth.panelTitle")}</h2>
          <p className="mt-4 leading-8 opacity-80">{t("auth.panelBody")}</p>
          <ul className="mt-8 space-y-3">
            {features.map((f) => (
              <li key={f.label} className="flex items-center gap-3 text-sm">
                <span className="grid size-9 place-items-center rounded-xl bg-sidebar-accent">
                  <f.icon className="size-4" aria-hidden />
                </span>
                {f.label}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs opacity-60">{t("common.tagline")}</p>
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -end-32 size-96 rounded-full bg-sidebar-primary/25 blur-3xl"
        />
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <Brand />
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
            className="space-y-5 rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)] sm:p-8"
          >
            {formError ? (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="email">{t("auth.email")}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                dir="ltr"
                className="h-11 rounded-xl text-start"
                placeholder={t("auth.emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? "email-error" : undefined}
              />
              {fieldErrors.email ? (
                <p id="email-error" className="text-sm text-destructive">
                  {t(`auth.${fieldErrors.email}`)}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("auth.password")}</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  dir="ltr"
                  className="h-11 rounded-xl pe-11 text-start"
                  placeholder={t("auth.passwordPlaceholder")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? "password-error" : undefined}
                />
                <button
                  type="button"
                  className="absolute end-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
            <Button
              type="submit"
              size="lg"
              className="h-11 w-full rounded-xl"
              disabled={submitting}
            >
              {submitting ? t("auth.signingIn") : t("auth.signIn")}
            </Button>
          </form>
        </div>
      </section>
    </main>
  );
}

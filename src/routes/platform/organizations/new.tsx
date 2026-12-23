import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { RequirePlatform } from "@/components/app/RequirePlatform";
import { ErrorState, LoadingState } from "@/components/app/states";
import { FieldError } from "@/components/platform/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorKey } from "@/lib/errors";
import { fmtMoney, pickName, usePrefs } from "@/lib/prefs";
import {
  PLATFORM_PERMS,
  slugify,
  validateCreateOrg,
  type CreateOrgErrors,
  type CreateOrgInput,
} from "@/lib/platform";
import { createOrganization, plansOptions } from "@/lib/platform-api";

export const Route = createFileRoute("/platform/organizations/new")({
  head: () => ({ meta: [{ title: "مؤسسة جديدة | مدرستي" }] }),
  component: NewOrganizationPage,
});

const TIMEZONES = ["Africa/Khartoum", "Africa/Cairo", "Asia/Riyadh", "Asia/Dubai", "UTC"];

function NewOrganizationPage() {
  const { t } = useTranslation();
  return (
    <RequirePlatform
      perm={PLATFORM_PERMS.manage}
      title={t("platform.createTitle")}
      subtitle={t("platform.createSubtitle")}
    >
      <NewOrganizationForm />
    </RequirePlatform>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)]">
      <legend className="px-2 font-bold">{title}</legend>
      <div className="grid gap-5 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function NewOrganizationForm() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const plans = useQuery(plansOptions);
  const [slugTouched, setSlugTouched] = useState(false);
  const [input, setInput] = useState<CreateOrgInput>({
    name: "",
    nameEn: "",
    slug: "",
    country: "SD",
    currency: "SDG",
    locale: "ar",
    timezone: "Africa/Khartoum",
    ownerName: "",
    ownerEmail: "",
    planId: "",
    periodMonths: 12,
  });
  const [errors, setErrors] = useState<CreateOrgErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const set = <K extends keyof CreateOrgInput>(key: K, value: CreateOrgInput[K]) =>
    setInput((prev) => ({ ...prev, [key]: value }));

  const mutation = useMutation({
    mutationFn: createOrganization,
    onSuccess: async (orgId) => {
      await queryClient.invalidateQueries({ queryKey: ["platform"] });
      await navigate({ to: "/platform/organizations/$orgId", params: { orgId } });
    },
    onError: (error) => setFormError(t(errorKey(error))),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const fieldErrors = validateCreateOrg(input);
    setErrors(fieldErrors);
    setFormError(null);
    if (Object.keys(fieldErrors).length > 0) return;
    mutation.mutate(input);
  }

  const fieldError = (key: keyof CreateOrgInput) =>
    errors[key] ? t(`platform.validation.${errors[key]}`) : undefined;

  if (plans.isLoading) return <LoadingState />;
  if (plans.isError)
    return <ErrorState title={t("platform.listError")} onRetry={() => void plans.refetch()} />;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ms-2">
        <Link to="/platform/organizations">
          <ArrowRight className="size-4 rtl:rotate-0 ltr:rotate-180" aria-hidden />
          {t("platform.backToOrganizations")}
        </Link>
      </Button>

      {formError ? (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <Section title={t("platform.sectionOrganization")}>
        <div className="space-y-2">
          <Label htmlFor="org-name">{t("platform.name")}</Label>
          <Input
            id="org-name"
            value={input.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder={t("platform.namePlaceholder")}
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={fieldError("name")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-name-en">{t("platform.nameEn")}</Label>
          <Input
            id="org-name-en"
            value={input.nameEn}
            dir="ltr"
            onChange={(e) => {
              set("nameEn", e.target.value);
              if (!slugTouched) set("slug", slugify(e.target.value));
            }}
            aria-invalid={Boolean(errors.nameEn)}
          />
          <FieldError message={fieldError("nameEn")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-slug">{t("platform.slug")}</Label>
          <Input
            id="org-slug"
            value={input.slug}
            dir="ltr"
            onChange={(e) => {
              setSlugTouched(true);
              set("slug", e.target.value.toLowerCase());
            }}
            placeholder="al-noor-school"
            aria-invalid={Boolean(errors.slug)}
          />
          <p className="text-xs leading-5 text-muted-foreground">{t("platform.slugHint")}</p>
          <FieldError message={fieldError("slug")} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="org-country">{t("platform.country")}</Label>
            <Input
              id="org-country"
              value={input.country}
              dir="ltr"
              maxLength={2}
              onChange={(e) => set("country", e.target.value.toUpperCase())}
              aria-invalid={Boolean(errors.country)}
            />
            <FieldError message={fieldError("country")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="org-currency">{t("platform.currency")}</Label>
            <Input
              id="org-currency"
              value={input.currency}
              dir="ltr"
              maxLength={3}
              onChange={(e) => set("currency", e.target.value.toUpperCase())}
              aria-invalid={Boolean(errors.currency)}
            />
            <FieldError message={fieldError("currency")} />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-locale">{t("platform.locale")}</Label>
          <Select value={input.locale} onValueChange={(v) => set("locale", v)}>
            <SelectTrigger id="org-locale" aria-invalid={Boolean(errors.locale)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ar">العربية</SelectItem>
              <SelectItem value="en">English</SelectItem>
            </SelectContent>
          </Select>
          <FieldError message={fieldError("locale")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-timezone">{t("platform.timezone")}</Label>
          <Select value={input.timezone} onValueChange={(v) => set("timezone", v)}>
            <SelectTrigger id="org-timezone" aria-invalid={Boolean(errors.timezone)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIMEZONES.map((tz) => (
                <SelectItem key={tz} value={tz}>
                  {tz}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError message={fieldError("timezone")} />
        </div>
      </Section>

      <Section title={t("platform.sectionOwner")}>
        <div className="space-y-2">
          <Label htmlFor="owner-name">{t("platform.ownerName")}</Label>
          <Input
            id="owner-name"
            value={input.ownerName}
            onChange={(e) => set("ownerName", e.target.value)}
            aria-invalid={Boolean(errors.ownerName)}
          />
          <FieldError message={fieldError("ownerName")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="owner-email">{t("platform.ownerEmail")}</Label>
          <Input
            id="owner-email"
            type="email"
            value={input.ownerEmail}
            dir="ltr"
            onChange={(e) => set("ownerEmail", e.target.value)}
            placeholder={t("auth.emailPlaceholder")}
            aria-invalid={Boolean(errors.ownerEmail)}
          />
          <p className="text-xs leading-5 text-muted-foreground">{t("platform.ownerEmailHint")}</p>
          <FieldError message={fieldError("ownerEmail")} />
        </div>
      </Section>

      <Section title={t("platform.sectionSubscription")}>
        <div className="space-y-2">
          <Label htmlFor="org-plan">{t("platform.plan")}</Label>
          {(plans.data ?? []).length === 0 ? (
            <Alert>
              <AlertDescription>{t("platform.noPlans")}</AlertDescription>
            </Alert>
          ) : (
            <Select value={input.planId} onValueChange={(v) => set("planId", v)}>
              <SelectTrigger id="org-plan" aria-invalid={Boolean(errors.planId)}>
                <SelectValue placeholder={t("platform.planPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {(plans.data ?? []).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {pickName(p, lang)} · {fmtMoney(p.price, p.currency_code, lang)} /{" "}
                    {p.billing_interval}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <FieldError message={fieldError("planId")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-period">{t("platform.periodMonths")}</Label>
          <Input
            id="org-period"
            type="number"
            min={1}
            max={60}
            value={input.periodMonths}
            onChange={(e) => set("periodMonths", Number(e.target.value))}
            aria-invalid={Boolean(errors.periodMonths)}
          />
          <FieldError message={fieldError("periodMonths")} />
        </div>
      </Section>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={mutation.isPending || (plans.data ?? []).length === 0}>
          {mutation.isPending ? t("platform.creating") : t("platform.create")}
        </Button>
        <Button asChild variant="outline">
          <Link to="/platform/organizations">{t("platform.cancel")}</Link>
        </Button>
      </div>
    </form>
  );
}

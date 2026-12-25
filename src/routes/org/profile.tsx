import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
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
import { Textarea } from "@/components/ui/textarea";
import { errorKey } from "@/lib/errors";
import {
  DATE_FORMATS,
  hasPermAll,
  NUMBER_FORMATS,
  ORG_PERMS,
  validateOrgProfile,
  validateOrgSettings,
  type OrgProfileErrors,
  type OrgProfileInput,
  type OrgSettingsErrors,
  type OrgSettingsInput,
} from "@/lib/org";
import { orgProfileOptions, updateOrganization, updateOrganizationSettings } from "@/lib/org-api";
import { useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/profile")({
  head: () => ({ meta: [{ title: "ملف المؤسسة | مدرستي" }] }),
  component: OrgProfilePage,
});

const TIMEZONES = ["Africa/Khartoum", "Africa/Cairo", "Asia/Riyadh", "Asia/Dubai", "UTC"];

function OrgProfilePage() {
  const { t } = useTranslation();
  return (
    <RequireOrg title={t("org.profileTitle")} subtitle={t("org.profileSubtitle")}>
      {(orgId) => <OrgProfile orgId={orgId} />}
    </RequireOrg>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="notebook-surface p-6">
      <legend className="px-2 font-bold">{title}</legend>
      <div className="grid gap-5 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function OrgProfile({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const profile = useQuery(orgProfileOptions(orgId));
  const canEdit = hasPermAll(perms.rows, ORG_PERMS.update);

  const [editedInput, setEditedInput] = useState<OrgProfileInput | null>(null);
  const [editedSettings, setEditedSettings] = useState<OrgSettingsInput | null>(null);
  const [errors, setErrors] = useState<OrgProfileErrors>({});
  const [settingsErrors, setSettingsErrors] = useState<OrgSettingsErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const organization = profile.data?.organization;
  const savedSettings = profile.data?.settings;

  // Form state is the user's edits layered over the saved values; until
  // the first edit the saved profile/settings are shown as-is.
  const input: OrgProfileInput | null =
    editedInput ??
    (organization
      ? {
          name: organization.name,
          nameEn: organization.name_en ?? "",
          country: organization.country_code,
          currency: organization.currency_code,
          locale: organization.locale,
          timezone: organization.timezone,
          contactEmail: organization.contact_email ?? "",
          contactPhone: organization.contact_phone ?? "",
          address: organization.address ?? "",
        }
      : null);
  const settings: OrgSettingsInput | null =
    editedSettings ??
    (savedSettings
      ? {
          dateFormat: savedSettings.date_format,
          numberFormat: savedSettings.number_format,
          weekStart: savedSettings.week_start,
        }
      : null);

  const mutation = useMutation({
    mutationFn: async (args: { profile: OrgProfileInput; settings: OrgSettingsInput | null }) => {
      await updateOrganization(orgId, args.profile);
      if (args.settings) await updateOrganizationSettings(orgId, args.settings);
    },
    onSuccess: async () => {
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["org", orgId] });
      await queryClient.invalidateQueries({ queryKey: ["ctx"] });
    },
    onError: (error) => setFormError(t(errorKey(error))),
  });

  if (perms.loading || profile.isLoading) return <LoadingState />;
  if (profile.isError)
    return <ErrorState title={t("org.profileError")} onRetry={() => void profile.refetch()} />;
  if (!organization || !input) return <ErrorState title={t("org.profileNotFound")} />;

  const set = <K extends keyof OrgProfileInput>(key: K, value: OrgProfileInput[K]) => {
    setSaved(false);
    setEditedInput({ ...input, [key]: value });
  };
  const setSetting = <K extends keyof OrgSettingsInput>(key: K, value: OrgSettingsInput[K]) => {
    setSaved(false);
    if (settings) setEditedSettings({ ...settings, [key]: value });
  };
  const fieldError = (key: keyof OrgProfileInput) =>
    errors[key] ? t(`org.validation.${errors[key]}`) : undefined;
  const settingsFieldError = (key: keyof OrgSettingsInput) =>
    settingsErrors[key] ? t(`org.validation.${settingsErrors[key]}`) : undefined;
  const weekdaysRaw: unknown = t("org.weekdays", { returnObjects: true });
  const weekdays = Array.isArray(weekdaysRaw)
    ? weekdaysRaw.filter((day): day is string => typeof day === "string")
    : [];
  const timezones = TIMEZONES.includes(input.timezone) ? TIMEZONES : [input.timezone, ...TIMEZONES];

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!input) return;
    const profileErrors = validateOrgProfile(input);
    const nextSettingsErrors = settings ? validateOrgSettings(settings) : {};
    setErrors(profileErrors);
    setSettingsErrors(nextSettingsErrors);
    setFormError(null);
    setSaved(false);
    if (Object.keys(profileErrors).length > 0 || Object.keys(nextSettingsErrors).length > 0) return;
    mutation.mutate({ profile: input, settings });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {!canEdit ? (
        <Alert>
          <AlertDescription>{t("org.readOnlyHint")}</AlertDescription>
        </Alert>
      ) : null}
      {formError ? (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}
      {saved ? (
        <Alert>
          <AlertDescription>{t("org.saved")}</AlertDescription>
        </Alert>
      ) : null}

      <Section title={t("org.profileSection")}>
        <div className="space-y-2">
          <Label htmlFor="org-name">{t("org.name")}</Label>
          <Input
            id="org-name"
            value={input.name}
            disabled={!canEdit}
            onChange={(e) => set("name", e.target.value)}
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={fieldError("name")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-name-en">{t("org.nameEn")}</Label>
          <Input
            id="org-name-en"
            value={input.nameEn}
            disabled={!canEdit}
            onChange={(e) => set("nameEn", e.target.value)}
            aria-invalid={Boolean(errors.nameEn)}
          />
          <FieldError message={fieldError("nameEn")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-slug">{t("org.slug")}</Label>
          <Input id="org-slug" value={organization.slug} disabled dir="ltr" />
          <p className="text-xs text-muted-foreground">{t("org.slugReadOnly")}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-locale">{t("org.locale")}</Label>
          <Select value={input.locale} disabled={!canEdit} onValueChange={(v) => set("locale", v)}>
            <SelectTrigger id="org-locale" className="w-full">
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
          <Label htmlFor="org-country">{t("org.country")}</Label>
          <Input
            id="org-country"
            value={input.country}
            disabled={!canEdit}
            maxLength={2}
            dir="ltr"
            onChange={(e) => set("country", e.target.value.toUpperCase())}
            aria-invalid={Boolean(errors.country)}
          />
          <FieldError message={fieldError("country")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-currency">{t("org.currency")}</Label>
          <Input
            id="org-currency"
            value={input.currency}
            disabled={!canEdit}
            maxLength={3}
            dir="ltr"
            onChange={(e) => set("currency", e.target.value.toUpperCase())}
            aria-invalid={Boolean(errors.currency)}
          />
          <FieldError message={fieldError("currency")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-timezone">{t("org.timezone")}</Label>
          <Select
            value={input.timezone}
            disabled={!canEdit}
            onValueChange={(v) => set("timezone", v)}
          >
            <SelectTrigger id="org-timezone" className="w-full" dir="ltr">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {timezones.map((tz) => (
                <SelectItem key={tz} value={tz}>
                  {tz}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError message={fieldError("timezone")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-contact-email">{t("org.contactEmail")}</Label>
          <Input
            id="org-contact-email"
            type="email"
            value={input.contactEmail}
            disabled={!canEdit}
            dir="ltr"
            onChange={(e) => set("contactEmail", e.target.value)}
            aria-invalid={Boolean(errors.contactEmail)}
          />
          <FieldError message={fieldError("contactEmail")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="org-contact-phone">{t("org.contactPhone")}</Label>
          <Input
            id="org-contact-phone"
            type="tel"
            value={input.contactPhone}
            disabled={!canEdit}
            dir="ltr"
            onChange={(e) => set("contactPhone", e.target.value)}
            aria-invalid={Boolean(errors.contactPhone)}
          />
          <FieldError message={fieldError("contactPhone")} />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="org-address">{t("org.address")}</Label>
          <Textarea
            id="org-address"
            value={input.address}
            disabled={!canEdit}
            rows={2}
            onChange={(e) => set("address", e.target.value)}
            aria-invalid={Boolean(errors.address)}
          />
          <FieldError message={fieldError("address")} />
        </div>
      </Section>

      <Section title={t("org.settingsSection")}>
        {settings === null ? (
          <p className="text-sm text-muted-foreground sm:col-span-2">{t("org.settingsMissing")}</p>
        ) : (
          <>
            <div className="space-y-2">
              <Label htmlFor="org-date-format">{t("org.dateFormat")}</Label>
              <Select
                value={settings.dateFormat}
                disabled={!canEdit}
                onValueChange={(v) => setSetting("dateFormat", v)}
              >
                <SelectTrigger id="org-date-format" className="w-full" dir="ltr">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DATE_FORMATS.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={settingsFieldError("dateFormat")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="org-number-format">{t("org.numberFormat")}</Label>
              <Select
                value={settings.numberFormat}
                disabled={!canEdit}
                onValueChange={(v) => setSetting("numberFormat", v)}
              >
                <SelectTrigger id="org-number-format" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NUMBER_FORMATS.map((f) => (
                    <SelectItem key={f} value={f}>
                      {t(f === "latn" ? "org.numberLatn" : "org.numberArab")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={settingsFieldError("numberFormat")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="org-week-start">{t("org.weekStart")}</Label>
              <Select
                value={String(settings.weekStart)}
                disabled={!canEdit}
                onValueChange={(v) => setSetting("weekStart", Number(v))}
              >
                <SelectTrigger id="org-week-start" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {weekdays.map((day, index) => (
                    <SelectItem key={day} value={String(index)}>
                      {day}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={settingsFieldError("weekStart")} />
            </div>
          </>
        )}
      </Section>

      {canEdit ? (
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? t("org.saving") : t("org.save")}
        </Button>
      ) : null}
    </form>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Building2, ImageUp, Palette, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { FieldError } from "@/components/platform/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorKey } from "@/lib/errors";
import { hasPermAll, ORG_PERMS } from "@/lib/org";
import { orgProfileOptions } from "@/lib/org-api";
import { readBranding, validateBranding, validateLogoFile, type Branding } from "@/lib/phase5";
import { removeLogo, signedLogoUrl, updateBranding, uploadLogo } from "@/lib/phase5-api";
import { useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/branding")({
  head: () => ({ meta: [{ title: "الهوية والشعار | مدرستي" }] }),
  component: BrandingPage,
});

function BrandingPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("branding.title")}
      subtitle={t("branding.subtitle")}
      perm={[ORG_PERMS.view, ORG_PERMS.update]}
    >
      {(orgId) => <Branding orgId={orgId} />}
    </RequireOrg>
  );
}

function Branding({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const profile = useQuery(orgProfileOptions(orgId));
  const fileRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [colors, setColors] = useState<Branding | null>(null);
  const [colorErrors, setColorErrors] = useState<Partial<Record<keyof Branding, string>>>({});

  const canUpdate = hasPermAll(perms.rows, ORG_PERMS.update);
  const organization = profile.data?.organization ?? null;
  const settings = profile.data?.settings ?? null;
  const logoPath = organization?.logo_path ?? null;

  const logo = useQuery({
    queryKey: ["org", orgId, "logo", logoPath],
    queryFn: () => (logoPath ? signedLogoUrl(logoPath) : Promise.resolve(null)),
    enabled: Boolean(logoPath),
    staleTime: 30 * 60_000,
  });

  useEffect(() => {
    if (settings && colors === null) setColors(readBranding(settings.branding));
  }, [settings, colors]);

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "profile"] }),
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "logo"] }),
    ]);

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadLogo(orgId, file, logoPath),
    onSuccess: async () => {
      setNotice(t("branding.logoSaved"));
      setActionError(null);
      await invalidate();
    },
    onError: (error) => setActionError(t(errorKey(error))),
  });

  const removeMutation = useMutation({
    mutationFn: () => removeLogo(orgId, logoPath),
    onSuccess: async () => {
      setConfirmRemove(false);
      setNotice(t("branding.logoRemoved"));
      setActionError(null);
      await invalidate();
    },
    onError: (error) => {
      setConfirmRemove(false);
      setActionError(t(errorKey(error)));
    },
  });

  const colorsMutation = useMutation({
    mutationFn: (branding: Branding) => updateBranding(orgId, branding),
    onSuccess: async () => {
      setNotice(t("branding.saved"));
      setActionError(null);
      await invalidate();
    },
    onError: (error) => setActionError(t(errorKey(error))),
  });

  if (profile.isLoading || perms.loading) return <LoadingState />;
  if (profile.isError || !organization)
    return <ErrorState title={t("branding.listError")} onRetry={() => void profile.refetch()} />;

  const shownColors = colors ?? readBranding(settings?.branding);

  function onFile(file: File | undefined) {
    if (!file) return;
    const invalid = validateLogoFile(file);
    if (invalid) {
      setActionError(t(`branding.validation.${invalid}`));
      return;
    }
    setActionError(null);
    uploadMutation.mutate(file);
  }

  function onSaveColors(event: FormEvent) {
    event.preventDefault();
    const errors = validateBranding(shownColors);
    setColorErrors(errors);
    if (Object.keys(errors).length > 0) return;
    colorsMutation.mutate(shownColors);
  }

  return (
    <div className="space-y-6">
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {actionError ? (
        <Alert variant="destructive">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}
      {!canUpdate ? (
        <Alert>
          <AlertDescription>{t("branding.readOnlyHint")}</AlertDescription>
        </Alert>
      ) : null}

      <section className="overflow-hidden rounded-3xl border bg-gradient-to-l from-accent/80 via-card to-card p-5 shadow-[var(--shadow-card)] sm:p-6">
        <h2 className="text-lg font-bold">{t("branding.logo")}</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
          {t("branding.logoHint")}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-5">
          <div className="grid size-32 shrink-0 place-items-center overflow-hidden rounded-[2rem] border bg-card shadow-[var(--shadow-pop)] ring-4 ring-accent/60">
            {logoPath && logo.data ? (
              <img
                src={logo.data}
                alt={t("branding.logo")}
                className="size-full object-contain p-2"
              />
            ) : (
              <span className="flex flex-col items-center gap-2 text-muted-foreground">
                <Building2 className="size-8" aria-hidden />
                <span className="text-xs">{t("branding.noLogo")}</span>
              </span>
            )}
          </div>
          <div className="space-y-3">
            <p className="text-2xl font-bold tracking-tight">{organization.name}</p>
            {logoPath && !logo.isLoading && !logo.data ? (
              <p className="max-w-md text-sm leading-6 text-destructive">
                {t("branding.logoUnavailable")}
              </p>
            ) : null}
            {canUpdate ? (
              <div className="flex flex-wrap gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  aria-label={t("branding.uploadLogo")}
                  onChange={(e) => {
                    onFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <Button
                  onClick={() => fileRef.current?.click()}
                  disabled={uploadMutation.isPending}
                >
                  <ImageUp className="size-4" aria-hidden />
                  {uploadMutation.isPending
                    ? t("branding.uploading")
                    : logoPath
                      ? t("branding.replaceLogo")
                      : t("branding.uploadLogo")}
                </Button>
                {logoPath ? (
                  <Button
                    variant="outline"
                    onClick={() => setConfirmRemove(true)}
                    disabled={removeMutation.isPending}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    {t("branding.removeLogo")}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Palette className="size-5 text-primary" aria-hidden />
          {t("branding.colors")}
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("branding.colorsHint")}</p>
        <form onSubmit={onSaveColors} noValidate className="mt-5 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <ColorField
              id="branding-primary"
              label={t("branding.primaryColor")}
              value={shownColors.primaryColor}
              disabled={!canUpdate}
              error={colorErrors.primaryColor ? t("branding.validation.color") : undefined}
              onChange={(value) => setColors({ ...shownColors, primaryColor: value })}
            />
            <ColorField
              id="branding-accent"
              label={t("branding.accentColor")}
              value={shownColors.accentColor}
              disabled={!canUpdate}
              error={colorErrors.accentColor ? t("branding.validation.color") : undefined}
              onChange={(value) => setColors({ ...shownColors, accentColor: value })}
            />
          </div>

          <div className="overflow-hidden rounded-3xl border bg-muted/30 shadow-[var(--shadow-card)]">
            <p className="border-b bg-card px-4 py-2.5 text-xs font-semibold text-muted-foreground">
              {t("branding.preview")}
            </p>
            <div
              aria-hidden
              className="h-1.5"
              style={{
                backgroundImage: `linear-gradient(to left, ${/^#[0-9a-fA-F]{6}$/.test(shownColors.primaryColor) ? shownColors.primaryColor : "#1d4ed8"}, ${/^#[0-9a-fA-F]{6}$/.test(shownColors.accentColor) ? shownColors.accentColor : "#7c3aed"})`,
              }}
            />
            <div className="flex flex-wrap items-center gap-3 p-4">
              <span
                className="grid size-11 place-items-center rounded-2xl text-white shadow-[var(--shadow-pop)]"
                style={{ backgroundColor: shownColors.primaryColor }}
                aria-hidden
              >
                <Building2 className="size-5" />
              </span>
              <span className="font-bold">{organization.name || t("branding.previewName")}</span>
              <span
                className="rounded-full px-3 py-1.5 text-xs font-semibold text-white"
                style={{ backgroundColor: shownColors.accentColor }}
              >
                {t("branding.previewAccent")}
              </span>
              <span
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-[var(--shadow-pop)]"
                style={{ backgroundColor: shownColors.primaryColor }}
              >
                {t("branding.previewButton")}
              </span>
            </div>
          </div>

          {canUpdate ? (
            <Button type="submit" disabled={colorsMutation.isPending || !settings}>
              {colorsMutation.isPending ? t("branding.saving") : t("branding.save")}
            </Button>
          ) : null}
        </form>
      </section>

      <ConfirmAction
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t("branding.removeLogoTitle")}
        body={t("branding.removeLogoBody")}
        confirmLabel={t("branding.confirm")}
        pending={removeMutation.isPending}
        onConfirm={() => removeMutation.mutate()}
      />
    </div>
  );
}

function ColorField({
  id,
  label,
  value,
  disabled,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  error?: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2 rounded-3xl border bg-card p-4 shadow-[var(--shadow-card)]">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={label}
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#1d4ed8"}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-14 shrink-0 cursor-pointer rounded-xl border bg-card p-1 shadow-[var(--shadow-card)] disabled:cursor-not-allowed"
        />
        <Input
          id={id}
          value={value}
          dir="ltr"
          maxLength={7}
          className="h-11 rounded-xl font-mono uppercase"
          disabled={disabled}
          aria-invalid={Boolean(error)}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      <FieldError message={error} />
    </div>
  );
}

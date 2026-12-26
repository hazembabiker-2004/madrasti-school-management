import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Building2, ImageUp, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { readableTextOn } from "@/components/platform/contrast";
import { FieldError } from "@/components/platform/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorKey } from "@/lib/errors";
import { hasPermAll, ORG_PERMS } from "@/lib/org";
import { orgProfileOptions, reencodeLogoFile } from "@/lib/org-api";
import {
  DEFAULT_BRANDING,
  readBranding,
  validateBranding,
  validateLogoFile,
  type Branding,
} from "@/lib/phase5";
import {
  cleanupOrphanLogos,
  removeLogo,
  signedLogoUrl,
  updateBranding,
  uploadLogo,
} from "@/lib/phase5-api";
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
    queryFn: () => (logoPath ? signedLogoUrl(orgId, logoPath) : Promise.resolve(null)),
    enabled: Boolean(logoPath),
    staleTime: 10 * 60_000,
  });

  // Opportunistic orphan sweep: an idle organization otherwise keeps its
  // orphaned logos until the next upload/removal or the operator's
  // scheduled sweep (scripts/sweep-logo-orphans.ts). Runs once per visit
  // for admins who may update the organization; failures stay silent here
  // because the upload/remove paths already surface cleanupPending.
  const sweptFor = useRef<string | null>(null);
  useEffect(() => {
    if (!canUpdate || sweptFor.current === orgId) return;
    sweptFor.current = orgId;
    void cleanupOrphanLogos(orgId, logoPath).catch(() => undefined);
  }, [canUpdate, orgId, logoPath]);
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "profile"] }),
      queryClient.invalidateQueries({ queryKey: ["org", orgId, "logo"] }),
    ]);

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadLogo(orgId, file, logoPath),
    onSuccess: async (result) => {
      setNotice(result.cleanupPending ? t("branding.logoCleanupPending") : t("branding.logoSaved"));
      setActionError(null);
      await invalidate();
    },
    onError: (error) => setActionError(t(errorKey(error))),
  });

  const removeMutation = useMutation({
    mutationFn: () => removeLogo(orgId, logoPath),
    onSuccess: async (result) => {
      setConfirmRemove(false);
      setNotice(
        result.cleanupPending ? t("branding.logoCleanupPending") : t("branding.logoRemoved"),
      );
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

  async function onFile(file: File | undefined) {
    if (!file) return;
    const invalid = validateLogoFile(file);
    if (invalid) {
      setActionError(t(`branding.validation.${invalid}`));
      return;
    }
    setActionError(null);
    try {
      // Re-encode from pixels before upload (pentest3 #11): EXIF
      // location/device metadata and any appended payload in the
      // original file never reach storage. The original bytes are
      // never uploaded as a fallback if decoding fails.
      const clean = await reencodeLogoFile(file);
      const invalidClean = validateLogoFile(clean);
      if (invalidClean) {
        setActionError(t(`branding.validation.${invalidClean}`));
        return;
      }
      uploadMutation.mutate(clean);
    } catch (error) {
      setActionError(t(errorKey(error)));
    }
  }

  function onSaveColors(event: FormEvent) {
    event.preventDefault();
    const errors = validateBranding(shownColors);
    setColorErrors(errors);
    if (Object.keys(errors).length > 0) return;
    colorsMutation.mutate(shownColors);
  }

  // Paint only valid hex in the preview (an invalid in-progress value would
  // otherwise drop the background while keeping derived text), and derive
  // the text colour so any chosen colour stays AA-readable.
  const previewPrimary = /^#[0-9a-fA-F]{6}$/.test(shownColors.primaryColor.trim())
    ? shownColors.primaryColor.trim()
    : DEFAULT_BRANDING.primaryColor;
  const previewAccent = /^#[0-9a-fA-F]{6}$/.test(shownColors.accentColor.trim())
    ? shownColors.accentColor.trim()
    : DEFAULT_BRANDING.accentColor;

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

      <section className="notebook-surface ledger-margin p-5 sm:p-6">
        <h2 className="text-lg font-bold">{t("branding.logo")}</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
          {t("branding.logoHint")}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-5">
          <div className="grid size-28 shrink-0 place-items-center overflow-hidden rounded-xl border bg-background">
            {logoPath && logo.data ? (
              <img
                src={logo.data}
                alt={t("branding.logo")}
                width={112}
                height={112}
                loading="lazy"
                decoding="async"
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
            <p className="double-rule pb-2 text-xl font-bold">{organization.name}</p>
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
                    void onFile(e.target.files?.[0]);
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

      <section className="notebook-surface ledger-margin p-5 sm:p-6">
        <h2 className="text-lg font-bold">{t("branding.colors")}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("branding.colorsHint")}</p>
        <form onSubmit={onSaveColors} noValidate className="mt-5 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <ColorField
              id="branding-primary"
              label={t("branding.primaryColor")}
              value={shownColors.primaryColor}
              disabled={!canUpdate}
              error={colorErrors.primaryColor ? t("branding.validation.color") : undefined}
              onChange={(value) => {
                setColors({ ...shownColors, primaryColor: value });
                setColorErrors((prev) => {
                  const next = { ...prev };
                  delete next.primaryColor;
                  return next;
                });
              }}
            />
            <ColorField
              id="branding-accent"
              label={t("branding.accentColor")}
              value={shownColors.accentColor}
              disabled={!canUpdate}
              error={colorErrors.accentColor ? t("branding.validation.color") : undefined}
              onChange={(value) => {
                setColors({ ...shownColors, accentColor: value });
                setColorErrors((prev) => {
                  const next = { ...prev };
                  delete next.accentColor;
                  return next;
                });
              }}
            />
          </div>

          {/* Preview as the school letterhead it will become: name over a
              double rule, the school colour as a solid bar, no gradient. */}
          <div className="notebook-surface overflow-hidden">
            <p className="border-b bg-muted/50 px-4 py-2.5 text-xs font-semibold text-muted-foreground">
              {t("branding.preview")}
            </p>
            <div className="p-4">
              <div className="double-rule flex flex-wrap items-center gap-3 pb-3">
                <span
                  className="grid size-11 place-items-center rounded-lg"
                  style={{
                    backgroundColor: previewPrimary,
                    color: readableTextOn(previewPrimary),
                  }}
                  aria-hidden
                >
                  <Building2 className="size-5" />
                </span>
                <span className="text-lg font-bold">
                  {organization.name || t("branding.previewName")}
                </span>
                <span
                  className="stamp-outline px-2.5 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: previewAccent,
                    color: readableTextOn(previewAccent),
                  }}
                >
                  {t("branding.previewAccent")}
                </span>
              </div>
              <span
                className="mt-4 inline-block rounded-lg px-4 py-2.5 text-sm font-semibold"
                style={{
                  backgroundColor: previewPrimary,
                  color: readableTextOn(previewPrimary),
                }}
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
    <div className="notebook-surface grid gap-1.5 p-4">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={label}
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#175c3a"}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-14 shrink-0 cursor-pointer rounded-lg border bg-card p-1 disabled:cursor-not-allowed"
        />
        <Input
          id={id}
          value={value}
          dir="ltr"
          maxLength={7}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-11 rounded-lg font-mono uppercase"
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

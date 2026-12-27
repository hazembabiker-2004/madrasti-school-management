import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  applyUxPreferences,
  loadUxPreferences,
  updateUxPreferences,
  type UxFontSize,
  type UxPreferences,
} from "@/lib/ux/preferences";
import { cn } from "@/lib/utils";

const FONT_OPTIONS: readonly { value: UxFontSize; labelKey: string }[] = [
  { value: "normal", labelKey: "ux.comfort.fontNormal" },
  { value: "large", labelKey: "ux.comfort.fontLarge" },
  { value: "xlarge", labelKey: "ux.comfort.fontXlarge" },
];

/**
 * Reading-comfort settings (UX wave 2026-12-27): font size in plain
 * named steps («خط عادي/كبير/أكبر»), simple mode, and sun contrast.
 * The entry is a named text button on every shell screen — never an
 * icon alone — because the people who need it most (older guardians,
 * weak phones in sunlight) are the least likely to guess an icon.
 * Every change applies immediately and persists on this device; if
 * storage refuses the write, the dialog says so instead of pretending
 * the choice was saved.
 */
export function UxComfortButton() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<UxPreferences>(() => loadUxPreferences());
  const [persisted, setPersisted] = useState(true);

  const change = (partial: Partial<UxPreferences>) => {
    const next = updateUxPreferences(prefs, partial);
    applyUxPreferences(next.preferences);
    setPrefs(next.preferences);
    setPersisted(next.persisted);
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11"
        aria-haspopup="dialog"
        onClick={() => {
          // Re-read on open: another tab (or the boot apply) may have
          // changed the saved choice since this shell mounted.
          setPrefs(loadUxPreferences());
          setPersisted(true);
          setOpen(true);
        }}
      >
        {t("ux.comfort.open")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("ux.comfort.title")}</DialogTitle>
            <DialogDescription>{t("ux.comfort.subtitle")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-5">
            <fieldset>
              <legend className="mb-2 text-sm font-bold">{t("ux.comfort.fontSize")}</legend>
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label={t("ux.comfort.fontSize")}
              >
                {FONT_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    variant={prefs.fontSize === option.value ? "default" : "outline"}
                    aria-pressed={prefs.fontSize === option.value}
                    className={cn(
                      "min-h-11",
                      option.value === "large" && "text-base",
                      option.value === "xlarge" && "text-lg",
                    )}
                    onClick={() => change({ fontSize: option.value })}
                  >
                    {t(option.labelKey)}
                  </Button>
                ))}
              </div>
            </fieldset>
            <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="min-w-0">
                <p id="ux-simple-label" className="text-sm font-bold">
                  {t("ux.comfort.simpleMode")}
                </p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {t("ux.comfort.simpleModeHint")}
                </p>
              </div>
              <Switch
                aria-labelledby="ux-simple-label"
                checked={prefs.simpleMode}
                onCheckedChange={(checked) => change({ simpleMode: checked })}
              />
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="min-w-0">
                <p id="ux-sun-label" className="text-sm font-bold">
                  {t("ux.comfort.sunContrast")}
                </p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {t("ux.comfort.sunContrastHint")}
                </p>
              </div>
              <Switch
                aria-labelledby="ux-sun-label"
                checked={prefs.sunContrast}
                onCheckedChange={(checked) => change({ sunContrast: checked })}
              />
            </div>
            {!persisted ? (
              <p role="alert" className="text-sm leading-6 text-destructive">
                {t("ux.comfort.notSaved")}
              </p>
            ) : null}
            <Button type="button" className="min-h-11 w-full" onClick={() => setOpen(false)}>
              {t("ux.comfort.close")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

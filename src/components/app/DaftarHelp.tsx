import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DAFTAR_ERROR_EVENT,
  DAFTAR_HELP_CHANGE_EVENT,
  daftarBannerFor,
  daftarScreenKey,
  markDaftarBannerDone,
  type DaftarHelpRole,
} from "@/lib/ux/daftar-help";

/**
 * «دفتر يشرح» contextual help (UX wave 2026-12-27): one named help
 * button on every shell screen, content per screen and per role from
 * locales, fully local so it works offline. The banner appears
 * unasked only on a screen's first visit or after its error state
 * repeated; closing it marks it done for that screen forever, and
 * the button always remains so closing loses nothing.
 */

function useDaftarScreenText(screen: string, role: DaftarHelpRole) {
  const { t } = useTranslation();
  return {
    title: t(`ux.help.screens.${screen}.title`),
    body: t(`ux.help.screens.${screen}.body`),
    next: t(`ux.help.screens.${screen}.next`),
    roleLine: t(`ux.help.roles.${role}`),
  };
}

/** Named help entry for the shell title row; opens the role-aware dialog. */
export function DaftarHelpButton({ pathname, role }: { pathname: string; role: DaftarHelpRole }) {
  const { t } = useTranslation();
  const screen = daftarScreenKey(pathname);
  const [open, setOpen] = useState(false);
  const { title, body, next, roleLine } = useDaftarScreenText(screen, role);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t("ux.help.open")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <DaftarMascot className="size-12" pose="point" />
              <div className="min-w-0">
                <DialogTitle>{t("ux.help.title")}</DialogTitle>
                <DialogDescription>{title}</DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <div className="space-y-3 text-sm leading-7">
            <p>{body}</p>
            <p>{roleLine}</p>
            <p>
              <span className="font-bold">{t("ux.help.nextStep")}: </span>
              {next}
            </p>
            <Button type="button" className="min-h-11 w-full" onClick={() => setOpen(false)}>
              {t("ux.help.close")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * The unasked banner: first visit to this screen, or after its error
 * state repeated. Closing marks it done for the screen forever.
 * Rendered under the shell title; the server snapshot is "none", so
 * SSR and the first paint never flash it.
 */
export function DaftarHelpBanner({ pathname }: { pathname: string }) {
  const { t } = useTranslation();
  const screen = daftarScreenKey(pathname);
  const { body, next } = useDaftarScreenText(screen, "staff");
  const kind = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(DAFTAR_ERROR_EVENT, onChange);
      window.addEventListener(DAFTAR_HELP_CHANGE_EVENT, onChange);
      return () => {
        window.removeEventListener(DAFTAR_ERROR_EVENT, onChange);
        window.removeEventListener(DAFTAR_HELP_CHANGE_EVENT, onChange);
      };
    },
    () => daftarBannerFor(screen) ?? "none",
    () => "none" as const,
  );

  if (kind === "none") return null;
  return (
    <section
      aria-label={t("ux.help.title")}
      className="notebook-surface ledger-margin mb-6 flex items-start gap-3 px-4 py-3 print:hidden"
    >
      <DaftarMascot className="size-11" pose="point" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold leading-6">
          {kind === "error" ? t("ux.help.repeatedError") : t("ux.help.firstVisit")}
        </p>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{body}</p>
        <p className="mt-1 text-sm leading-6">
          <span className="font-bold">{t("ux.help.nextStep")}: </span>
          {next}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            className="min-h-11"
            onClick={() => markDaftarBannerDone(screen, kind)}
          >
            {t("ux.help.dismiss")}
          </Button>
        </div>
      </div>
    </section>
  );
}

import { useTranslation } from "react-i18next";

import type { FormDraft } from "@/components/app/use-form-draft";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { formatDraftAgeAr } from "@/lib/ux/drafts";

function draftAgeText(ageMs: number, lang: "ar" | "en"): string {
  if (lang === "ar") return formatDraftAgeAr(ageMs);
  const minutes = Math.floor(Math.max(0, ageMs) / 60_000);
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (minutes < 60) return format.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return format.format(-hours, "hour");
  return format.format(-Math.floor(hours / 24), "day");
}

/** Announced restore bar: continue the draft, or delete it. Never silent. */
export function DraftRestoreBanner({ draft }: { draft: FormDraft }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  if (draft.restoreAgeMs === null) return null;
  return (
    <section
      role="status"
      aria-label={t("ux.draft.restoredTitle")}
      className="notebook-surface ledger-margin flex flex-wrap items-center gap-3 px-4 py-3 print:hidden"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold leading-6">{t("ux.draft.restoredTitle")}</p>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {t("ux.draft.restoredBody", { age: draftAgeText(draft.restoreAgeMs, lang) })}{" "}
          {t("ux.draft.deviceOnly")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" className="min-h-11" onClick={draft.acceptRestore}>
          {t("ux.draft.restore")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11"
          onClick={draft.discardRestore}
        >
          {t("ux.draft.discard")}
        </Button>
      </div>
    </section>
  );
}

/** Honest autosave status: saved on this device at HH:MM, or failed. */
export function DraftSavedNote({ draft }: { draft: FormDraft }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  if (draft.saveFailed) {
    return (
      <p role="alert" className="text-sm leading-6 text-destructive print:hidden">
        {t("ux.draft.saveFailed")}
      </p>
    );
  }
  if (draft.savedAt === null) return null;
  const time = new Intl.DateTimeFormat(lang === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(draft.savedAt));
  return (
    <p role="status" className="text-sm leading-6 text-muted-foreground print:hidden">
      {t("ux.draft.saved", { time })} · {t("ux.draft.deviceOnly")}
    </p>
  );
}

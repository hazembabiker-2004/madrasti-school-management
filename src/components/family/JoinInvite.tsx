import { Link, useNavigate } from "@tanstack/react-router";
import { HeartHandshake } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatInviteCode, inviteCodeFromUrl, normalizeInviteCode } from "@/lib/family";
import {
  currentAccountEmail,
  FamilyEmailNotConfirmedError,
  isFamilyUnavailable,
  redeemPortalInvite,
  signOutForInvite,
} from "@/lib/family-api";
import { usePrefs } from "@/lib/prefs";

/**
 * Invite acceptance («دعوة المدرسة»): the one-time portal code
 * typed from paper, or carried by the unified
 * https://<host>/invitations?code=… link (also the QR target;
 * /join is a legacy web alias for the same page). The code is
 * scrubbed from the address bar on arrival -- it is a secret,
 * like a set-password credential.
 *
 * Server truth (migration 20261226200000): there is no preview --
 * whose invitation a code is stays unknown until it is redeemed,
 * and invalid/expired/revoked/consumed all answer the same -- and
 * redeeming links an existing authenticated, e-mail-confirmed
 * account; a code alone never creates an account (public sign-up
 * is closed). So the page asks for sign-in first, then one
 * explicit link tap. No app is needed: success continues on the
 * website, with the download offered as an option, never a gate.
 * Until the migration is applied live, the page says so and the
 * code is not consumed.
 */
export function JoinInvite() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { lang, setLang } = usePrefs();
  // Code carried by the invite link, read once after hydration
  // (server snapshot is empty, so no hydration mismatch).
  const linkCodeRef = useRef<string | null>(null);
  const linkCode = useSyncExternalStore(
    () => () => undefined,
    () => {
      // Cached: the effect below scrubs the code from the URL, and
      // re-reading it afterwards must not blank the field.
      if (linkCodeRef.current === null) {
        const fromLink = inviteCodeFromUrl(window.location.href);
        linkCodeRef.current = fromLink ? formatInviteCode(fromLink) : "";
      }
      return linkCodeRef.current;
    },
    () => "",
  );
  const [codeOverride, setCodeOverride] = useState<string | null>(null);
  const code = codeOverride ?? linkCode;
  const setCode = setCodeOverride;
  const [codeError, setCodeError] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [accountKnown, setAccountKnown] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (inviteCodeFromUrl(window.location.href)) {
      // The code is a credential: out of the address bar and
      // history before anything else happens on this page.
      window.history.replaceState(null, "", window.location.pathname);
    }
    void currentAccountEmail().then((email) => {
      setAccountEmail(email);
      setAccountKnown(true);
    });
  }, []);

  const normalized = normalizeInviteCode(code);

  async function onLink(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    if (!normalized) {
      setCodeError(true);
      return;
    }
    setCodeError(false);
    if (!accountEmail) return;
    setBusy(true);
    try {
      const outcome = await redeemPortalInvite(normalized);
      if (outcome.ok) {
        setCode("");
        setDone(true);
      } else {
        setNotice(
          t(
            outcome.error === "already_linked"
              ? "family.joinAlreadyLinked"
              : outcome.error === "rate_limited"
                ? "family.joinRateLimited"
                : "family.joinInvalid",
          ),
        );
      }
    } catch (error) {
      setNotice(
        t(
          isFamilyUnavailable(error)
            ? "family.joinUnavailable"
            : error instanceof FamilyEmailNotConfirmedError
              ? "family.joinEmailNotConfirmed"
              : "family.joinError",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10 sm:px-8">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center justify-between">
          <Brand />
          <Button
            variant="ghost"
            className="min-h-11"
            aria-label={t("common.language")}
            onClick={() => setLang(lang === "ar" ? "en" : "ar")}
          >
            {lang === "ar" ? "EN" : "عربي"}
          </Button>
        </div>

        <div className="mb-6">
          <span
            className="stamp-outline mb-4 grid size-12 place-items-center text-primary"
            aria-hidden
          >
            <HeartHandshake className="size-6" />
          </span>
          <h1 className="text-3xl font-bold leading-tight">{t("family.joinTitle")}</h1>
          <p className="mt-2 text-lg leading-8 text-muted-foreground">{t("family.joinSubtitle")}</p>
          <p className="mt-1 leading-7 text-muted-foreground">{t("family.joinNoAppNeeded")}</p>
        </div>

        {notice ? (
          <Alert variant="destructive" className="mb-5">
            <AlertDescription className="text-base leading-7">{notice}</AlertDescription>
          </Alert>
        ) : null}

        {done ? (
          <section className="notebook-surface ledger-margin space-y-4 p-6 sm:p-8">
            <h2 className="text-2xl font-bold leading-8">{t("family.joinSuccessTitle")}</h2>
            <p className="text-lg leading-8 text-muted-foreground">{t("family.joinSuccessHint")}</p>
            <Button
              type="button"
              className="min-h-16 w-full text-lg"
              onClick={() => void navigate({ to: "/org/family" })}
            >
              {t("family.joinContinueWeb")}
            </Button>
            <Button asChild variant="outline" className="min-h-14 w-full text-lg">
              <Link to="/download">{t("family.joinDownloadApp")}</Link>
            </Button>
          </section>
        ) : (
          <form
            onSubmit={onLink}
            noValidate
            className="notebook-surface ledger-margin space-y-4 p-6 sm:p-8"
          >
            <div className="space-y-2">
              <Label htmlFor="join-code" className="text-lg font-bold">
                {t("family.joinCodeLabel")}
              </Label>
              <Input
                id="join-code"
                type="text"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                dir="ltr"
                className="h-16 text-center text-xl font-bold tracking-widest sm:text-2xl"
                placeholder="XXXX-XXXX-XXXX-XXXX"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                aria-invalid={codeError}
                aria-describedby={codeError ? "join-code-error" : "join-code-hint"}
              />
              {codeError ? (
                <p id="join-code-error" className="leading-7 text-destructive">
                  {t("family.joinCodeInvalid")}
                </p>
              ) : (
                <p id="join-code-hint" className="leading-7 text-muted-foreground">
                  {t("family.joinCodeHint")}
                </p>
              )}
            </div>

            {!accountKnown ? (
              <p role="status" className="leading-7 text-muted-foreground">
                {t("common.loading")}
              </p>
            ) : accountEmail ? (
              <div className="space-y-3">
                <p className="text-lg leading-8" dir="auto">
                  {t("family.joinSignedInAs", { email: accountEmail })}
                </p>
                <p className="leading-7 text-muted-foreground">{t("family.joinConfirmHint")}</p>
                <Button type="submit" disabled={busy} className="min-h-16 w-full text-lg">
                  {busy ? t("family.joinSubmitting") : t("family.joinLinkThisAccount")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  className="min-h-14 w-full text-lg"
                  onClick={() => {
                    void signOutForInvite().then(() => setAccountEmail(null));
                  }}
                >
                  {t("family.joinUseAnotherAccount")}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <h2 className="text-xl font-bold leading-8">{t("family.joinNeedAccountTitle")}</h2>
                <p className="leading-7 text-muted-foreground">{t("family.joinNeedAccountHint")}</p>
                <Button asChild className="min-h-16 w-full text-lg">
                  <Link to="/login">{t("family.joinSignIn")}</Link>
                </Button>
              </div>
            )}
          </form>
        )}
      </div>
    </main>
  );
}

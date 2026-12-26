import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { PublicPageLinks } from "@/components/madrasti/public-pages";
import { Btn, Card, Chip, rtl, Screen, useMadrastiStyles } from "@/components/madrasti/ui";
import { t } from "@/lib/madrasti/i18n";
import {
  armConfirmation,
  CONFIRMATION_TTL_MS,
  isConfirmationValid,
  stripBidiControls,
  type ScopedConfirmation,
} from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";

export default function MoreScreen() {
  const { ctx, org, locale, canAllWithoutDeny, setOrg, toggleLocale, signOut, identityKey } =
    useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  // Wipe-all deletes every user's offline data on this device, so it is
  // never one tap: the first press only arms this explicit confirmation
  // (which names the other-users consequence), the second executes.
  // The confirmation is bound to the arming user+organization and
  // expires (wave335 Expo-7): a session switch disarms it.
  const [confirmWipeAll, setConfirmWipeAll] = useState<ScopedConfirmation<"wipeAll"> | null>(null);
  const [signOutNotice, setSignOutNotice] = useState<string | null>(null);
  const wipeArmed = isConfirmationValid(confirmWipeAll, identityKey);
  useEffect(() => {
    if (!confirmWipeAll) return;
    const timer = setTimeout(() => setConfirmWipeAll(null), CONFIRMATION_TTL_MS);
    return () => clearTimeout(timer);
  }, [confirmWipeAll]);

  async function doSignOut(wipeAll: boolean) {
    const report = await signOut(wipeAll ? { wipeAll: true } : undefined);
    if (!report.complete) {
      // Never navigate away as if the device were clean (Expo-6):
      // say what did not complete and stay so the user can retry.
      setConfirmWipeAll(null);
      setSignOutNotice(t(locale, report.wiped === false ? "wipeIncomplete" : "signOutIncomplete"));
      return;
    }
    router.replace("/login");
  }

  return (
    <Screen locale={locale} title={t(locale, "more")}>
      <Card>
        <Text style={[styles.strong, dir.align]}>
          {stripBidiControls(ctx?.account?.display_name ?? ctx?.account?.email ?? "")}
        </Text>
        <Text style={[styles.muted, dir.align]}>
          {stripBidiControls(ctx?.account?.email ?? "")}
        </Text>
      </Card>

      <Card>
        <Text style={[styles.strong, dir.align]}>{t(locale, "switchOrganization")}</Text>
        <View style={[dir.row, styles.rowWrap]}>
          {(ctx?.memberships ?? []).map((membership) => {
            const active = membership.status === "active";
            const name =
              locale === "ar" ? membership.name : (membership.name_en ?? membership.name);
            return (
              <Chip
                key={membership.membership_id}
                label={active ? name : `${name} · ${t(locale, "suspended")}`}
                selected={org?.organization_id === membership.organization_id}
                // Inactive organizations are listed for explanation
                // only; they can never become the working org.
                onPress={active ? () => setOrg(membership) : undefined}
              />
            );
          })}
        </View>
      </Card>

      <Card>
        <Text style={[styles.strong, dir.align]}>{t(locale, "publicPages")}</Text>
        <PublicPageLinks locale={locale} />
      </Card>

      <Card>
        <Btn label={t(locale, "search")} onPress={() => router.push("/search")} />
        {canAllWithoutDeny("finance.view") ? (
          <Btn
            label={t(locale, "invoices")}
            tone="ghost"
            onPress={() => router.push("/invoices")}
          />
        ) : null}
        <Btn label={t(locale, "language")} tone="ghost" onPress={toggleLocale} />
        <Btn label={t(locale, "signOut")} tone="ghost" onPress={() => void doSignOut(false)} />
        {signOutNotice ? (
          <Text accessibilityRole="alert" style={[styles.muted, dir.align]}>
            {signOutNotice}
          </Text>
        ) : null}
        {wipeArmed ? (
          <View accessibilityRole="alert" style={{ gap: 8 }}>
            <Text style={[styles.strong, dir.align]}>{t(locale, "confirmWipeAllTitle")}</Text>
            <Text style={[styles.muted, dir.align]}>{t(locale, "confirmWipeAllBody")}</Text>
            <Btn
              label={t(locale, "confirmWipeAll")}
              onPress={() => {
                if (!isConfirmationValid(confirmWipeAll, identityKey)) {
                  setConfirmWipeAll(null);
                  return;
                }
                setConfirmWipeAll(null);
                void doSignOut(true);
              }}
            />
            <Btn label={t(locale, "cancel")} tone="ghost" onPress={() => setConfirmWipeAll(null)} />
          </View>
        ) : (
          <Btn
            label={t(locale, "signOutWipeAll")}
            tone="ghost"
            onPress={() => setConfirmWipeAll(armConfirmation("wipeAll", identityKey))}
          />
        )}
      </Card>
    </Screen>
  );
}

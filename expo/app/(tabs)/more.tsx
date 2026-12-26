import { router } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";

import { PublicPageLinks } from "@/components/madrasti/public-pages";
import { Btn, Card, Chip, rtl, Screen, useMadrastiStyles } from "@/components/madrasti/ui";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";

export default function MoreScreen() {
  const { ctx, org, locale, canAllWithoutDeny, setOrg, toggleLocale, signOut } = useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  // Wipe-all deletes every user's offline data on this device, so it is
  // never one tap: the first press only arms this explicit confirmation
  // (which names the other-users consequence), the second executes.
  const [confirmWipeAll, setConfirmWipeAll] = useState(false);

  return (
    <Screen locale={locale} title={t(locale, "more")}>
      <Card>
        <Text style={[styles.strong, dir.align]}>
          {ctx?.account?.display_name ?? ctx?.account?.email ?? ""}
        </Text>
        <Text style={[styles.muted, dir.align]}>{ctx?.account?.email ?? ""}</Text>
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
        <Btn
          label={t(locale, "signOut")}
          tone="ghost"
          onPress={() => void signOut().then(() => router.replace("/login"))}
        />
        {confirmWipeAll ? (
          <View accessibilityRole="alert" style={{ gap: 8 }}>
            <Text style={[styles.strong, dir.align]}>{t(locale, "confirmWipeAllTitle")}</Text>
            <Text style={[styles.muted, dir.align]}>{t(locale, "confirmWipeAllBody")}</Text>
            <Btn
              label={t(locale, "confirmWipeAll")}
              onPress={() => void signOut({ wipeAll: true }).then(() => router.replace("/login"))}
            />
            <Btn
              label={t(locale, "cancel")}
              tone="ghost"
              onPress={() => setConfirmWipeAll(false)}
            />
          </View>
        ) : (
          <Btn
            label={t(locale, "signOutWipeAll")}
            tone="ghost"
            onPress={() => setConfirmWipeAll(true)}
          />
        )}
      </Card>
    </Screen>
  );
}

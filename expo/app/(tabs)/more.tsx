import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import { PublicPageLinks } from "@/components/madrasti/public-pages";
import { DaftarMascot } from "@/components/madrasti/mosaic-welcome";
import {
  AvatarInitials,
  Btn,
  Card,
  Chip,
  rtl,
  Screen,
  SectionTitle,
  StatusChip,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import type {
  ComfortFontSize,
  ComfortPreferences,
  ComfortThemeChoice,
  QuietHoursChoice,
} from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import {
  armConfirmation,
  CONFIRMATION_TTL_MS,
  isConfirmationValid,
  stripBidiControls,
  type ScopedConfirmation,
} from "@/lib/madrasti/logic";
import { canSearch, persona } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";

export default function MoreScreen() {
  const { ctx, org, locale, canAllWithoutDeny, perms, setOrg, toggleLocale, signOut, identityKey } =
    useSession();
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const { preferences, effective, update } = useComfort();
  const [comfortNotice, setComfortNotice] = useState<string | null>(null);
  // Apply at once; if device storage refused the write, say so
  // plainly instead of pretending the choice was saved.
  async function applyComfort(change: Partial<ComfortPreferences>) {
    const saved = await update(change);
    setComfortNotice(saved ? null : t(locale, "comfortNotSaved"));
  }
  const fontChoices: { value: ComfortFontSize; label: MessageKey }[] = [
    { value: "normal", label: "fontNormal" },
    { value: "large", label: "fontLarge" },
    { value: "xlarge", label: "fontXlarge" },
  ];
  const themeChoices: { value: ComfortThemeChoice; label: MessageKey }[] = [
    { value: "system", label: "themeSystem" },
    { value: "light", label: "themeLight" },
    { value: "dark", label: "themeDark" },
  ];
  const quietChoices: { value: QuietHoursChoice; label: MessageKey }[] = [
    { value: "off", label: "quietOff" },
    { value: "school", label: "quietSchool" },
    { value: "late", label: "quietLate" },
  ];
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
      <DaftarHelp screen="more" locale={locale} persona={persona(perms)} />
      <Card>
        <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
          <DaftarMascot size={64} />
          <AvatarInitials
            name={ctx?.account?.display_name ?? ctx?.account?.email ?? "مدرستي"}
            size={56}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={[styles.strong, dir.align]}>
              {stripBidiControls(ctx?.account?.display_name ?? ctx?.account?.email ?? "")}
            </Text>
            <Text style={[styles.muted, dir.align]}>
              {stripBidiControls(ctx?.account?.email ?? "")}
            </Text>
            {org ? (
              <StatusChip
                label={stripBidiControls(locale === "ar" ? org.name : (org.name_en ?? org.name))}
                tone="green"
                icon="home"
              />
            ) : null}
          </View>
        </View>
      </Card>

      <Card>
        <SectionTitle>{t(locale, "switchOrganization")}</SectionTitle>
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
        <SectionTitle>{t(locale, "comfortTitle")}</SectionTitle>
        <Text style={[styles.muted, dir.align]}>{t(locale, "comfortHint")}</Text>

        <Text style={[styles.strong, dir.align]}>{t(locale, "fontSizeLabel")}</Text>
        <View style={[dir.row, styles.rowWrap]}>
          {fontChoices.map((choice) => (
            <Chip
              key={choice.value}
              label={t(locale, choice.label)}
              selected={preferences.fontSize === choice.value}
              onPress={() => void applyComfort({ fontSize: choice.value })}
            />
          ))}
        </View>

        <Text style={[styles.strong, dir.align]}>{t(locale, "simpleModeLabel")}</Text>
        <Text style={[styles.muted, dir.align]}>{t(locale, "simpleModeHint")}</Text>
        <View style={[dir.row, styles.rowWrap]}>
          <Chip
            label={`${t(locale, "simpleModeLabel")}: ${t(locale, "onLabel")}`}
            selected={preferences.simpleMode}
            onPress={() => void applyComfort({ simpleMode: true })}
          />
          <Chip
            label={`${t(locale, "simpleModeLabel")}: ${t(locale, "offLabel")}`}
            selected={!preferences.simpleMode}
            onPress={() => void applyComfort({ simpleMode: false })}
          />
        </View>

        <Text style={[styles.strong, dir.align]}>{t(locale, "sunContrastLabel")}</Text>
        <Text style={[styles.muted, dir.align]}>{t(locale, "sunContrastHint")}</Text>
        <View style={[dir.row, styles.rowWrap]}>
          <Chip
            label={`${t(locale, "sunContrastLabel")}: ${t(locale, "onLabel")}`}
            selected={preferences.sunContrast}
            onPress={() => void applyComfort({ sunContrast: true })}
          />
          <Chip
            label={`${t(locale, "sunContrastLabel")}: ${t(locale, "offLabel")}`}
            selected={!preferences.sunContrast}
            onPress={() => void applyComfort({ sunContrast: false })}
          />
        </View>

        <Text style={[styles.strong, dir.align]}>{t(locale, "themeLabel")}</Text>
        <View style={[dir.row, styles.rowWrap]}>
          {themeChoices.map((choice) => (
            <Chip
              key={choice.value}
              label={t(locale, choice.label)}
              selected={preferences.themeChoice === choice.value}
              onPress={() => void applyComfort({ themeChoice: choice.value })}
            />
          ))}
        </View>

        <Text style={[styles.strong, dir.align]}>{t(locale, "quietHoursLabel")}</Text>
        <Text style={[styles.muted, dir.align]}>{t(locale, "quietHint")}</Text>
        <View style={[dir.row, styles.rowWrap]}>
          {quietChoices.map((choice) => (
            <Chip
              key={choice.value}
              label={t(locale, choice.label)}
              selected={preferences.quietHours === choice.value}
              onPress={() => void applyComfort({ quietHours: choice.value })}
            />
          ))}
        </View>

        {comfortNotice ? (
          <Text accessibilityRole="alert" style={[styles.muted, dir.align]}>
            {comfortNotice}
          </Text>
        ) : null}
      </Card>

      {/* Simple mode hides secondary surfaces here; the public pages
          stay reachable from the login screen. */}
      {!effective.hideSecondary ? (
        <Card>
          <SectionTitle>{t(locale, "publicPages")}</SectionTitle>
          <PublicPageLinks locale={locale} />
        </Card>
      ) : null}

      <Card>
        {/* One primary, role-shaped: search only for members it can
            return hits for, invoices only with the org-wide finance
            grant, and a family member's page instead of either. */}
        {persona(perms) === "family" ? (
          <Btn
            label={t(locale, "openMyPage")}
            tone={wipeArmed ? "ghost" : "primary"}
            onPress={() => router.push("/(tabs)/me")}
          />
        ) : canSearch(perms) ? (
          <Btn
            label={t(locale, "searchSchool")}
            tone={wipeArmed ? "ghost" : "primary"}
            onPress={() => router.push("/search")}
          />
        ) : canAllWithoutDeny("finance.view") ? (
          <Btn
            label={t(locale, "invoices")}
            tone={wipeArmed ? "ghost" : "primary"}
            onPress={() => router.push("/invoices")}
          />
        ) : (
          <Btn
            label={t(locale, "openNotifications")}
            tone={wipeArmed ? "ghost" : "primary"}
            onPress={() => router.push("/(tabs)/notifications")}
          />
        )}
        {canSearch(perms) && canAllWithoutDeny("finance.view") ? (
          <Btn
            label={t(locale, "invoices")}
            tone="ghost"
            onPress={() => router.push("/invoices")}
          />
        ) : null}
        <View style={[dir.row, { alignItems: "center", gap: 10 }]}>
          <StatusChip label={locale === "ar" ? "العربية" : "English"} tone="blue" icon="book" />
          <View style={{ flex: 1 }}>
            <Btn label={t(locale, "language")} tone="ghost" onPress={toggleLocale} />
          </View>
        </View>
        <Btn label={t(locale, "signOut")} tone="danger" onPress={() => void doSignOut(false)} />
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
              tone="danger"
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
            tone="danger"
            onPress={() => setConfirmWipeAll(armConfirmation("wipeAll", identityKey))}
          />
        )}
      </Card>
    </Screen>
  );
}

import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import { FamilyStudentDetail } from "@/components/madrasti/family-detail";
import {
  AvatarInitials,
  Btn,
  Card,
  fontFamily,
  rtl,
  Screen,
  StateView,
  StatusChip,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import { fetchNotifications, fetchUnreadCount } from "@/lib/madrasti/api";
import { scaledFontSize, scaledLineHeight } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import {
  familyLanding,
  FamilyUnavailableError,
  isFamilySection,
  type AttendanceStatus,
  type FamilyStudent,
} from "@/lib/madrasti/family";
import { fetchFamilyDiscovery, type FamilyDiscovery } from "@/lib/madrasti/family-api";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import { readLocalPref, writeLocalPref } from "@/lib/madrasti/local-prefs";
import { formatNumber, stripBidiControls } from "@/lib/madrasti/logic";
import { meSections, persona, type MeSectionKey } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";
import { instantParts } from "@/lib/madrasti/live-ux";
import { useAsync } from "@/lib/madrasti/use-async";

/**
 * «أبنائي» for a guardian, «صفحتي» for a student — the family page.
 *
 * Discovery starts from the portal links (my_portal_links), not
 * from membership: a guardian with no staff membership still
 * reaches their children. Several children get big cards; exactly
 * one child (or the student themself) opens directly, no extra
 * tap. Inside a child: attendance, published results, timetable,
 * fees and notifications as big buttons (family-detail.tsx).
 * Simplified mode is the family default the first time this page
 * opens; turning it off is remembered and never overridden.
 *
 * Honest boundaries: until the server portal contract reaches the
 * account, or while no link is provable, the page says so and
 * offers the invitation path (link code / school invitation) plus
 * whatever notifications truly reach the account. No child is
 * ever invented.
 */

const SIMPLE_DEFAULT_MARKER = "madrasti.family.simple-default.v1";

const TODAY_LABELS: Record<AttendanceStatus, MessageKey> = {
  present: "familyTodayPresent",
  absent: "familyTodayAbsent",
  late: "familyTodayLate",
  excused: "familyTodayExcused",
};

const SECTION_TITLES: Record<MeSectionKey, MessageKey> = {
  notifications: "notifications",
  timetable: "timetable",
  attendance: "attendance",
  results: "results",
  fees: "fees",
};

const SECTION_OPEN_LABELS: Partial<Record<MeSectionKey, MessageKey>> = {
  timetable: "openTimetable",
  attendance: "viewAttendanceToday",
  results: "openResults",
  fees: "invoices",
};

const SECTION_ROUTES: Partial<Record<MeSectionKey, string>> = {
  timetable: "/(tabs)/timetable",
  attendance: "/(tabs)/attendance",
  results: "/(tabs)/results",
  fees: "/invoices",
};

export default function MyPageScreen() {
  const { org, locale, perms, identityKey } = useSession();
  const { preferences, effective, loaded: comfortLoaded, update } = useComfort();
  const params = useLocalSearchParams<{ section?: string }>();
  const initialSection = isFamilySection(params.section) ? params.section : null;
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const colors = useMadrastiColors();
  const orgId = org?.organization_id ?? "";
  const isFamily = persona(perms) === "family";
  const [chosenOrgId, setChosenOrgId] = useState<string | null>(null);

  // Simplified mode by default for the family, exactly once: the
  // marker is written before enabling, so a later choice to turn it
  // off (here or in More) is final and never re-imposed.
  const simpleDefaultTried = useRef(false);
  useEffect(() => {
    if (!isFamily || !comfortLoaded || simpleDefaultTried.current) return;
    simpleDefaultTried.current = true;
    void (async () => {
      const marker = await readLocalPref(SIMPLE_DEFAULT_MARKER);
      if (marker !== null) return;
      await writeLocalPref(SIMPLE_DEFAULT_MARKER, "1");
      if (!preferences.simpleMode) await update({ simpleMode: true });
    })();
    // preferences.simpleMode is read once at first family open; the
    // ref guard makes later renders no-ops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFamily, comfortLoaded]);

  const familyState = useAsync(
    async (
      emit,
    ): Promise<{
      discovery: FamilyDiscovery | null;
      unavailable: boolean;
    }> => {
      if (!isFamily) return { discovery: null, unavailable: false };
      try {
        return {
          discovery: await fetchFamilyDiscovery(chosenOrgId, (discovery) =>
            emit({ discovery, unavailable: false }),
          ),
          unavailable: false,
        };
      } catch (loadError) {
        if (loadError instanceof FamilyUnavailableError) {
          return { discovery: null, unavailable: true };
        }
        throw loadError;
      }
    },
    [identityKey, isFamily, chosenOrgId],
  );

  const notifState = useAsync<{
    latest: Awaited<ReturnType<typeof fetchNotifications>>;
    unread: number;
  } | null>(
    async (emit) => {
      if (!orgId) return null;
      type Parts = { rows: Awaited<ReturnType<typeof fetchNotifications>>; unread: number };
      const paint = instantParts<Parts, { latest: Parts["rows"]; unread: number }>(emit, (parts) =>
        parts.rows && parts.unread !== undefined
          ? {
              latest: parts.rows.filter((row) => !row.archived_at).slice(0, 3),
              unread: parts.unread,
            }
          : null,
      );
      const [rows, unread] = await Promise.all([
        fetchNotifications(orgId, paint("rows")),
        fetchUnreadCount(orgId, paint("unread")).catch(() => 0),
      ]);
      return { latest: rows.filter((row) => !row.archived_at).slice(0, 3), unread };
    },
    [orgId, identityKey],
  );

  const page = familyState.data?.discovery?.page ?? null;
  const landing = familyLanding(page);
  const title =
    landing.kind === "children" || page?.linkKinds.includes("guardian")
      ? t(locale, "myChildren")
      : t(locale, "myPage");
  const orgName = page
    ? locale === "ar"
      ? page.organizationName
      : (page.organizationNameEn ?? page.organizationName)
    : org
      ? locale === "ar"
        ? org.name
        : (org.name_en ?? org.name)
      : undefined;

  const simpleNote =
    isFamily && preferences.simpleMode ? (
      <Card>
        <Text style={[styles.muted, dir.align]}>{t(locale, "familySimpleOn")}</Text>
        <Btn
          label={t(locale, "familySimpleOff")}
          tone="ghost"
          onPress={() => void update({ simpleMode: false })}
        />
      </Card>
    ) : null;

  const notificationsCard = orgId ? (
    <Card>
      <View style={[dir.row, { justifyContent: "space-between", alignItems: "baseline" }]}>
        <Text style={[styles.strong, dir.align]}>{t(locale, "latestNotifications")}</Text>
        {notifState.data ? (
          <Text style={styles.figure}>{formatNumber(notifState.data.unread, locale)}</Text>
        ) : null}
      </View>
      {notifState.loading && !notifState.data ? (
        <StateView locale={locale} kind="loading" orgName={orgName} />
      ) : null}
      {notifState.error ? (
        <StateView locale={locale} kind="error" onRetry={notifState.reload} />
      ) : null}
      {notifState.data && notifState.data.latest.length === 0 ? (
        <Text style={[styles.muted, dir.align]}>{t(locale, "noNotificationsYet")}</Text>
      ) : null}
      {(notifState.data?.latest ?? []).map((row) => (
        <View key={row.id} style={{ gap: 2 }}>
          <Text style={[styles.strong, dir.align]}>
            {stripBidiControls(locale === "ar" ? row.title_ar : row.title_en)}
          </Text>
          <Text style={[styles.muted, dir.align]}>
            {new Date(row.created_at).toLocaleString(locale === "ar" ? "ar-SD" : "en-US")}
          </Text>
        </View>
      ))}
      <Btn
        label={t(locale, "openNotifications")}
        onPress={() => router.push("/(tabs)/notifications")}
      />
    </Card>
  ) : null;

  if (!isFamily) {
    // Staff deep link to «صفحتي»: the permission-shaped sections, as
    // before. Family data is never fetched for a staff account.
    const sections = meSections(perms).filter((section) => section.key !== "notifications");
    return (
      <Screen locale={locale} title={t(locale, "myPage")}>
        <DaftarHelp screen="me" locale={locale} persona={persona(perms)} />
        <Text style={[styles.muted, dir.align]}>{t(locale, "myPageIntro")}</Text>
        {notificationsCard}
        {sections.map((section) => {
          const openLabel = SECTION_OPEN_LABELS[section.key];
          const route = SECTION_ROUTES[section.key];
          return (
            <Card key={section.key}>
              <Text style={[styles.strong, dir.align]}>
                {t(locale, SECTION_TITLES[section.key])}
              </Text>
              {section.state === "open" && openLabel && route ? (
                <Btn label={t(locale, openLabel)} tone="ghost" onPress={() => router.push(route)} />
              ) : null}
            </Card>
          );
        })}
      </Screen>
    );
  }

  function childCard(student: FamilyStudent) {
    const name = stripBidiControls(
      locale === "ar" ? student.name : (student.nameEn ?? student.name),
    );
    const grade = locale === "ar" ? student.gradeName : (student.gradeNameEn ?? student.gradeName);
    const subline = [grade, student.sectionName]
      .filter((part): part is string => Boolean(part))
      .map(stripBidiControls)
      .join(" · ");
    const todayStatus = student.attendanceToday[0]?.status ?? null;
    return (
      <Pressable
        key={student.studentId}
        accessibilityRole="button"
        accessibilityLabel={t(locale, "familyOpenChild").replace("{name}", name)}
        onPress={() =>
          router.push({
            pathname: "/family/[studentId]",
            params: {
              studentId: student.studentId,
              ...(page ? { org: page.organizationId } : {}),
              ...(initialSection ? { section: initialSection } : {}),
            },
          })
        }
        style={({ pressed }) => ({
          minHeight: Math.max(96, effective.touchMin + 40),
          borderRadius: 18,
          borderWidth: 1,
          borderColor: colors.borderGreen,
          backgroundColor: colors.card,
          padding: 18,
          gap: 6,
          justifyContent: "center",
          opacity: pressed ? 0.82 : 1,
          ...(dir.marginEdge === "right"
            ? { borderRightWidth: 1, borderRightColor: colors.borderGreen }
            : { borderLeftWidth: 1, borderLeftColor: colors.borderGreen }),
        })}
      >
        <View style={[dir.row, { alignItems: "center", gap: 14 }]}>
          <AvatarInitials name={name} size={64} />
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <Text
              style={{
                fontSize: scaledFontSize(24, effective),
                lineHeight: scaledLineHeight(24, effective),
                fontWeight: "800",
                fontFamily: fontFamily.display,
                color: colors.inkNavy,
                ...dir.align,
              }}
            >
              {name}
            </Text>
            {subline ? <StatusChip label={subline} tone="blue" icon="book" /> : null}
            {todayStatus ? (
              <StatusChip
                label={t(locale, TODAY_LABELS[todayStatus])}
                tone={
                  todayStatus === "present"
                    ? "green"
                    : todayStatus === "absent"
                      ? "rose"
                      : todayStatus === "late"
                        ? "amber"
                        : "sand"
                }
                icon="check"
              />
            ) : null}
          </View>
          <Text style={[styles.strong, { color: colors.primary }]}>
            {dir.marginEdge === "right" ? "‹" : "›"}
          </Text>
        </View>
      </Pressable>
    );
  }

  const organizations = familyState.data?.discovery?.organizations ?? [];

  return (
    <Screen locale={locale} title={title}>
      <DaftarHelp screen="me" locale={locale} persona="family" error={Boolean(familyState.error)} />
      {simpleNote}
      {organizations.length > 1 ? (
        <Card>
          <Text style={[styles.strong, dir.align]}>{t(locale, "familyChooseSchool")}</Text>
          {organizations.map((school) => (
            <Btn
              key={school.organizationId}
              label={stripBidiControls(
                locale === "ar" ? school.name : (school.nameEn ?? school.name),
              )}
              tone={page?.organizationId === school.organizationId ? "primary" : "ghost"}
              onPress={() => setChosenOrgId(school.organizationId)}
            />
          ))}
        </Card>
      ) : null}
      {familyState.loading && !familyState.data?.discovery ? (
        <StateView locale={locale} kind="loading" orgName={orgName} />
      ) : familyState.error ? (
        <StateView locale={locale} kind="error" onRetry={familyState.reload} />
      ) : landing.kind === "children" && page ? (
        <>
          <Text style={[styles.muted, dir.align]}>{t(locale, "myChildrenIntro")}</Text>
          {landing.students.map(childCard)}
        </>
      ) : landing.kind === "child" && page ? (
        <FamilyStudentDetail
          page={page}
          student={landing.student}
          locale={locale}
          initialSection={initialSection}
        />
      ) : (
        <Card>
          <Text style={[styles.muted, dir.align]}>
            {t(locale, familyState.data?.unavailable ? "familyUnavailable" : "familyNoLink")}
          </Text>
          <Btn label={t(locale, "openInvitations")} onPress={() => router.push("/invitations")} />
        </Card>
      )}
      {/* Membership notifications, when the account also has a
          school membership, stay visible beside the family page. */}
      {notificationsCard}
    </Screen>
  );
}

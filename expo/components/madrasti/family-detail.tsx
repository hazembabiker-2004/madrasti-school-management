// One child's page inside «أبنائي» (and the student's own «صفحتي»):
// five big section buttons — attendance, published results,
// timetable, fees, notifications — in the دفتر المدرسة register
// identity (paper sheet, margin rule, brass double rule from the
// shared kit). Data is the portal page the server already scoped
// to this account's link; a module the school disabled renders the
// honest "not enabled yet" state from its feature flag, unpublished
// results simply are not in the payload, and nothing is invented
// to fill a sheet.

import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Card, fontFamily, rtl, useMadrastiColors, useMadrastiStyles } from "./ui";
import { scaledFontSize, scaledLineHeight } from "@/lib/madrasti/comfort";
import { useComfort } from "@/lib/madrasti/comfort-provider";
import {
  FAMILY_SECTION_KEYS,
  notificationTarget,
  type AttendanceStatus,
  type FamilyNotification,
  type FamilyPage,
  type FamilySectionKey,
  type FamilyStudent,
} from "@/lib/madrasti/family";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import {
  dayName,
  formatMoney,
  formatNumber,
  stripBidiControls,
  type Locale,
} from "@/lib/madrasti/logic";

const SECTION_LABELS: Record<FamilySectionKey, MessageKey> = {
  attendance: "familySectionAttendance",
  results: "familySectionResults",
  timetable: "familySectionTimetable",
  fees: "familySectionFees",
  notifications: "familySectionNotifications",
};

const STATUS_LABELS: Record<AttendanceStatus, MessageKey> = {
  present: "present",
  absent: "absent",
  late: "late",
  excused: "excused",
};

const TODAY_LABELS: Record<AttendanceStatus, MessageKey> = {
  present: "familyTodayPresent",
  absent: "familyTodayAbsent",
  late: "familyTodayLate",
  excused: "familyTodayExcused",
};

export function FamilyStudentDetail({
  page,
  student,
  locale,
  initialSection,
}: {
  page: FamilyPage;
  student: FamilyStudent;
  locale: Locale;
  initialSection?: FamilySectionKey | null;
}) {
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const colors = useMadrastiColors();
  const { effective } = useComfort();
  const [section, setSection] = useState<FamilySectionKey>(initialSection ?? "attendance");
  // A notification/deep link for another section re-aims the page
  // without remounting it (adjust-state pattern).
  const [aimedSection, setAimedSection] = useState(initialSection ?? null);
  if (aimedSection !== (initialSection ?? null)) {
    setAimedSection(initialSection ?? null);
    if (initialSection) setSection(initialSection);
  }

  const bigButton = StyleSheet.create({
    button: {
      minHeight: Math.max(72, effective.touchMin + 16),
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      paddingHorizontal: 18,
      paddingVertical: 14,
      justifyContent: "center",
    },
    selected: { backgroundColor: colors.primary, borderColor: colors.primary },
    label: {
      fontSize: scaledFontSize(19, effective),
      lineHeight: scaledLineHeight(19, effective),
      fontWeight: "800",
      fontFamily: fontFamily.bold,
      color: colors.ink,
    },
    selectedLabel: { color: colors.onPrimary },
  });

  const displayName = stripBidiControls(
    locale === "ar" ? student.name : (student.nameEn ?? student.name),
  );
  const grade = locale === "ar" ? student.gradeName : (student.gradeNameEn ?? student.gradeName);
  const subline = [grade, student.sectionName]
    .filter((part): part is string => Boolean(part))
    .map(stripBidiControls)
    .join(" · ");
  const todayStatus = student.attendanceToday[0]?.status ?? null;

  return (
    <View style={{ gap: 14 }}>
      <Card>
        <Text style={[styles.figure, dir.align]} accessibilityRole="header">
          {displayName}
        </Text>
        {subline ? <Text style={[styles.muted, dir.align]}>{subline}</Text> : null}
        {todayStatus ? (
          <Text style={[styles.strong, dir.align]}>{t(locale, TODAY_LABELS[todayStatus])}</Text>
        ) : null}
      </Card>

      {FAMILY_SECTION_KEYS.map((key) => {
        const selected = section === key;
        const label =
          key === "notifications" && page.notifications.length > 0
            ? `${t(locale, SECTION_LABELS[key])} · ${formatNumber(page.notifications.length, locale)}`
            : t(locale, SECTION_LABELS[key]);
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            onPress={() => setSection(key)}
            style={({ pressed }) => [
              bigButton.button,
              selected && bigButton.selected,
              pressed && { opacity: 0.82 },
            ]}
          >
            <Text style={[bigButton.label, dir.align, selected && bigButton.selectedLabel]}>
              {label}
            </Text>
          </Pressable>
        );
      })}

      <FamilySectionBody page={page} student={student} section={section} locale={locale} />
    </View>
  );
}

function FamilySectionBody({
  page,
  student,
  section,
  locale,
}: {
  page: FamilyPage;
  student: FamilyStudent;
  section: FamilySectionKey;
  locale: Locale;
}) {
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const num = (value: number) => formatNumber(value, locale);
  const unavailable = (
    <Card>
      <Text style={[styles.muted, dir.align]}>{t(locale, "familySectionUnavailable")}</Text>
    </Card>
  );

  if (section === "attendance") {
    if (!page.features.attendance) return unavailable;
    return (
      <Card>
        <Text style={[styles.strong, dir.align]} accessibilityRole="header">
          {t(locale, "familyAttendanceToday")}
          {page.today ? ` · ${page.today}` : ""}
        </Text>
        {student.attendanceToday.length === 0 ? (
          <Text style={[styles.muted, dir.align]}>{t(locale, "familyAttendanceNoneToday")}</Text>
        ) : (
          student.attendanceToday.map((entry, index) => (
            <View
              key={`${entry.periodNumber ?? index}-${entry.status}`}
              style={[dir.row, { justifyContent: "space-between", gap: 12 }]}
            >
              <Text style={[styles.muted, dir.align]}>
                {entry.periodNumber !== null
                  ? t(locale, "familyPeriod").replace("{period}", num(entry.periodNumber))
                  : ""}
              </Text>
              <Text style={[styles.strong, dir.align]}>
                {t(locale, STATUS_LABELS[entry.status])}
                {entry.minutesLate !== null
                  ? ` · ${num(entry.minutesLate)} ${t(locale, "minutes")}`
                  : ""}
              </Text>
            </View>
          ))
        )}
      </Card>
    );
  }

  if (section === "results") {
    if (!page.features.grades) return unavailable;
    if (student.results.length === 0) {
      return (
        <Card>
          <Text style={[styles.muted, dir.align]}>{t(locale, "familyResultsEmpty")}</Text>
        </Card>
      );
    }
    return (
      <Card>
        <Text style={[styles.muted, dir.align]}>{t(locale, "publishedOnly")}</Text>
        {student.results.map((result, index) => (
          <View
            key={`${result.title}-${result.subject}-${index}`}
            style={[dir.row, { justifyContent: "space-between", gap: 12 }]}
          >
            <Text style={[styles.strong, dir.align, { flex: 1 }]}>
              {stripBidiControls(
                locale === "ar" ? result.subject : (result.subjectEn ?? result.subject),
              )}
              {" · "}
              {stripBidiControls(result.title)}
              {result.assessmentDate ? ` · ${result.assessmentDate}` : ""}
            </Text>
            <Text style={[styles.strong, dir.align]}>
              {result.score !== null && result.maxScore !== null
                ? t(locale, "familyScoreOf")
                    .replace("{score}", num(result.score))
                    .replace("{max}", num(result.maxScore))
                : result.score !== null
                  ? num(result.score)
                  : ""}
            </Text>
          </View>
        ))}
      </Card>
    );
  }

  if (section === "timetable") {
    if (!page.features.timetable) return unavailable;
    if (student.timetable.length === 0) {
      return (
        <Card>
          <Text style={[styles.muted, dir.align]}>{t(locale, "familyTimetableEmpty")}</Text>
        </Card>
      );
    }
    const days = [...new Set(student.timetable.map((entry) => entry.dayOfWeek))];
    return (
      <View style={{ gap: 14 }}>
        {days.map((day) => (
          <Card key={day}>
            <Text style={[styles.strong, dir.align]} accessibilityRole="header">
              {dayName(day, locale)}
            </Text>
            {student.timetable
              .filter((entry) => entry.dayOfWeek === day)
              .map((entry) => (
                <View
                  key={`${entry.period}-${entry.subject}`}
                  style={[dir.row, { justifyContent: "space-between", gap: 12 }]}
                >
                  <Text style={[styles.muted, dir.align]}>
                    {t(locale, "familyPeriod").replace("{period}", num(entry.period))}
                    {entry.startsAt ? ` · ${stripBidiControls(entry.startsAt.slice(0, 5))}` : ""}
                  </Text>
                  <Text style={[styles.strong, dir.align, { flex: 1 }]}>
                    {stripBidiControls(
                      locale === "ar" ? entry.subject : (entry.subjectEn ?? entry.subject),
                    )}
                    {entry.room ? ` · ${stripBidiControls(entry.room)}` : ""}
                  </Text>
                </View>
              ))}
          </Card>
        ))}
      </View>
    );
  }

  if (section === "fees") {
    if (!page.features.finance) return unavailable;
    const fees = student.fees;
    const currency = fees.currency ?? "SDG";
    return (
      <Card>
        <Text style={[styles.figure, dir.align]}>
          {fees.totalOutstanding > 0
            ? t(locale, "familyFeesOutstanding").replace(
                "{amount}",
                formatMoney(fees.totalOutstanding, currency, locale),
              )
            : t(locale, "familyFeesSettled")}
        </Text>
        {fees.invoices.map((invoice, index) => (
          <View key={`${invoice.invoiceNumber ?? index}`} style={{ gap: 4 }}>
            <View style={[dir.row, { justifyContent: "space-between", gap: 12 }]}>
              <Text style={[styles.strong, dir.align, { flex: 1 }]}>
                {invoice.invoiceNumber
                  ? t(locale, "familyInvoice").replace(
                      "{number}",
                      stripBidiControls(invoice.invoiceNumber),
                    )
                  : ""}
                {invoice.dueDate
                  ? ` · ${t(locale, "familyFeesDue").replace("{date}", invoice.dueDate)}`
                  : ""}
              </Text>
              <Text style={[styles.strong, dir.align]}>
                {formatMoney(invoice.balance, invoice.currency ?? currency, locale)}
              </Text>
            </View>
            <Text style={[styles.muted, dir.align]}>
              {t(locale, "familyFeesTotal").replace(
                "{amount}",
                formatMoney(invoice.total, invoice.currency ?? currency, locale),
              )}
              {" · "}
              {t(locale, "familyFeesPaid").replace(
                "{amount}",
                formatMoney(invoice.paidTotal, invoice.currency ?? currency, locale),
              )}
            </Text>
            {invoice.installments.map((installment) => (
              <View
                key={installment.seq}
                style={[dir.row, { justifyContent: "space-between", gap: 12 }]}
              >
                <Text style={[styles.muted, dir.align]}>{installment.dueDate ?? ""}</Text>
                <Text style={[styles.muted, dir.align]}>
                  {formatMoney(installment.amount, invoice.currency ?? currency, locale)}
                </Text>
              </View>
            ))}
          </View>
        ))}
        {fees.payments.length > 0 ? (
          <>
            <Text style={[styles.strong, dir.align]} accessibilityRole="header">
              {t(locale, "familyPayments")}
            </Text>
            {fees.payments.map((payment, index) => (
              <View
                key={`${payment.receiptNumber ?? index}-${payment.amount}`}
                style={[dir.row, { justifyContent: "space-between", gap: 12 }]}
              >
                <Text style={[styles.muted, dir.align]}>{payment.receivedOn ?? ""}</Text>
                <Text style={[styles.strong, dir.align]}>
                  {formatMoney(payment.amount, currency, locale)}
                </Text>
              </View>
            ))}
          </>
        ) : null}
      </Card>
    );
  }

  // Notifications: the portal-scoped announcements and snapshots the
  // server sent for this link. Tapping one opens its section.
  if (!page.features.notifications) return unavailable;
  if (page.notifications.length === 0) {
    return (
      <Card>
        <Text style={[styles.muted, dir.align]}>{t(locale, "noNotificationsYet")}</Text>
      </Card>
    );
  }
  return (
    <View style={{ gap: 14 }}>
      {page.notifications.map((notification) => (
        <FamilyNotificationCard key={notification.id} notification={notification} locale={locale} />
      ))}
    </View>
  );
}

function FamilyNotificationCard({
  notification,
  locale,
}: {
  notification: FamilyNotification;
  locale: Locale;
}) {
  const dir = rtl(locale);
  const styles = useMadrastiStyles();
  const title = stripBidiControls(locale === "ar" ? notification.titleAr : notification.titleEn);
  const bodyRaw = locale === "ar" ? notification.bodyAr : notification.bodyEn;
  const target = notificationTarget({
    kind: notification.kind,
    entity_type: notification.entityType,
    entity_id: notification.entityId,
  });
  const opensPlace = target.route !== "notifications";
  return (
    <Card>
      <Pressable
        accessibilityRole={opensPlace ? "button" : undefined}
        accessibilityLabel={title}
        disabled={!opensPlace}
        onPress={() => {
          if (target.route === "invitations") router.push("/invitations");
          else if (target.route === "family-child") {
            router.push({
              pathname: "/family/[studentId]",
              params: { studentId: target.studentId, section: target.section },
            });
          } else if (target.route === "family-home") {
            router.push({ pathname: "/(tabs)/me", params: { section: target.section } });
          }
        }}
      >
        <Text style={[styles.strong, dir.align]}>{title}</Text>
        {bodyRaw ? (
          <Text style={[styles.muted, dir.align]}>{stripBidiControls(bodyRaw)}</Text>
        ) : null}
        <Text style={[styles.muted, dir.align]}>
          {new Date(notification.createdAt).toLocaleString(locale === "ar" ? "ar-SD" : "en-US")}
        </Text>
      </Pressable>
    </Card>
  );
}

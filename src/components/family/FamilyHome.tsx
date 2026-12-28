import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Award,
  Bell,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  CircleCheck,
  ClipboardCheck,
  HeartHandshake,
  Medal,
  Receipt,
  TriangleAlert,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { KpiCard } from "@/components/app/charts";
import { PastelIcon, Squiggle, StatusChip, SudanFlag, TiltBadge } from "@/components/app/notebook";
import { pastelClass, pastelFor } from "@/components/app/notebook-pastel";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import {
  chooseFamilyView,
  familyNotificationTarget,
  parseFamilyDeepLink,
  loadFamilySimple,
  saveFamilySimple,
  FAMILY_SECTIONS,
  type FamilyChild,
  type FamilyInvoice,
  type FamilyHome as FamilyHomeData,
  type FamilyNotification,
  type FamilySection,
} from "@/lib/family";
import { familyHomeOptions, isFamilyUnavailable } from "@/lib/family-api";
import { notificationsOptions } from "@/lib/notifications-api";
import { stripBidiControls } from "@/lib/notifications";
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { gradeBand } from "@/lib/grades";
import { fmtDate, fmtPercent, usePrefs } from "@/lib/prefs";
import { classifyMemberRole } from "@/lib/role-nav";
import { selfKind, selfStudentIds } from "@/lib/self-record";
import {
  selfIdentityOptions,
  selfStudentCardsOptions,
  type SelfStudentCard,
} from "@/lib/self-record-api";
import { useOrgPerms } from "@/lib/session";
import { cn } from "@/lib/utils";

const SECTION_ICONS: Record<FamilySection, LucideIcon> = {
  attendance: ClipboardCheck,
  results: Award,
  timetable: CalendarDays,
  fees: Wallet,
  notifications: Bell,
};
const SECTION_LABEL: Record<FamilySection, string> = {
  attendance: "family.sectionAttendance",
  results: "family.sectionResults",
  timetable: "family.sectionTimetable",
  fees: "family.sectionFees",
  notifications: "family.sectionNotifications",
};

/** Fallback card (existing permission-filtered reads) as a family child. */
function cardToChild(card: SelfStudentCard): FamilyChild {
  return {
    studentId: card.studentId,
    name: card.name,
    nameEn: card.nameEn,
    sectionName: card.sectionName,
    isSelf: false,
    relationship: null,
    gradeName: null,
    gradeNameEn: null,
    attendanceToday: {
      date: card.attendanceToday.date,
      status: card.attendanceToday.status,
      present: card.attendance.present,
      absent: card.attendance.absent,
      late: card.attendance.late,
      excused: card.attendance.excused,
    },
    results: card.results.map((result) => ({
      assessmentId: result.assessmentId,
      title: result.title,
      subjectName: null,
      subjectNameEn: null,
      score: result.score,
      maxScore: result.maxScore,
      date: result.date,
    })),
    lessonsToday: card.lessonsToday.map((lesson) => ({
      id: lesson.id,
      period: lesson.period,
      subjectName: lesson.subjectName,
      subjectNameEn: null,
      roomName: null,
      startsAt: lesson.startsAt,
      endsAt: lesson.endsAt,
    })),
    fees: { ...card.fees, invoices: [] },
  };
}

/**
 * «أبنائي» for a guardian, «صفحتي» for a student -- one calm page
 * for every age: simplified mode by default (big type, big
 * buttons, one section at a time, switchable), one child opens
 * directly, several children are big named cards, and inside a
 * child five big buttons lead to attendance today, published
 * results, today's timetable, fees and notifications. A
 * notification opens the exact child+section it concerns
 * (familyNotificationTarget deep links).
 *
 * Data honesty: my_portal_page (migration 20261226200000) is the
 * source -- a portal link grants no membership, so a pure family
 * account reaches this page through my_portal_links discovery in
 * the route gate, not through an organization membership. Until
 * the migration is applied live (or while no portal link exists
 * for a member account), the page falls back to the existing
 * permission-filtered reads (self-record-api) and shows only rows
 * they actually return; with neither source it says so instead of
 * inventing a child. A suspended link and a disabled module are
 * their own honest states, never empty data dressed as real.
 */
export function FamilyHome({
  orgId,
  membershipId,
  requestedStudentId,
  tab,
}: {
  orgId: string;
  /** Null for a pure portal account (no organization membership). */
  membershipId: string | null;
  requestedStudentId: string | null;
  tab: FamilySection;
}) {
  const { t } = useTranslation();
  const perms = useOrgPerms(orgId);
  const rpc = useQuery(familyHomeOptions(orgId));
  const rpcUnavailable = rpc.isError && isFamilyUnavailable(rpc.error);
  // Fallback reads need a membership; a portal-only account has
  // none, so its only source is the portal page itself.
  const canFallback = membershipId !== null && (rpcUnavailable || rpc.data === null);
  const identity = useQuery({
    ...selfIdentityOptions(orgId, membershipId ?? ""),
    enabled: canFallback,
  });
  const studentIds = selfStudentIds(identity.data);
  const cards = useQuery({
    ...selfStudentCardsOptions(orgId, studentIds),
    enabled: canFallback && studentIds.length > 0,
  });
  const [simple, setSimple] = useState<boolean>(() => loadFamilySimple());

  const toggleSimple = (next: boolean) => {
    setSimple(next);
    saveFamilySimple(next);
  };

  if (rpc.isLoading || perms.loading) return <LoadingState variant="page" />;
  if (rpc.isError && !rpcUnavailable)
    return <ErrorState title={t("family.loadError")} onRetry={() => void rpc.refetch()} />;

  let home: FamilyHomeData | null = rpc.data ?? null;
  let notificationsFromRpc = true;
  if (home && home.linkStatus === "suspended") {
    return (
      <FamilyFrame simple={simple} onToggleSimple={toggleSimple} title={t("family.childrenTitle")}>
        <EmptyState
          title={t("family.suspendedTitle")}
          hint={t("family.suspendedHint")}
          icon={HeartHandshake}
        />
      </FamilyFrame>
    );
  }
  if (!home || home.children.length === 0) {
    if (canFallback && (identity.isLoading || cards.isLoading))
      return <LoadingState variant="page" />;
    if (canFallback && identity.isError)
      return <ErrorState title={t("family.loadError")} onRetry={() => void identity.refetch()} />;
    const kind = canFallback ? selfKind(identity.data) : "unlinked";
    const children = canFallback ? (cards.data ?? []).map(cardToChild) : [];
    if ((kind === "student" || kind === "guardian") && children.length > 0) {
      notificationsFromRpc = false;
      home = {
        kind,
        organizationId: orgId,
        organizationName: "",
        organizationNameEn: null,
        today: null,
        linkStatus: "active",
        features: {
          attendance: true,
          grades: true,
          timetable: true,
          finance: true,
          notifications: true,
        },
        children,
        notifications: [],
      };
    } else if (!home) {
      // Neither source can show a record: distinguish "not enabled
      // yet" (portal RPC not deployed and no readable link) from a
      // plain unlinked account, and offer the invitation path.
      const role = classifyMemberRole(perms.rows);
      return (
        <FamilyFrame
          simple={simple}
          onToggleSimple={toggleSimple}
          title={t("family.childrenTitle")}
        >
          <EmptyState
            title={t(
              rpcUnavailable && role === "family"
                ? "family.unavailableTitle"
                : "roleHome.notLinkedTitle",
            )}
            hint={
              rpcUnavailable && role === "family"
                ? t("family.unavailableHint")
                : t("roleHome.notLinkedHint")
            }
            icon={HeartHandshake}
            action={
              <Button asChild className="min-h-14 text-lg">
                <Link to="/join">{t("family.haveCode")}</Link>
              </Button>
            }
          />
        </FamilyFrame>
      );
    }
  }

  const title = home.kind === "student" ? t("family.myPageTitle") : t("family.childrenTitle");
  const hint = home.kind === "student" ? t("family.myPageHint") : t("family.childrenHint");
  const view = chooseFamilyView(home.children, requestedStudentId);
  const canNotifications = hasPerm(perms.rows, ORG_PERMS.notificationsView);

  return (
    <FamilyFrame simple={simple} onToggleSimple={toggleSimple} title={title} hint={hint}>
      {view.mode === "unlinked" ? (
        <EmptyState title={t("roleHome.notLinkedTitle")} hint={t("roleHome.notLinkedHint")} />
      ) : view.mode === "list" || view.mode === "not-found" ? (
        <div className="space-y-4">
          {view.mode === "not-found" ? (
            <EmptyState title={t("family.notFoundTitle")} hint={t("family.notFoundHint")} />
          ) : null}
          <ul className={cn("grid gap-4", simple ? "" : "sm:grid-cols-2")}>
            {view.children.map((summary) => {
              const child = home.children.find((c) => c.studentId === summary.studentId);
              return child ? (
                <li key={child.studentId}>
                  <ChildCard child={child} simple={simple} />
                </li>
              ) : null;
            })}
          </ul>
        </div>
      ) : (
        <ChildDetail
          orgId={orgId}
          features={home.features}
          notifications={home.notifications}
          child={
            home.children.find((c) => c.studentId === view.child.studentId) ?? home.children[0]!
          }
          tab={tab}
          simple={simple}
          showBack={home.children.length > 1}
          notificationsFromRpc={notificationsFromRpc}
          canNotifications={canNotifications}
          today={home.today}
        />
      )}
    </FamilyFrame>
  );
}

function FamilyFrame({
  simple,
  onToggleSimple,
  title,
  hint,
  children,
}: {
  simple: boolean;
  onToggleSimple: (next: boolean) => void;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className={cn("space-y-5", simple && "text-lg leading-8")}>
      <section className="notebook-surface ledger-margin p-6">
        <div className="flex flex-wrap items-start gap-4">
          <span
            className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-chip-green text-primary"
            aria-hidden
          >
            <HeartHandshake className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className={cn("font-bold leading-7", simple ? "text-2xl" : "text-xl")}>{title}</h2>
            {hint ? <p className="mt-1 leading-7 text-muted-foreground">{hint}</p> : null}
          </div>
          <div className="flex items-center gap-3">
            <label htmlFor="family-simple" className="text-sm font-bold leading-5">
              {t("family.simpleMode")}
              <span className="block font-normal text-muted-foreground">
                {simple ? t("family.simpleOn") : t("family.simpleOff")}
              </span>
            </label>
            <Switch
              id="family-simple"
              checked={simple}
              onCheckedChange={onToggleSimple}
              aria-describedby="family-simple-hint"
            />
          </div>
        </div>
        <p id="family-simple-hint" className="mt-2 text-sm leading-6 text-muted-foreground">
          {t("family.simpleModeHint")}
        </p>
      </section>
      {children}
    </div>
  );
}

function childName(child: FamilyChild, lang: string): string {
  return stripBidiControls(lang === "en" && child.nameEn ? child.nameEn : child.name);
}

function ChildCard({ child, simple }: { child: FamilyChild; simple: boolean }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <Link
      to="/org/family/$studentId"
      params={{ studentId: child.studentId }}
      search={{ tab: "attendance" }}
      className={cn(
        "notebook-surface ledger-margin flex items-center gap-4 p-6 transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        simple ? "min-h-28" : "min-h-24",
      )}
    >
      <span
        className="grid size-14 shrink-0 place-items-center rounded-full bg-chip-green text-xl font-bold text-chip-green-foreground"
        aria-hidden
      >
        {childName(child, lang).slice(0, 1)}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block font-bold leading-7", simple ? "text-2xl" : "text-lg")}>
          {childName(child, lang)}
        </span>
        <span className="mt-0.5 block leading-6 text-muted-foreground">
          {child.sectionName
            ? t("family.sectionLabel", { name: stripBidiControls(child.sectionName) })
            : t("family.noSection")}
        </span>
        <span className="mt-1 block font-semibold leading-6">{t(attendanceTodayKey(child))}</span>
      </span>
      <ChevronLeft className="size-6 shrink-0 rtl:-scale-x-100" aria-hidden />
    </Link>
  );
}

function attendanceTodayKey(child: FamilyChild): string {
  switch (child.attendanceToday.status) {
    case "present":
      return "family.attendancePresent";
    case "absent":
      return "family.attendanceAbsent";
    case "late":
      return "family.attendanceLate";
    case "excused":
      return "family.attendanceExcused";
    default:
      return "family.attendanceNotRecorded";
  }
}

function ChildDetail({
  orgId,
  child,
  tab,
  simple,
  showBack,
  notificationsFromRpc,
  canNotifications,
  features,
  notifications,
  today,
}: {
  orgId: string;
  child: FamilyChild;
  features: FamilyHomeData["features"];
  notifications: FamilyNotification[];
  tab: FamilySection;
  simple: boolean;
  showBack: boolean;
  notificationsFromRpc: boolean;
  canNotifications: boolean;
  today: string | null;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <div className="space-y-4">
      {showBack ? (
        <Button asChild variant="outline" className={cn(simple ? "min-h-14 text-lg" : "min-h-11")}>
          <Link to="/org/family">{t("family.backToChildren")}</Link>
        </Button>
      ) : null}
      <section className="notebook-surface ledger-margin p-6">
        <h3 className={cn("font-bold leading-7", simple ? "text-2xl" : "text-xl")}>
          {childName(child, lang)}
        </h3>
        <p className="mt-0.5 leading-6 text-muted-foreground">
          {child.sectionName
            ? t("family.sectionLabel", { name: stripBidiControls(child.sectionName) })
            : t("family.noSection")}
        </p>
        <nav
          aria-label={childName(child, lang)}
          className={cn(
            "mt-5 grid gap-3",
            simple ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 lg:grid-cols-5",
          )}
        >
          {FAMILY_SECTIONS.map((section) => {
            const Icon = SECTION_ICONS[section];
            const active = section === tab;
            return (
              <Button
                key={section}
                asChild
                variant={active ? "default" : "outline"}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "justify-start gap-3 whitespace-normal text-start",
                  simple ? "min-h-16 px-5 text-lg" : "min-h-14 px-4",
                )}
              >
                <Link
                  to="/org/family/$studentId"
                  params={{ studentId: child.studentId }}
                  search={{ tab: section }}
                >
                  <Icon className={simple ? "size-6" : "size-5"} aria-hidden />
                  {t(SECTION_LABEL[section])}
                </Link>
              </Button>
            );
          })}
        </nav>
      </section>
      <section className="notebook-surface p-6" aria-label={t(SECTION_LABEL[tab])}>
        <SectionBody
          orgId={orgId}
          child={child}
          features={features}
          notifications={notifications}
          tab={tab}
          simple={simple}
          notificationsFromRpc={notificationsFromRpc}
          canNotifications={canNotifications}
          today={today}
        />
      </section>
    </div>
  );
}

function SectionBody({
  orgId,
  child,
  tab,
  simple,
  notificationsFromRpc,
  canNotifications,
  features,
  notifications,
  today,
}: {
  orgId: string;
  child: FamilyChild;
  features: FamilyHomeData["features"];
  notifications: FamilyNotification[];
  tab: FamilySection;
  simple: boolean;
  notificationsFromRpc: boolean;
  canNotifications: boolean;
  today: string | null;
}) {
  const { t } = useTranslation();
  const line = cn("leading-7", simple && "text-lg");

  const moduleEnabled =
    tab === "attendance"
      ? features.attendance
      : tab === "results"
        ? features.grades
        : tab === "timetable"
          ? features.timetable
          : tab === "fees"
            ? features.finance
            : features.notifications;
  if (!moduleEnabled) return <p className={line}>{t("family.moduleDisabled")}</p>;

  if (tab === "attendance") {
    const a = child.attendanceToday;
    return (
      <div className="space-y-2">
        <p className={cn(line, "font-bold", simple && "text-2xl")}>
          {t(attendanceTodayKey(child))}
        </p>
        <p className={cn(line, "text-muted-foreground")}>
          {t("family.attendanceCounts", {
            present: a.present,
            absent: a.absent,
            late: a.late,
            excused: a.excused,
          })}
        </p>
      </div>
    );
  }
  if (tab === "results") return <FamilyResults child={child} simple={simple} />;
  if (tab === "timetable") {
    if (child.lessonsToday.length === 0)
      return <p className={line}>{t("family.noLessonsToday")}</p>;
    return (
      <ol className="divide-y">
        {child.lessonsToday.map((lesson) => (
          <li key={lesson.id} className={cn(line, "flex flex-wrap gap-x-3 py-3")}>
            <span className="font-bold">{t("family.periodLabel", { period: lesson.period })}</span>
            {lesson.subjectName ? <span>{stripBidiControls(lesson.subjectName)}</span> : null}
            {lesson.startsAt ? (
              <span className="text-muted-foreground tabular-nums" dir="ltr">
                {lesson.startsAt.slice(0, 5)}
                {lesson.endsAt ? `–${lesson.endsAt.slice(0, 5)}` : ""}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    );
  }
  if (tab === "fees") return <FamilyFees child={child} simple={simple} today={today} />;
  return (
    <FamilyNotifications
      orgId={orgId}
      child={child}
      pageNotifications={notifications}
      simple={simple}
      fromRpc={notificationsFromRpc}
      canView={canNotifications}
    />
  );
}

const familyCard =
  "rounded-[18px] border border-border-green bg-card p-4 shadow-[var(--shadow-card)]";

/**
 * Results as pictured (SPEC §5/§8.7): student card, one pastel
 * subject card per result with a green progress bar and navy
 * score, then a total/average medal card. Display only — every
 * number is the row's own score/maxScore. No «منشورة» stamp: a
 * family result row carries no published field to stamp from, so
 * the section title alone says these are the published results.
 */
function FamilyResults({ child, simple }: { child: FamilyChild; simple: boolean }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const number = new Intl.NumberFormat(lang === "en" ? "en-GB" : "ar-SD-u-nu-latn", {
    maximumFractionDigits: 2,
  });
  if (child.results.length === 0)
    return <p className={cn("leading-7", simple && "text-lg")}>{t("family.noResultsYet")}</p>;

  const scored = child.results.filter(
    (result) => result.score !== null && result.maxScore !== null && result.maxScore > 0,
  );
  const percents = scored.map((result) => (result.score! / result.maxScore!) * 100);
  const average =
    percents.length === 0
      ? null
      : Math.round((percents.reduce((sum, value) => sum + value, 0) / percents.length) * 100) / 100;
  const band = gradeBand(average);
  const gradeName = lang === "en" && child.gradeNameEn ? child.gradeNameEn : child.gradeName;

  return (
    <div className="space-y-4">
      <div className={cn(familyCard, "ledger-margin flex flex-wrap items-center gap-4 p-5")}>
        <span
          className={cn(
            "grid size-14 shrink-0 place-items-center rounded-full text-xl font-bold",
            pastelClass(pastelFor(child.studentId)),
          )}
          aria-hidden
        >
          {childName(child, lang).slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <SudanFlag />
            <span
              className={cn(
                "font-display font-extrabold leading-7 text-ink-navy",
                simple ? "text-2xl" : "text-xl",
              )}
            >
              {t("family.sectionResults")}
            </span>
          </p>
          <Squiggle className="mt-1" />
          <p className={cn("mt-1 font-bold leading-7", simple && "text-lg")}>
            {childName(child, lang)}
          </p>
          <p className="mt-1 flex flex-wrap gap-2">
            <StatusChip tone="blue">
              {child.sectionName
                ? t("family.sectionLabel", { name: stripBidiControls(child.sectionName) })
                : t("family.noSection")}
            </StatusChip>
            {gradeName ? <StatusChip tone="sand">{stripBidiControls(gradeName)}</StatusChip> : null}
            <StatusChip tone="green">
              {t("family.resultsCount", { count: child.results.length })}
            </StatusChip>
          </p>
        </div>
      </div>

      <ul className={cn("grid gap-3", simple ? "" : "sm:grid-cols-2")}>
        {child.results.map((result) => {
          const subject =
            lang === "en" && result.subjectNameEn ? result.subjectNameEn : result.subjectName;
          const percent =
            result.score !== null && result.maxScore !== null && result.maxScore > 0
              ? (result.score / result.maxScore) * 100
              : null;
          return (
            <li key={result.assessmentId} className={familyCard}>
              <div className="flex items-start gap-3">
                <PastelIcon icon={BookOpen} tone={pastelFor(subject ?? result.assessmentId)} />
                <div className="min-w-0 flex-1">
                  <p className={cn("font-bold leading-6", simple && "text-lg")}>
                    {stripBidiControls(result.title)}
                  </p>
                  {subject ? (
                    <p className="leading-6 text-muted-foreground">{stripBidiControls(subject)}</p>
                  ) : null}
                  {result.date ? (
                    <p className="text-sm leading-6 text-muted-foreground">
                      {fmtDate(`${result.date}T00:00:00`, lang)}
                    </p>
                  ) : null}
                </div>
                {result.score !== null && result.maxScore !== null ? (
                  <p className="shrink-0 text-end">
                    <span className="block font-display text-2xl font-extrabold leading-8 tabular-nums text-ink-navy">
                      {number.format(result.score)}
                      <span className="text-base font-bold text-muted-foreground">
                        {" / "}
                        {number.format(result.maxScore)}
                      </span>
                    </span>
                    {percent !== null ? (
                      <span className="block text-sm font-semibold tabular-nums text-primary">
                        {fmtPercent(percent, lang)}
                      </span>
                    ) : null}
                  </p>
                ) : null}
              </div>
              {percent !== null ? (
                <Progress
                  value={percent}
                  tone={percent >= 50 ? "success" : "destructive"}
                  size="lg"
                  className="mt-3"
                  aria-label={stripBidiControls(result.title)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>

      {average !== null ? (
        <div
          className={cn(
            familyCard,
            "flex flex-wrap items-center gap-4 border-chip-amber-foreground/40 bg-chip-amber p-5",
          )}
        >
          <span
            className="grid size-14 shrink-0 place-items-center rounded-full bg-card text-brass"
            aria-hidden
          >
            <Medal className="size-7" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold leading-6 text-chip-amber-foreground">
              {t("family.average")}
            </p>
            <p className="font-display text-3xl font-extrabold leading-9 tabular-nums text-ink-navy">
              {fmtPercent(average, lang)}
            </p>
            {scored.length === child.results.length ? (
              <p className="leading-6 tabular-nums text-muted-foreground">
                {t("family.totalScore", {
                  score: number.format(scored.reduce((sum, result) => sum + result.score!, 0)),
                  max: number.format(scored.reduce((sum, result) => sum + result.maxScore!, 0)),
                })}
              </p>
            ) : null}
          </div>
          {band ? (
            <StatusChip tone={band === "fail" ? "rose" : "amber"}>
              {t(`grades.bands.${band}`)}
            </StatusChip>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Overdue is derived from the invoice's own due date and balance. */
function invoiceOverdue(invoice: FamilyInvoice, today: string): boolean {
  return (
    (invoice.status === "issued" || invoice.status === "partially_paid") &&
    invoice.balance > 0 &&
    invoice.dueDate !== null &&
    invoice.dueDate.slice(0, 10) < today
  );
}

/**
 * Fees as pictured (SPEC §5/§8.15): pastel KPI triple
 * (due/paid/remaining), one card per invoice with a tilted
 * paid/overdue stamp, an overdue alert and an inquiry note.
 * Display only. No receipt button: family data carries no
 * payment/receipt row to open. The fallback source has no
 * invoice rows, so it shows the real outstanding KPI alone
 * instead of inventing a due/paid split.
 */
function FamilyFees({
  child,
  simple,
  today,
}: {
  child: FamilyChild;
  simple: boolean;
  today: string | null;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const money = new Intl.NumberFormat(lang === "en" ? "en-GB" : "ar-SD-u-nu-latn", {
    maximumFractionDigits: 2,
  });
  const fees = child.fees;
  if (fees.invoiceCount === 0)
    return <p className={cn("leading-7", simple && "text-lg")}>{t("family.noInvoicesYet")}</p>;

  const currency = fees.currency ?? fees.invoices[0]?.currency ?? "";
  const todayIso = today ?? new Date().toISOString().slice(0, 10);
  const overdueCount = fees.invoices.filter((invoice) => invoiceOverdue(invoice, todayIso)).length;
  const amount = (value: number) => money.format(value);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SudanFlag />
        <span
          className={cn(
            "font-display font-extrabold leading-7 text-ink-navy",
            simple ? "text-2xl" : "text-xl",
          )}
        >
          {childName(child, lang)}
        </span>
        <StatusChip tone="sand">
          {t("family.invoicesCount", { count: fees.invoiceCount })}
        </StatusChip>
        {fees.nextDueDate ? (
          <StatusChip tone="blue" icon={CalendarDays}>
            {t("family.nextDue", { date: fmtDate(`${fees.nextDueDate}T00:00:00`, lang) })}
          </StatusChip>
        ) : null}
      </div>

      {fees.invoices.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <KpiCard
            label={t("family.feesDueTotal")}
            value={amount(fees.invoices.reduce((sum, invoice) => sum + invoice.total, 0))}
            hint={currency}
            icon={Wallet}
            tone="muted"
            locale={lang}
          />
          <KpiCard
            label={t("family.feesPaidTotal")}
            value={amount(fees.invoices.reduce((sum, invoice) => sum + invoice.paidTotal, 0))}
            hint={currency}
            icon={CircleCheck}
            tone="success"
            locale={lang}
          />
          <KpiCard
            label={t("family.feesRemaining")}
            value={amount(fees.outstanding)}
            hint={currency}
            icon={fees.outstanding > 0 ? TriangleAlert : CircleCheck}
            tone={fees.outstanding > 0 ? "destructive" : "success"}
            locale={lang}
          />
        </div>
      ) : (
        <KpiCard
          label={t("family.feesRemaining")}
          value={amount(fees.outstanding)}
          hint={currency}
          icon={fees.outstanding > 0 ? TriangleAlert : CircleCheck}
          tone={fees.outstanding > 0 ? "destructive" : "success"}
          locale={lang}
        />
      )}

      {overdueCount > 0 ? (
        <p
          role="alert"
          className={cn(
            familyCard,
            "flex items-center gap-3 border-stamp/40 bg-chip-rose font-semibold leading-7 text-chip-rose-foreground",
            simple && "text-lg",
          )}
        >
          <TriangleAlert className="size-6 shrink-0" aria-hidden />
          {t("family.invoicesOverdue", { count: overdueCount })}
        </p>
      ) : null}
      {fees.outstanding <= 0 ? (
        <p
          className={cn(
            familyCard,
            "flex items-center gap-3 bg-chip-green font-bold leading-7 text-chip-green-foreground",
            simple && "text-lg",
          )}
        >
          <CircleCheck className="size-6 shrink-0" aria-hidden />
          {t("family.feesSettled")}
        </p>
      ) : null}

      {fees.invoices.length > 0 ? (
        <ul className={cn("grid gap-3", simple ? "" : "sm:grid-cols-2")}>
          {fees.invoices.map((invoice) => {
            const overdue = invoiceOverdue(invoice, todayIso);
            const invoiceCurrency = invoice.currency ?? currency;
            return (
              <li key={invoice.id} className={familyCard}>
                <div className="flex items-start gap-3">
                  <PastelIcon icon={Receipt} tone={pastelFor(invoice.id)} />
                  <div className="min-w-0 flex-1">
                    <p className={cn("font-bold leading-6", simple && "text-lg")}>
                      {invoice.invoiceNumber ? (
                        <span dir="ltr">
                          {t("family.invoiceLabel", { number: invoice.invoiceNumber })}
                        </span>
                      ) : (
                        t("family.sectionFees")
                      )}
                    </p>
                    <p className="leading-6 tabular-nums text-muted-foreground">
                      {t("family.invoiceTotal", {
                        amount: amount(invoice.total),
                        currency: invoiceCurrency,
                      })}
                      {" · "}
                      {t("family.invoicePaid", {
                        amount: amount(invoice.paidTotal),
                        currency: invoiceCurrency,
                      })}
                    </p>
                    <p className="font-display text-xl font-extrabold leading-7 tabular-nums text-ink-navy">
                      {t("family.feesOutstanding", {
                        amount: amount(invoice.balance),
                        currency: invoiceCurrency,
                      })}
                    </p>
                    {invoice.dueDate ? (
                      <p className="flex items-center gap-1.5 text-sm leading-6 text-muted-foreground">
                        <CalendarDays className="size-4 shrink-0" aria-hidden />
                        {t("family.dueDate", {
                          date: fmtDate(`${invoice.dueDate.slice(0, 10)}T00:00:00`, lang),
                        })}
                      </p>
                    ) : null}
                  </div>
                  {invoice.status === "paid" ? (
                    <TiltBadge>{t("family.stampPaid")}</TiltBadge>
                  ) : overdue ? (
                    <TiltBadge tone="red">{t("family.stampOverdue")}</TiltBadge>
                  ) : invoice.status === "issued" || invoice.status === "partially_paid" ? (
                    <StatusChip tone={invoice.status === "partially_paid" ? "amber" : "blue"}>
                      {t(`finance.invoiceStatus.${invoice.status}`)}
                    </StatusChip>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      <p className={cn("leading-7 text-muted-foreground", simple && "text-lg")}>
        {t("family.feesInquiry")}
      </p>
    </div>
  );
}

function FamilyNotifications({
  orgId,
  child,
  simple,
  fromRpc,
  canView,
  pageNotifications,
}: {
  orgId: string;
  child: FamilyChild;
  pageNotifications: FamilyNotification[];
  simple: boolean;
  fromRpc: boolean;
  canView: boolean;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const navigate = useNavigate();
  const fallback = useQuery({
    ...notificationsOptions(orgId, "all", 50),
    enabled: !fromRpc && canView,
  });

  if (!fromRpc && !canView)
    return (
      <div>
        <p className="font-bold leading-7">{t("roleHome.unavailableTitle")}</p>
        <p className="leading-7 text-muted-foreground">{t("roleHome.unavailableHint")}</p>
      </div>
    );
  if (!fromRpc && fallback.isLoading)
    return (
      <p role="status" className="leading-7 text-muted-foreground">
        {t("common.loading")}
      </p>
    );
  if (!fromRpc && fallback.isError)
    return <ErrorState title={t("family.loadError")} onRetry={() => void fallback.refetch()} />;

  // Fallback rows are the member's notifications, not yet
  // child-scoped by the server: keep this child's own and the
  // unscoped ones, never a sibling's.
  const rows: (FamilyNotification & { entityType: string | null; entityId: string | null })[] =
    fromRpc
      ? pageNotifications.map((n) => ({ ...n }))
      : (fallback.data ?? [])
          .filter(
            (n) =>
              n.entity_type !== "student" ||
              n.entity_id === child.studentId ||
              (n.link_path ?? "").includes(child.studentId),
          )
          .map((n) => ({
            id: n.id,
            kind: n.kind,
            titleAr: n.title_ar,
            titleEn: n.title_en,
            bodyAr: n.body_ar,
            bodyEn: n.body_en,
            entityType: n.entity_type,
            entityId: n.entity_id,
            createdAt: n.created_at,
          }));
  if (rows.length === 0) return <p className="leading-7">{t("family.noNotifications")}</p>;

  return (
    <ul className="divide-y">
      {rows.map((n) => {
        const target = familyNotificationTarget({
          kind: n.kind,
          entity_type: n.entityType,
          entity_id: n.entityId,
          link_path: null,
        });
        const title = stripBidiControls(lang === "en" ? n.titleEn : n.titleAr);
        const body = lang === "en" ? n.bodyEn : n.bodyAr;
        return (
          <li key={n.id}>
            <button
              type="button"
              disabled={!target}
              onClick={() => {
                const parsed = target ? parseFamilyDeepLink(target) : null;
                if (parsed?.studentId)
                  void navigate({
                    to: "/org/family/$studentId",
                    params: { studentId: parsed.studentId },
                    search: { tab: parsed.tab },
                  });
                else if (parsed) void navigate({ to: "/org/family", search: { tab: parsed.tab } });
              }}
              className={cn(
                "flex w-full items-start gap-3 py-4 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
                simple ? "min-h-16" : "min-h-14",
              )}
              aria-label={`${t("family.openNotification")}: ${title}`}
            >
              <Bell className="mt-1 size-5 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-bold leading-7">{title}</span>
                {body ? (
                  <span className="block leading-7 text-muted-foreground">
                    {stripBidiControls(body)}
                  </span>
                ) : null}
                <span className="block text-sm leading-6 text-muted-foreground">
                  {fmtDate(n.createdAt, lang, true)}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Award, Bell, CalendarDays, ClipboardCheck, HeartHandshake, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, SectionSkeleton } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import type { FamilyChild } from "@/lib/family";
import { familyHomeOptions, isFamilyUnavailable } from "@/lib/family-api";
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { fmtDate, usePrefs } from "@/lib/prefs";
import { classifyMemberRole } from "@/lib/role-nav";
import { selfKind, selfStudentIds } from "@/lib/self-record";
import {
  selfIdentityOptions,
  selfStudentCardsOptions,
  type SelfStudentCard,
} from "@/lib/self-record-api";
import { useOrgPerms } from "@/lib/session";

/**
 * «لي» for a student, «أبنائي» for a guardian: today's timetable,
 * attendance, latest published results and fees for the member's own
 * record (or linked children) from the existing APIs only.
 *
 * Honest states, by design: a member whose account is not linked to
 * a readable student/guardian record sees exactly that, with the
 * next step (ask the school office to link and enable), and never
 * another student's data. Each card distinguishes "not enabled for
 * your account yet" (no view permission) from genuinely empty
 * (no lessons today, no published results, no invoices). Staff and
 * admin members without a self/child link see nothing here -- their
 * daily shortcuts carry their home. One primary action at most.
 */
export function MyDaySection({ orgId, membershipId }: { orgId: string; membershipId: string }) {
  const { t } = useTranslation();
  const perms = useOrgPerms(orgId);
  const role = classifyMemberRole(perms.rows);
  const permsReady = !perms.loading && !perms.error;
  // One portal RPC instead of 8-11 table reads: the family shape
  // asks my_portal_page first; staff ask it only once the identity
  // chain proves a student/guardian link (a teacher who is also a
  // parent), so ordinary staff never pay for it. The old card reads
  // remain the honest fallback when the portal RPC is not deployed
  // yet or no portal link exists for this member.
  const identity = useQuery({
    ...selfIdentityOptions(orgId, membershipId),
    enabled: permsReady && role !== "family",
  });
  const identityKind = selfKind(identity.data);
  const portal = useQuery({
    ...familyHomeOptions(orgId),
    enabled:
      permsReady &&
      (role === "family" || identityKind === "student" || identityKind === "guardian"),
  });
  const portalUnavailable = portal.isError && isFamilyUnavailable(portal.error);
  const portalChildren =
    portal.data && portal.data.linkStatus === "active" ? portal.data.children : [];
  const usePortal = portalChildren.length > 0;
  const needFallback =
    permsReady &&
    !portal.isLoading &&
    (portalUnavailable || portal.data === null || portalChildren.length === 0) &&
    !(portal.data && portal.data.linkStatus === "suspended");
  const fallbackIdentity = useQuery({
    ...selfIdentityOptions(orgId, membershipId),
    enabled: needFallback && role === "family",
  });
  const effectiveIdentity = role === "family" ? fallbackIdentity : identity;
  const kind = usePortal
    ? portal.data?.kind === "guardian"
      ? "guardian"
      : "student"
    : selfKind(effectiveIdentity.data);
  const studentIds = selfStudentIds(effectiveIdentity.data);
  const cards = useQuery({
    ...selfStudentCardsOptions(orgId, studentIds),
    enabled: needFallback && studentIds.length > 0,
  });

  const waiting =
    perms.loading ||
    (role !== "family" && identity.isLoading) ||
    portal.isLoading ||
    (needFallback && role === "family" && fallbackIdentity.isLoading);
  if (waiting) {
    return (
      <section aria-label={t("roleHome.myTitle")}>
        <SectionSkeleton label={t("common.loading")} />
      </section>
    );
  }
  if (portal.isError && !portalUnavailable && role === "family") {
    return <ErrorState title={t("roleHome.loadError")} onRetry={() => void portal.refetch()} />;
  }
  if (effectiveIdentity.isError && needFallback) {
    return (
      <ErrorState
        title={t("roleHome.loadError")}
        onRetry={() => void effectiveIdentity.refetch()}
      />
    );
  }
  // Staff/admin home is their daily shortcuts, unless they are also
  // a linked student/guardian (a teacher who is a parent here).
  if (!usePortal && (kind === "staff" || (kind === "unlinked" && role !== "family"))) return null;

  const title = kind === "guardian" ? t("roleHome.childrenTitle") : t("roleHome.myTitle");
  const hint = kind === "guardian" ? t("roleHome.childrenHint") : t("roleHome.myHint");
  const canNotifications = usePortal
    ? Boolean(portal.data?.features.notifications)
    : hasPerm(perms.rows, ORG_PERMS.notificationsView);
  const can = usePortal
    ? {
        timetable: Boolean(portal.data?.features.timetable),
        attendance: Boolean(portal.data?.features.attendance),
        grades: Boolean(portal.data?.features.grades),
        fees: Boolean(portal.data?.features.finance),
      }
    : {
        timetable: hasPerm(perms.rows, ORG_PERMS.timetableView),
        attendance: hasPerm(perms.rows, ORG_PERMS.attendanceView),
        grades: hasPerm(perms.rows, ORG_PERMS.gradesView),
        fees: hasPerm(perms.rows, ORG_PERMS.financeView),
      };
  const viewCards: SelfStudentCard[] = usePortal
    ? portalChildren.map(portalChildToCard)
    : (cards.data ?? []);

  return (
    <section aria-label={title} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-chip-green text-primary"
          aria-hidden
        >
          <HeartHandshake className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-bold leading-6">{title}</h2>
          <p className="text-sm leading-6 text-muted-foreground">{hint}</p>
        </div>
        <span className="ms-auto flex flex-wrap gap-2">
          <Button asChild className="min-h-14 px-5 text-base">
            <Link to="/org/family">
              <HeartHandshake className="size-5" aria-hidden />
              {t(kind === "student" ? "family.openMyPage" : "family.openFamily")}
            </Link>
          </Button>
          {canNotifications ? (
            <Button asChild variant="outline" className="min-h-14 px-5 text-base">
              <Link to="/org/notifications">
                <Bell className="size-5" aria-hidden />
                {t("roleHome.openNotifications")}
              </Link>
            </Button>
          ) : null}
        </span>
      </div>

      {portal.data?.linkStatus === "suspended" ? (
        <EmptyState title={t("family.suspendedTitle")} hint={t("family.suspendedHint")} />
      ) : kind === "unlinked" ? (
        <EmptyState title={t("roleHome.notLinkedTitle")} hint={t("roleHome.notLinkedHint")} />
      ) : !usePortal && cards.isLoading ? (
        <SectionSkeleton label={t("common.loading")} />
      ) : !usePortal && cards.isError ? (
        <ErrorState title={t("roleHome.loadError")} onRetry={() => void cards.refetch()} />
      ) : viewCards.length === 0 ? (
        // Linked ids exist but no student row could be read back:
        // say the same honest thing as not-linked, never guess.
        <EmptyState title={t("roleHome.notLinkedTitle")} hint={t("roleHome.notLinkedHint")} />
      ) : (
        viewCards.map((card) => <StudentCard key={card.studentId} card={card} can={can} />)
      )}
    </section>
  );
}

/** Portal child (one RPC) in the card shape this section renders. */
function portalChildToCard(child: FamilyChild): SelfStudentCard {
  const today = child.attendanceToday;
  return {
    studentId: child.studentId,
    name: child.name,
    nameEn: child.nameEn,
    sectionName: child.sectionName,
    lessonsToday: child.lessonsToday.map((lesson) => ({
      id: lesson.id,
      period: lesson.period,
      subjectId: "",
      subjectName: lesson.subjectName,
      startsAt: lesson.startsAt,
      endsAt: lesson.endsAt,
    })),
    attendance: {
      present: today.present,
      absent: today.absent,
      late: today.late,
      excused: today.excused,
      total: today.present + today.absent + today.late + today.excused,
    },
    attendanceToday: { date: today.date ?? "", status: today.status },
    results: child.results.flatMap((result) =>
      result.score === null || result.maxScore === null
        ? []
        : [
            {
              assessmentId: result.assessmentId,
              title: result.title,
              score: result.score,
              maxScore: result.maxScore,
              date: result.date ?? "",
            },
          ],
    ),
    fees: {
      invoiceCount: child.fees.invoiceCount,
      outstanding: child.fees.outstanding,
      currency: child.fees.currency,
      nextDueDate: child.fees.nextDueDate,
    },
  };
}

function StudentCard({
  card,
  can,
}: {
  card: SelfStudentCard;
  can: { timetable: boolean; attendance: boolean; grades: boolean; fees: boolean };
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const name = lang === "en" && card.nameEn ? card.nameEn : card.name;
  // Project digit convention: Latin digits in Arabic (ar-SD-u-nu-latn).
  const money = new Intl.NumberFormat(lang === "en" ? "en-GB" : "ar-SD-u-nu-latn", {
    maximumFractionDigits: 2,
  });
  const date = (value: string) => fmtDate(`${value}T00:00:00`, lang);

  return (
    <article className="notebook-surface ledger-margin p-6">
      <h3 className="text-base font-bold leading-6">{name || t("roleHome.myTitle")}</h3>
      <p className="mt-0.5 text-sm leading-6 text-muted-foreground">
        {card.sectionName
          ? t("roleHome.sectionLabel", { name: card.sectionName })
          : t("roleHome.noSection")}
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <CardPart
          icon={<CalendarDays className="size-4" aria-hidden />}
          title={t("roleHome.todayTimetable")}
        >
          {!can.timetable ? (
            <Unavailable />
          ) : card.lessonsToday.length === 0 ? (
            <p>{t("roleHome.noLessonsToday")}</p>
          ) : (
            <ul className="space-y-1.5">
              {card.lessonsToday.map((lesson) => (
                <li key={lesson.id} className="flex flex-wrap gap-x-2">
                  <span className="font-semibold">
                    {t("roleHome.periodLabel", { period: lesson.period })}
                  </span>
                  {lesson.subjectName ? <span>{lesson.subjectName}</span> : null}
                  {lesson.startsAt ? (
                    <span className="text-muted-foreground" dir="ltr">
                      {lesson.startsAt.slice(0, 5)}
                      {lesson.endsAt ? `–${lesson.endsAt.slice(0, 5)}` : ""}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardPart>
        <CardPart
          icon={<ClipboardCheck className="size-4" aria-hidden />}
          title={t("roleHome.attendanceTitle")}
        >
          {!can.attendance ? (
            <Unavailable />
          ) : card.attendance.total === 0 ? (
            <p>{t("roleHome.noAttendanceYet")}</p>
          ) : (
            <p>
              {t("roleHome.attendanceCounts", {
                present: card.attendance.present,
                absent: card.attendance.absent,
                late: card.attendance.late,
                excused: card.attendance.excused,
              })}
            </p>
          )}
        </CardPart>
        <CardPart
          icon={<Award className="size-4" aria-hidden />}
          title={t("roleHome.resultsTitle")}
        >
          {!can.grades ? (
            <Unavailable />
          ) : card.results.length === 0 ? (
            <p>{t("roleHome.noResultsYet")}</p>
          ) : (
            <ul className="space-y-1.5">
              {card.results.map((result) => (
                <li key={result.assessmentId}>
                  {t("roleHome.resultLine", {
                    title: result.title,
                    score: money.format(result.score),
                    max: money.format(result.maxScore),
                  })}
                </li>
              ))}
            </ul>
          )}
        </CardPart>
        <CardPart icon={<Wallet className="size-4" aria-hidden />} title={t("roleHome.feesTitle")}>
          {!can.fees ? (
            <Unavailable />
          ) : card.fees.invoiceCount === 0 ? (
            <p>{t("roleHome.noInvoicesYet")}</p>
          ) : card.fees.outstanding > 0 ? (
            <>
              <p className="font-semibold">
                {t("roleHome.feesOutstanding", {
                  amount: money.format(card.fees.outstanding),
                  currency: card.fees.currency ?? "",
                })}
              </p>
              {card.fees.nextDueDate ? (
                <p className="text-muted-foreground">
                  {t("roleHome.nextDue", { date: date(card.fees.nextDueDate) })}
                </p>
              ) : null}
            </>
          ) : (
            <p>{t("roleHome.feesSettled")}</p>
          )}
        </CardPart>
      </div>
    </article>
  );
}

function CardPart({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-background p-4">
      <h4 className="flex items-center gap-2 text-sm font-bold">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-chip-blue text-chip-blue-foreground"
          aria-hidden
        >
          {icon}
        </span>
        {title}
      </h4>
      <div className="mt-2 text-sm leading-6">{children}</div>
    </div>
  );
}

function Unavailable() {
  const { t } = useTranslation();
  return (
    <>
      <p className="font-semibold">{t("roleHome.unavailableTitle")}</p>
      <p className="text-muted-foreground">{t("roleHome.unavailableHint")}</p>
    </>
  );
}

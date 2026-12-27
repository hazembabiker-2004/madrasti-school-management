import { Redirect, router, useLocalSearchParams } from "expo-router";

import { FamilyStudentDetail } from "@/components/madrasti/family-detail";
import { Btn, Screen, StateView } from "@/components/madrasti/ui";
import { FamilyUnavailableError, isFamilySection, isUuid } from "@/lib/madrasti/family";
import { fetchFamilyDiscovery } from "@/lib/madrasti/family-api";
import { t } from "@/lib/madrasti/i18n";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

/**
 * One child from «أبنائي» — also the verified-link target
 * https://madrasti-azure.vercel.app/family/<studentId>?section=…
 * The student id in the link is not a credential: the portal page
 * only ever contains students this account is linked to, and a
 * foreign id lands on the honest no-link state.
 */
export default function FamilyChildScreen() {
  const { ready, session, locale, identityKey } = useSession();
  const params = useLocalSearchParams<{ studentId?: string; section?: string; org?: string }>();
  const studentId = typeof params.studentId === "string" ? params.studentId : "";
  const orgParam = typeof params.org === "string" && isUuid(params.org) ? params.org : null;
  const initialSection = isFamilySection(params.section) ? params.section : null;

  const state = useAsync<{
    page: Awaited<ReturnType<typeof fetchFamilyDiscovery>>["page"];
    unavailable: boolean;
  }>(
    async (emit) => {
      if (!session || !isUuid(studentId)) return { page: null, unavailable: false };
      try {
        const discovery = await fetchFamilyDiscovery(orgParam, (cached) =>
          emit({ page: cached.page, unavailable: false }),
        );
        return { page: discovery.page, unavailable: false };
      } catch (error) {
        if (error instanceof FamilyUnavailableError) return { page: null, unavailable: true };
        throw error;
      }
    },
    [identityKey, studentId, orgParam, Boolean(session)],
  );

  if (ready && !session) return <Redirect href="/login" />;

  const page = state.data?.page ?? null;
  const student = page?.students.find((row) => row.studentId === studentId) ?? null;
  const orgName = page
    ? locale === "ar"
      ? page.organizationName
      : (page.organizationNameEn ?? page.organizationName)
    : undefined;

  return (
    <Screen locale={locale} title={t(locale, "myChildren")}>
      {state.loading && !page ? (
        <StateView locale={locale} kind="loading" orgName={orgName} />
      ) : state.error && !page ? (
        <StateView locale={locale} kind="error" onRetry={state.reload} />
      ) : page && student ? (
        <FamilyStudentDetail
          page={page}
          student={student}
          locale={locale}
          initialSection={initialSection}
        />
      ) : (
        <StateView
          locale={locale}
          kind="empty"
          message={t(locale, state.data?.unavailable ? "familyUnavailable" : "familyNoLink")}
        />
      )}
      <Btn
        label={t(locale, "familyBackToChildren")}
        tone="ghost"
        onPress={() => router.replace("/(tabs)/me")}
      />
    </Screen>
  );
}

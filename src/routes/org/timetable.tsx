import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { SelectField } from "@/components/school/shared";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import {
  schoolPersonsOptions,
  sectionsOptions,
  staffOptions,
  subjectsOptions,
  termsOptions,
  yearsOptions,
} from "@/lib/school-api";
import { orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { useCtx } from "@/lib/session";
import { pickDefaultTerm, roomUsage } from "@/lib/timetable";
import { entriesOptions, roomsOptions, roomUsageOptions } from "@/lib/timetable-api";
import { type Lookups } from "@/components/org/timetable/helpers";
import { SectionGrid } from "@/components/org/timetable/section-grid";
import { TeacherGrid, Rooms } from "@/components/org/timetable/teacher-rooms";

export const Route = createFileRoute("/org/timetable")({
  head: () => ({ meta: [{ title: "الجدول الدراسي | مدرستي" }] }),
  component: TimetablePage,
});

function TimetablePage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("timetable.title")}
      subtitle={t("timetable.subtitle")}
      perm={ORG_PERMS.timetableView}
    >
      {(orgId, membership) => (
        <Timetable orgId={orgId} orgName={localizedOrgName(membership, lang)} />
      )}
    </RequireOrg>
  );
}

function Timetable({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("grid");
  const [termId, setTermId] = useState("");
  // Lifted so switching term never clears the chosen teacher (FE-G4-10).
  const [teacherId, setTeacherId] = useState("");
  // Lifted so the print button can refuse a blank sheet before a
  // section is chosen, exactly as it already did for the teacher tab.
  const [sectionId, setSectionId] = useState("");
  const ctx = useCtx();
  const issuedBy = ctx.data?.account?.display_name ?? ctx.data?.account?.email ?? undefined;
  const terms = useQuery(termsOptions(orgId));
  const years = useQuery(yearsOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const sections = useQuery(sectionsOptions(orgId));
  const subjects = useQuery(subjectsOptions(orgId));
  const staff = useQuery(staffOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));
  const rooms = useQuery(roomsOptions(orgId));
  const usage = useQuery(roomUsageOptions(orgId));
  const today = new Date().toISOString().slice(0, 10);
  const currentYearId = (years.data ?? []).find((y) => y.is_current)?.id ?? null;
  const effectiveTerm = termId || pickDefaultTerm(terms.data ?? [], today, currentYearId);
  const termEntries = useQuery(entriesOptions(orgId, effectiveTerm));
  const term = (terms.data ?? []).find((row) => row.id === effectiveTerm);
  const yearName = new Map((years.data ?? []).map((y) => [y.id, y.name]));
  const branchName = new Map((branches.data ?? []).map((b) => [b.id, b.name]));
  const printMeta = term ? `${term.name} · ${yearName.get(term.academic_year_id) ?? ""}` : "";

  const lookups: Lookups = useMemo(() => {
    const personName = new Map((persons.data ?? []).map((p) => [p.id, p.full_name]));
    return {
      subjectName: new Map((subjects.data ?? []).map((s) => [s.id, s.name])),
      teacherName: new Map(
        (staff.data ?? []).map((s) => [s.id, personName.get(s.person_id) ?? s.id.slice(0, 8)]),
      ),
      roomName: new Map((rooms.data ?? []).map((r) => [r.id, `${r.name} (${r.code})`])),
      sectionName: new Map((sections.data ?? []).map((s) => [s.id, s.name])),
    };
  }, [persons.data, subjects.data, staff.data, rooms.data, sections.data]);

  // Every feeding query: a failed fetch must never masquerade as empty.
  const feeding = [terms, years, branches, sections, subjects, staff, persons, rooms, usage];
  if (feeding.some((q) => q.isPending) || (effectiveTerm && termEntries.isLoading))
    return <LoadingState />;
  const failed = [...feeding, termEntries].filter((q) => q.isError);
  if (failed.length)
    return (
      <ErrorState
        title={t("timetable.title")}
        onRetry={() => failed.forEach((q) => void q.refetch())}
      />
    );
  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <TabsList>
          <TabsTrigger value="grid">{t("timetable.tabs.grid")}</TabsTrigger>
          <TabsTrigger value="teacher">{t("timetable.tabs.teacher")}</TabsTrigger>
          <TabsTrigger value="rooms">{t("timetable.tabs.rooms")}</TabsTrigger>
        </TabsList>
        <div className="min-w-52">
          <SelectField
            id="tt-term"
            label={t("timetable.term")}
            value={effectiveTerm}
            onChange={setTermId}
            options={(terms.data ?? []).map((row) => ({
              value: row.id,
              label: `${row.name} · ${yearName.get(row.academic_year_id) ?? ""}`,
            }))}
          />
        </div>
        <Button
          variant="outline"
          className="ms-auto min-h-11"
          disabled={
            tab === "rooms"
              ? (rooms.data ?? []).length === 0
              : !effectiveTerm ||
                termEntries.isLoading ||
                (tab === "grid" && !sectionId) ||
                (tab === "teacher" &&
                  (!teacherId ||
                    !(termEntries.data ?? []).some((e) => e.teacher_staff_id === teacherId)))
          }
          onClick={() => window.print()}
        >
          <Printer className="me-2 size-4" />
          {t("timetable.print")}
        </Button>
      </div>
      <TabsContent value="grid">
        <SectionGrid
          key={effectiveTerm}
          orgId={orgId}
          orgName={orgName}
          termId={effectiveTerm}
          term={term}
          branchName={branchName}
          printMeta={printMeta}
          entries={termEntries.data ?? []}
          entriesPending={termEntries.isLoading}
          lookups={lookups}
          sectionId={sectionId}
          setSectionId={setSectionId}
          issuedBy={issuedBy}
        />
      </TabsContent>
      <TabsContent value="teacher">
        <TeacherGrid
          orgId={orgId}
          orgName={orgName}
          termId={effectiveTerm}
          teacherId={teacherId}
          setTeacherId={setTeacherId}
          branchName={branchName}
          branches={(branches.data ?? []).filter((branch) => branch.status !== "archived")}
          printMeta={printMeta}
          entries={termEntries.data ?? []}
          entriesPending={termEntries.isLoading}
          lookups={lookups}
          issuedBy={issuedBy}
        />
      </TabsContent>
      <TabsContent value="rooms">
        <Rooms
          orgId={orgId}
          orgName={orgName}
          rooms={rooms.data ?? []}
          usage={roomUsage(usage.data ?? [])}
          pending={false}
          issuedBy={issuedBy}
        />
      </TabsContent>
    </Tabs>
  );
}

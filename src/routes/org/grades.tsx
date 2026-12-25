import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { ORG_PERMS } from "@/lib/org";
import { Entry } from "@/components/org/grades/entry";
import { Results } from "@/components/org/grades/results";

export const Route = createFileRoute("/org/grades")({
  head: () => ({ meta: [{ title: "الدرجات والنتائج | مدرستي" }] }),
  component: GradesPage,
});

function GradesPage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("grades.title")}
      subtitle={t("grades.subtitle")}
      perm={ORG_PERMS.gradesView}
    >
      {(orgId, membership) => (
        <Grades
          orgId={orgId}
          orgName={localizedOrgName(membership, lang)}
          membershipId={membership.membership_id}
        />
      )}
    </RequireOrg>
  );
}

function Grades({
  orgId,
  orgName,
  membershipId,
}: {
  orgId: string;
  orgName: string;
  membershipId: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("entry");
  const [sectionId, setSectionId] = useState("");
  const [termId, setTermId] = useState("");
  const [entryDirty, setEntryDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        // Leaving the entry tab unmounts the sheet; guard unsaved scores.
        if (entryDirty && value !== tab) setPendingTab(value);
        else setTab(value);
      }}
      className="space-y-5"
    >
      <TabsList className="print:hidden">
        <TabsTrigger value="entry">{t("grades.tabs.entry")}</TabsTrigger>
        <TabsTrigger value="results">{t("grades.tabs.results")}</TabsTrigger>
      </TabsList>
      <TabsContent value="entry">
        <Entry
          orgId={orgId}
          membershipId={membershipId}
          sectionId={sectionId}
          setSectionId={setSectionId}
          termId={termId}
          setTermId={setTermId}
          onDirtyChange={setEntryDirty}
        />
      </TabsContent>
      <TabsContent value="results">
        <Results
          orgId={orgId}
          orgName={orgName}
          sectionId={sectionId}
          setSectionId={setSectionId}
          termId={termId}
          setTermId={setTermId}
        />
      </TabsContent>
      <ConfirmAction
        open={pendingTab !== null}
        onOpenChange={(open) => !open && setPendingTab(null)}
        title={t("grades.discardTitle")}
        body={t("grades.discardBody")}
        confirmLabel={t("grades.discard")}
        pending={false}
        onConfirm={() => {
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
          setEntryDirty(false);
        }}
      />
    </Tabs>
  );
}

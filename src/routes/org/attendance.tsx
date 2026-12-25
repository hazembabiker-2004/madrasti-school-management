import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RequireOrg } from "@/components/org/RequireOrg";
import { ConfirmAction } from "@/components/org/shared";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { ORG_PERMS } from "@/lib/org";
import { Reports } from "@/components/org/attendance/reports";
import { Sheet } from "@/components/org/attendance/sheet";

export const Route = createFileRoute("/org/attendance")({
  head: () => ({ meta: [{ title: "الحضور والغياب | مدرستي" }] }),
  component: AttendancePage,
});

function AttendancePage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("attendance.title")}
      subtitle={t("attendance.subtitle")}
      perm={ORG_PERMS.attendanceView}
    >
      {(orgId, membership) => (
        <Attendance orgId={orgId} orgName={localizedOrgName(membership, lang)} />
      )}
    </RequireOrg>
  );
}

function Attendance({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("sheet");
  const [sheetDirty, setSheetDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          // Unsaved marks live in Sheet; leaving the tab unmounts it.
          if (sheetDirty && next !== tab) setPendingTab(next);
          else setTab(next);
        }}
        className="space-y-5"
      >
        <TabsList className="print:hidden">
          <TabsTrigger value="sheet">{t("attendance.tabs.sheet")}</TabsTrigger>
          <TabsTrigger value="reports">{t("attendance.tabs.reports")}</TabsTrigger>
        </TabsList>
        <TabsContent value="sheet">
          <Sheet orgId={orgId} orgName={orgName} onDirtyChange={setSheetDirty} />
        </TabsContent>
        <TabsContent value="reports">
          <Reports orgId={orgId} orgName={orgName} />
        </TabsContent>
      </Tabs>
      <ConfirmAction
        open={pendingTab !== null}
        onOpenChange={(open) => !open && setPendingTab(null)}
        title={t("attendance.discardTitle")}
        body={t("attendance.discardBody")}
        confirmLabel={t("attendance.discard")}
        pending={false}
        onConfirm={() => {
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
        }}
      />
    </>
  );
}

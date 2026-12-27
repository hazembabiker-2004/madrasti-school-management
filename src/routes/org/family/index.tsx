import { createFileRoute } from "@tanstack/react-router";

import { FamilyRouteGate } from "@/components/family/FamilyRouteGate";
import { isFamilySection, type FamilySection } from "@/lib/family";

export const Route = createFileRoute("/org/family/")({
  head: () => ({ meta: [{ title: "أبنائي / صفحتي | مدرستي" }] }),
  validateSearch: (search: Record<string, unknown>): { tab?: FamilySection } => ({
    tab: isFamilySection(search["tab"]) ? search["tab"] : "attendance",
  }),
  component: FamilyPage,
});

function FamilyPage() {
  const { tab = "attendance" } = Route.useSearch();
  return <FamilyRouteGate requestedStudentId={null} tab={tab} />;
}

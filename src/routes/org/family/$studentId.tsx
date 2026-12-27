import { createFileRoute } from "@tanstack/react-router";

import { FamilyRouteGate } from "@/components/family/FamilyRouteGate";
import { isFamilySection, type FamilySection } from "@/lib/family";

export const Route = createFileRoute("/org/family/$studentId")({
  head: () => ({ meta: [{ title: "أبنائي / صفحتي | مدرستي" }] }),
  validateSearch: (search: Record<string, unknown>): { tab?: FamilySection } => ({
    tab: isFamilySection(search["tab"]) ? search["tab"] : "attendance",
  }),
  component: FamilyChildPage,
});

function FamilyChildPage() {
  const { studentId } = Route.useParams();
  const { tab = "attendance" } = Route.useSearch();
  return <FamilyRouteGate requestedStudentId={studentId} tab={tab} />;
}

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { LoadingState } from "@/components/app/states";
import { isFamilySection, type FamilySection } from "@/lib/family";

// Web fallback for https://<host>/family/<studentId>?section=…
// when the app is not installed; the family page itself decides
// whether that child is linked to this account.
export const Route = createFileRoute("/family/$studentId")({
  head: () => ({ meta: [{ title: "أبنائي / صفحتي | مدرستي" }] }),
  validateSearch: (search: Record<string, unknown>): { section?: FamilySection } =>
    isFamilySection(search["section"]) ? { section: search["section"] } : {},
  component: FamilyChildLinkFallback,
});

function FamilyChildLinkFallback() {
  const navigate = useNavigate();
  const { studentId } = Route.useParams();
  const { section } = Route.useSearch();
  useEffect(() => {
    void navigate({
      to: "/org/family/$studentId",
      params: { studentId },
      search: { tab: section ?? "attendance" },
      replace: true,
    });
  }, [navigate, section, studentId]);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4">
      <LoadingState />
    </main>
  );
}

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { LoadingState } from "@/components/app/states";
import { isFamilySection, type FamilySection } from "@/lib/family";

// Web fallback for the verified family link https://<host>/family
// (the Expo app claims it as an App Link / Universal Link): with
// no app installed, land on the same family page on the website.
export const Route = createFileRoute("/family/")({
  head: () => ({ meta: [{ title: "أبنائي / صفحتي | مدرستي" }] }),
  validateSearch: (search: Record<string, unknown>): { section?: FamilySection } =>
    isFamilySection(search["section"]) ? { section: search["section"] } : {},
  component: FamilyLinkFallback,
});

function FamilyLinkFallback() {
  const navigate = useNavigate();
  const { section } = Route.useSearch();
  useEffect(() => {
    void navigate({
      to: "/org/family",
      search: { tab: section ?? "attendance" },
      replace: true,
    });
  }, [navigate, section]);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4">
      <LoadingState />
    </main>
  );
}

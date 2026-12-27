import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  // Every route in src/routeTree.gen.ts (34): adding a route file without
  // listing it here leaves it unmatched-by-test, so keep this exhaustive.
  it.each([
    "/",
    "/login",
    "/set-password",
    "/join",
    "/captcha",
    "/setup",
    "/dashboard",
    "/api/public/version",
    "/platform",
    "/platform/organizations",
    "/platform/organizations/new",
    "/platform/organizations/org-1",
    "/org",
    "/org/family",
    "/org/family/student-1",
    "/org/profile",
    "/org/branches",
    "/org/departments",
    "/org/users",
    "/org/roles",
    "/org/registration",
    "/org/audit",
    "/org/subscription",
    "/org/branding",
    "/org/academics",
    "/org/students",
    "/org/staff",
    "/org/enrollments",
    "/org/attendance",
    "/org/grades",
    "/org/timetable",
    "/org/fees",
    "/org/notifications",
    "/org/reports",
  ])("matches a page for %s instead of falling back to not found", (path) => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes(path);

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });
});

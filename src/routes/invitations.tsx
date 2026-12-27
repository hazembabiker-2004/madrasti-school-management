import { createFileRoute } from "@tanstack/react-router";

import { JoinInvite } from "@/components/family/JoinInvite";

// The unified invitation path: https://<host>/invitations?code=…
// opens the Expo app through its verified App Link / Universal
// Link when installed, and this page when it is not. /join is the
// legacy web alias rendering the same page.
export const Route = createFileRoute("/invitations")({
  head: () => ({ meta: [{ title: "دعوة المدرسة | مدرستي" }] }),
  component: JoinInvite,
});

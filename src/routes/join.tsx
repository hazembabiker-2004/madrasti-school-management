import { createFileRoute } from "@tanstack/react-router";

import { JoinInvite } from "@/components/family/JoinInvite";

export const Route = createFileRoute("/join")({
  head: () => ({ meta: [{ title: "دعوة المدرسة | مدرستي" }] }),
  component: JoinInvite,
});

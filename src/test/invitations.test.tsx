// Wave324 vuln 4/7/8: honest invite delivery, explicit per-organization
// consent (never automatic), and an invitation cycle that explains
// expired/blocked states instead of sticking silently.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PendingInvitations } from "@/components/app/PendingInvitations";
import i18n from "@/lib/i18n";
import {
  canRespondToInvitation,
  classifyExistingInvite,
  invitationExpiresAt,
  inviteSubmitMode,
  isInvitationExpired,
  parsePendingInvitations,
} from "@/lib/invitations";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

const rpc = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> | undefined }[],
  results: new Map<string, { data: unknown; error: unknown }>(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (name: string, args?: Record<string, unknown>) => {
      rpc.calls.push({ name, args });
      return Promise.resolve(rpc.results.get(name) ?? { data: null, error: null });
    },
  },
}));

import {
  InvitationConsentUnavailableError,
  listMyInvitations,
  respondToInvitation,
} from "@/lib/invitations-api";

const NOW = new Date("2026-12-25T12:00:00Z");
const FRESH = "2026-12-20T12:00:00Z";
const OLD = "2026-11-01T12:00:00Z";

function member(over: Partial<Parameters<typeof classifyExistingInvite>[0][number]>) {
  return {
    id: "m-1",
    status: "invited",
    user_id: null,
    invite_email: "sara@school.edu",
    invited_at: FRESH,
    ...over,
  };
}

describe("invitation expiry (30 days)", () => {
  it("expires exactly 30 days after invited_at and fails closed on garbage", () => {
    expect(invitationExpiresAt(FRESH)?.toISOString()).toBe("2027-01-19T12:00:00.000Z");
    expect(isInvitationExpired(FRESH, NOW)).toBe(false);
    expect(isInvitationExpired(OLD, NOW)).toBe(true);
    expect(isInvitationExpired("not-a-date", NOW)).toBe(true);
    expect(invitationExpiresAt("not-a-date")).toBeNull();
  });
});

describe("classifyExistingInvite (vuln 8: no silent stuck cycle)", () => {
  it("classifies every existing state for the e-mail", () => {
    expect(classifyExistingInvite([], "sara@school.edu", NOW)).toBeNull();
    expect(classifyExistingInvite([member({})], " Sara@School.EDU ", NOW)?.kind).toBe(
      "invited_valid",
    );
    expect(
      classifyExistingInvite([member({ invited_at: OLD })], "sara@school.edu", NOW)?.kind,
    ).toBe("invited_expired");
    expect(
      classifyExistingInvite([member({ status: "active", user_id: "u-1" })], "sara@school.edu", NOW)
        ?.kind,
    ).toBe("already_member");
    expect(
      classifyExistingInvite(
        [member({ status: "suspended", user_id: "u-1" })],
        "sara@school.edu",
        NOW,
      )?.kind,
    ).toBe("already_member");
    expect(
      classifyExistingInvite(
        [member({ status: "archived", user_id: "u-1" })],
        "sara@school.edu",
        NOW,
      )?.kind,
    ).toBe("archived_with_account");
    expect(
      classifyExistingInvite([member({ status: "archived" })], "sara@school.edu", NOW)?.kind,
    ).toBe("archived_without_account");
  });

  it("a live invitation wins over archived history for the same e-mail", () => {
    const rows = [
      member({ id: "old", status: "archived", user_id: "u-1" }),
      member({ id: "new", invited_at: OLD }),
    ];
    const existing = classifyExistingInvite(rows, "sara@school.edu", NOW);
    expect(existing?.kind).toBe("invited_expired");
    expect(existing?.membershipId).toBe("new");
  });

  it("submit mode: create, explicit reissue for expired, blocked otherwise", () => {
    expect(inviteSubmitMode(null)).toBe("create");
    expect(
      inviteSubmitMode(
        classifyExistingInvite([member({ status: "archived" })], "sara@school.edu", NOW),
      ),
    ).toBe("create");
    expect(
      inviteSubmitMode(
        classifyExistingInvite([member({ invited_at: OLD })], "sara@school.edu", NOW),
      ),
    ).toBe("reissue");
    for (const rows of [
      [member({})],
      [member({ status: "active", user_id: "u-1" })],
      [member({ status: "archived", user_id: "u-1" })],
    ]) {
      expect(inviteSubmitMode(classifyExistingInvite(rows, "sara@school.edu", NOW))).toBe(
        "blocked",
      );
    }
  });
});

describe("parsePendingInvitations / canRespondToInvitation", () => {
  const payload = [
    {
      membership_id: "m-1",
      organization_id: "o-1",
      organization_name: "مدرسة النور",
      organization_name_en: "Al Noor",
      invited_at: FRESH,
      expires_at: "2027-01-19T12:00:00Z",
      state: "pending",
    },
    {
      membership_id: "m-2",
      organization_id: "o-2",
      organization_name: "مدرسة الفجر",
      organization_name_en: null,
      invited_at: OLD,
      expires_at: "2026-12-01T12:00:00Z",
      state: "blocked",
    },
  ];

  it("parses the documented contract and fails closed on drift", () => {
    const parsed = parsePendingInvitations(payload);
    expect(parsed).toHaveLength(2);
    expect(parsed?.[0]?.organizationName).toBe("مدرسة النور");
    expect(parsePendingInvitations(null)).toBeNull();
    expect(parsePendingInvitations([{ membership_id: "m" }])).toBeNull();
    expect(parsePendingInvitations([{ ...payload[0], state: "auto_accepted" }])).toBeNull();
  });

  it("only pending unexpired invitations can be decided", () => {
    const [pending, blocked] = parsePendingInvitations(payload) ?? [];
    expect(pending && canRespondToInvitation(pending, NOW)).toBe(true);
    expect(blocked && canRespondToInvitation(blocked, NOW)).toBe(false);
    expect(canRespondToInvitation({ state: "pending", invitedAt: OLD }, NOW)).toBe(false);
    expect(canRespondToInvitation({ state: "expired", invitedAt: FRESH }, NOW)).toBe(false);
  });
});

describe("invitations-api consent contract", () => {
  beforeEach(() => {
    rpc.calls.length = 0;
    rpc.results.clear();
  });

  it("lists via list_my_invitations and never falls back to bulk accept", async () => {
    rpc.results.set("list_my_invitations", { data: [], error: null });
    await expect(listMyInvitations()).resolves.toEqual([]);
    expect(rpc.calls.map((c) => c.name)).toEqual(["list_my_invitations"]);
  });

  it("missing consent RPC fails closed as unavailable, not as auto-accept", async () => {
    rpc.results.set("list_my_invitations", {
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    });
    await expect(listMyInvitations()).rejects.toBeInstanceOf(InvitationConsentUnavailableError);
    rpc.results.set("respond_to_invitation", {
      data: null,
      error: { code: "42883", message: "function does not exist" },
    });
    await expect(respondToInvitation("m-1", true)).rejects.toBeInstanceOf(
      InvitationConsentUnavailableError,
    );
    expect(rpc.calls.map((c) => c.name)).not.toContain("accept_invitations");
  });

  it("respond sends exactly one membership decision", async () => {
    rpc.results.set("respond_to_invitation", { data: "archived", error: null });
    await expect(respondToInvitation("m-9", false)).resolves.toBe("archived");
    expect(rpc.calls).toEqual([
      { name: "respond_to_invitation", args: { _membership: "m-9", _accept: false } },
    ]);
  });

  it("surfaces explicit server refusals instead of swallowing them", async () => {
    rpc.results.set("respond_to_invitation", {
      data: null,
      error: { message: "INVITATION_MEMBERSHIP_EXISTS" },
    });
    await expect(respondToInvitation("m-1", true)).rejects.toMatchObject({
      message: "INVITATION_MEMBERSHIP_EXISTS",
    });
  });
});

describe("no automatic acceptance anywhere in the clients (vuln 7)", () => {
  it("web login/set-password and Expo never call the bulk claim", () => {
    for (const path of [
      "src/routes/login.tsx",
      "src/routes/set-password.tsx",
      "expo/app/login.tsx",
      "expo/app/set-password.tsx",
      "expo/lib/madrasti/session.tsx",
      "expo/lib/madrasti/api.ts",
    ]) {
      const body = readFileSync(path, "utf8");
      expect(body, path).not.toContain('rpc("accept_invitations")');
      expect(body, path).not.toContain("claimInvitations(");
    }
  });

  it("honest delivery wording: no surface claims the invitation was sent", () => {
    expect(ar.users.invited).toContain("لم يُرسل بريد");
    expect(ar.users.create).not.toContain("إرسال");
    expect(en.users.invited).toContain("No e-mail was sent");
    expect(en.users.create).not.toMatch(/send/i);
    expect(ar.users.inviteHint).toContain("لا قبول تلقائياً");
    expect(en.users.inviteHint).toContain("never accepts automatically");
  });
});

describe("PendingInvitations component", () => {
  beforeEach(async () => {
    rpc.calls.length = 0;
    rpc.results.clear();
    await i18n.changeLanguage("ar");
  });

  function renderList() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <PendingInvitations />
      </QueryClientProvider>,
    );
  }

  it(
    "shows each organization separately and accepts only the chosen one",
    { timeout: 20_000 },
    async () => {
      rpc.results.set("list_my_invitations", {
        data: [
          {
            membership_id: "m-1",
            organization_id: "o-1",
            organization_name: "مدرسة النور",
            organization_name_en: null,
            invited_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 86400000).toISOString(),
            state: "pending",
          },
          {
            membership_id: "m-2",
            organization_id: "o-2",
            organization_name: "مدرسة الفجر",
            organization_name_en: null,
            invited_at: OLD,
            expires_at: "2026-12-01T12:00:00Z",
            state: "blocked",
          },
        ],
        error: null,
      });
      rpc.results.set("respond_to_invitation", { data: "active", error: null });
      renderList();
      expect(await screen.findByText("مدرسة النور")).toBeInTheDocument();
      expect(screen.getByText("مدرسة الفجر")).toBeInTheDocument();
      // Blocked invitation explains itself and offers no decision buttons.
      expect(screen.getByText(ar.invitations.state.blocked)).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: ar.invitations.accept })).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: ar.invitations.accept }));
      await waitFor(() =>
        expect(rpc.calls.filter((c) => c.name === "respond_to_invitation")).toEqual([
          { name: "respond_to_invitation", args: { _membership: "m-1", _accept: true } },
        ]),
      );
      expect(
        await screen.findByText(ar.invitations.accepted.replace("{{name}}", "مدرسة النور")),
      ).toBeInTheDocument();
    },
  );

  it(
    "fails closed with the honest unavailable message before the SQL lands",
    { timeout: 20_000 },
    async () => {
      rpc.results.set("list_my_invitations", {
        data: null,
        error: { code: "PGRST202", message: "Could not find the function" },
      });
      renderList();
      expect(await screen.findByText(ar.invitations.unavailable)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: ar.invitations.accept })).toBeNull();
    },
  );
});

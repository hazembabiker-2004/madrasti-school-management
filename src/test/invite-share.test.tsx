// Invite sharing (Hazem order 2026-12-28): «إرسال عبر واتساب» and
// «إرسال بالبريد» beside copy on the one-time family invitation card,
// and for live staff invitations in the members list. Madrasti sends
// nothing itself: WhatsApp opens with no invented recipient, mailto
// opens the admin's own mailbox, and no surface claims a message was
// sent. The family code travels only inside the message the admin
// reviews -- these tests pin the encoding, the safe opening, the
// visibility rules, and that honest wording in both languages.
import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { InviteShareButtons } from "@/components/app/InviteShareButtons";
import i18n from "@/lib/i18n";
import { buildMailtoUrl, buildWhatsAppShareUrl, isShareableEmail } from "@/lib/invite-share";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

vi.mock("@/lib/family-api", () => ({
  isFamilyUnavailable: () => false,
  familyAdminLinksOptions: () => ({
    queryKey: ["family-admin-share"],
    queryFn: async () => [],
    retry: false,
  }),
  createFamilyInvite: async () => ({
    inviteId: "inv-1",
    code: "A1B2C3D4E5F67890",
    expiresAt: "2027-01-11T00:00:00Z",
  }),
  revokeFamilyInvite: async () => undefined,
  setFamilyLinkStatus: async () => undefined,
}));

// Imported after the mock above (vitest hoists vi.mock).
import { FamilyAdmin } from "@/components/family/FamilyAdmin";

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.scrollIntoView ??= () => {};

const FAMILY_MESSAGE =
  "السلام عليكم،\nرابط الدعوة: https://school.example/invitations?code=A1B2-C3D4-E5F6-7890\nرمز الدعوة: A1B2-C3D4-E5F6-7890\nتنتهي الدعوة في 11 يناير 2027.\nلا تشاركهما مع أي شخص & لا تنشرهما #أبداً";

describe("buildWhatsAppShareUrl", () => {
  it("prefills the encoded message with no invented recipient", () => {
    const url = buildWhatsAppShareUrl(FAMILY_MESSAGE);
    expect(url).not.toBeNull();
    // No phone number segment: WhatsApp's own picker chooses.
    expect(url?.startsWith("https://wa.me/?text=")).toBe(true);
    expect(url).not.toMatch(/wa\.me\/\d/);
    const parsed = new URL(url ?? "");
    expect(parsed.searchParams.get("text")).toBe(FAMILY_MESSAGE);
    // Raw separators from the message never break out of text=.
    expect(url).not.toContain("& لا");
    expect(url).toContain("%0A");
  });

  it("builds nothing for an empty message", () => {
    expect(buildWhatsAppShareUrl("")).toBeNull();
    expect(buildWhatsAppShareUrl("   \n ")).toBeNull();
  });
});

describe("buildMailtoUrl", () => {
  it("family: no recipient, encoded subject and body for the admin's mailbox", () => {
    const url = buildMailtoUrl({ subject: "دعوتك إلى مدرستي", body: FAMILY_MESSAGE });
    expect(url?.startsWith("mailto:?subject=")).toBe(true);
    const parsed = new URL(url ?? "");
    expect(parsed.searchParams.get("subject")).toBe("دعوتك إلى مدرستي");
    expect(parsed.searchParams.get("body")).toBe(FAMILY_MESSAGE);
  });

  it("staff: addresses invite_email with the same encoded payload", () => {
    const url = buildMailtoUrl({
      to: "sara@school.edu",
      subject: "Your invitation",
      body: "Sign in: https://school.example/login",
    });
    expect(url?.startsWith("mailto:sara@school.edu?subject=")).toBe(true);
    expect(new URL(url ?? "").searchParams.get("body")).toContain("/login");
  });

  it("refuses recipients that could smuggle mail headers", () => {
    for (const bad of [
      "sara@school.edu?subject=spam",
      "sara@school.edu&cc=other@school.edu",
      "sara@school.edu\r\nBcc: other@school.edu",
      "sara @school.edu",
      "sara#tag@school.edu",
      "sara%0d%0aBcc%3aother@school.edu",
      "sara^`{|}@school.edu",
      "<sara@school.edu>",
      "sara@school",
      "not-an-email",
    ]) {
      expect(isShareableEmail(bad)).toBe(false);
      expect(buildMailtoUrl({ to: bad, subject: "x", body: "y" })).toBeNull();
    }
    expect(isShareableEmail("sara.ali+1@school.edu.sd")).toBe(true);
    expect(buildMailtoUrl({ subject: "x", body: "  " })).toBeNull();
  });
});

describe("InviteShareButtons", () => {
  const labels = {
    whatsappLabel: "إرسال عبر واتساب",
    emailLabel: "إرسال بالبريد",
    whatsappAriaLabel: "إرسال عبر واتساب: يفتح واتساب لاختيار المستلم",
    emailAriaLabel: "إرسال بالبريد: يفتح بريدك لاختيار المستلم",
  };

  it("renders both labelled links; WhatsApp opens safely, mailto stays", () => {
    render(<InviteShareButtons message={FAMILY_MESSAGE} emailSubject="دعوة" {...labels} />);
    const whatsapp = screen.getByRole("link", { name: labels.whatsappAriaLabel });
    expect(whatsapp).toHaveTextContent("إرسال عبر واتساب");
    expect(whatsapp).toHaveAttribute("target", "_blank");
    expect(whatsapp).toHaveAttribute("rel", "noopener noreferrer");
    expect(whatsapp.getAttribute("href")).toContain("https://wa.me/?text=");
    const email = screen.getByRole("link", { name: labels.emailAriaLabel });
    expect(email).toHaveTextContent("إرسال بالبريد");
    expect(email).not.toHaveAttribute("target");
    expect(email.getAttribute("href")).toContain("mailto:?subject=");
    // Nothing claims the message already went out.
    expect(screen.queryByText(/تم الإرسال|أُرسلت الرسالة/)).toBeNull();
  });

  it("hides only the mail button when the recipient is unusable", () => {
    render(
      <InviteShareButtons
        message="hello"
        emailSubject="invite"
        emailTo="bad?subject=x"
        {...labels}
      />,
    );
    expect(screen.getByRole("link", { name: labels.whatsappAriaLabel })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: labels.emailAriaLabel })).toBeNull();
  });
});

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

describe("FamilyAdmin created-invitation card", () => {
  it("shows both share buttons beside copy only after creation, with the full message", async () => {
    await i18n.changeLanguage("ar");
    wrap(
      <FamilyAdmin
        orgId="org-1"
        students={[]}
        guardians={[
          {
            id: "g1",
            organization_id: "org-1",
            person_id: "p1",
            occupation: null,
            address: null,
            status: "active",
          },
        ]}
        personById={
          new Map([
            [
              "p1",
              {
                id: "p1",
                organization_id: "org-1",
                full_name: "أم أحمد",
                full_name_en: null,
                phone: null,
                status: "active",
              },
            ],
          ])
        }
      />,
    );
    // Nothing to share before an invitation exists.
    expect(screen.queryByRole("link", { name: /واتساب/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /بالبريد/ })).toBeNull();

    const guardianSelect = screen.getByLabelText("ولي الأمر");
    guardianSelect.focus();
    fireEvent.keyDown(guardianSelect, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: "أم أحمد" }));
    fireEvent.click(screen.getByRole("button", { name: "أنشئ الدعوة" }));

    const whatsapp = await screen.findByRole("link", { name: /إرسال دعوة الأسرة عبر واتساب/ });
    const email = screen.getByRole("link", { name: /إرسال دعوة الأسرة بالبريد/ });
    // Beside the copy buttons on the same one-time card.
    expect(screen.getAllByRole("button", { name: "انسخ" }).length).toBeGreaterThanOrEqual(2);

    const waText = new URL(whatsapp.getAttribute("href") ?? "").searchParams.get("text") ?? "";
    expect(waText).toContain("/invitations?code=A1B2-C3D4-E5F6-7890");
    expect(waText).toContain("رمز الدعوة: A1B2-C3D4-E5F6-7890");
    expect(waText).toMatch(/تنتهي الدعوة في/);
    expect(waText).toContain("لا تشاركهما مع أي شخص");
    expect(whatsapp).toHaveAttribute("target", "_blank");
    expect(whatsapp).toHaveAttribute("rel", "noopener noreferrer");

    const mail = new URL(email.getAttribute("href") ?? "");
    expect(mail.protocol).toBe("mailto:");
    expect(mail.pathname).toBe("");
    expect(mail.searchParams.get("subject")).toBe(ar.family.adminShareSubject);
    expect(mail.searchParams.get("body")).toBe(waText);

    // Honest wording: the admin sends it; Madrasti sent nothing.
    expect(screen.getByText(/لا يُرسل مدرستي شيئاً تلقائياً/)).toBeInTheDocument();
    expect(screen.queryByText(/تم إرسال الدعوة|أُرسلت الدعوة/)).toBeNull();
  });
});

describe("share wording in both languages", () => {
  it("family and staff messages carry every required datum and warning", () => {
    for (const locale of [ar, en]) {
      expect(locale.family.adminShareWhatsApp).toBeTruthy();
      expect(locale.family.adminShareEmail).toBeTruthy();
      for (const placeholder of ["{{link}}", "{{code}}", "{{date}}"]) {
        expect(locale.family.adminShareMessage).toContain(placeholder);
      }
      for (const placeholder of ["{{name}}", "{{email}}", "{{link}}", "{{date}}"]) {
        expect(locale.users.shareMessage).toContain(placeholder);
      }
      expect(locale.users.shareWhatsApp).toBeTruthy();
      expect(locale.users.shareEmail).toBeTruthy();
    }
    expect(ar.family.adminShareMessage).toContain("لا تشاركهما");
    expect(en.family.adminShareMessage).toContain("do not share");
    expect(ar.users.shareMessage).toContain("لا قبول تلقائياً");
    expect(en.users.shareMessage).toContain("never accepts automatically");
    expect(ar.users.shareHint).toContain("لا يُرسل مدرستي شيئاً تلقائياً");
    expect(en.users.shareHint).toContain("sends nothing automatically");
  });

  it("staff buttons are wired only for live invitations an inviter may share", () => {
    const source = readFileSync("src/routes/org/users.tsx", "utf8");
    expect(source).toContain('member.status === "invited"');
    expect(source).toContain("!isInvitationExpired(member.invited_at)");
    expect(source).toContain("canInvite(perms.rows)");
    expect(source).toContain("emailTo={member.invite_email}");
    expect(source).toContain("/login");
    // No SMTP or send call hides behind the buttons.
    expect(source).not.toMatch(/smtp|sendMail|sendEmail/i);
    const family = readFileSync("src/components/family/FamilyAdmin.tsx", "utf8");
    expect(family).not.toMatch(/smtp|sendMail|sendEmail|console\./i);
  });
});

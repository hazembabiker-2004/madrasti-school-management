import { Mail, MessageCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { buildMailtoUrl, buildWhatsAppShareUrl } from "@/lib/invite-share";

/**
 * «إرسال عبر واتساب» / «إرسال بالبريد» for an invitation the admin
 * shares themselves (Hazem order 2026-12-28), in the 16-images
 * language: a pastel-green WhatsApp button beside an outlined mail
 * button, both full touch targets with visible text labels.
 *
 * Neither button sends anything from Madrasti: WhatsApp opens in a
 * new tab (noopener/noreferrer) with the message prefilled and no
 * recipient, so the admin picks the contact and reviews the text;
 * mailto opens the admin's own mail client. The aria labels say
 * exactly that, so nothing here claims a message was sent.
 */
export function InviteShareButtons({
  message,
  emailSubject,
  emailTo,
  whatsappLabel,
  emailLabel,
  whatsappAriaLabel,
  emailAriaLabel,
  size = "default",
  className,
}: {
  /** Prefilled text for both channels, already localized. */
  message: string;
  emailSubject: string;
  /** Staff invite_email when known; omitted for family invites. */
  emailTo?: string | null;
  whatsappLabel: string;
  emailLabel: string;
  whatsappAriaLabel: string;
  emailAriaLabel: string;
  size?: "default" | "sm";
  className?: string;
}) {
  const whatsappUrl = buildWhatsAppShareUrl(message);
  const mailtoUrl = buildMailtoUrl({ to: emailTo, subject: emailSubject, body: message });
  if (!whatsappUrl && !mailtoUrl) return null;
  const buttonClass = size === "sm" ? "min-h-11 px-3.5" : "min-h-12";
  return (
    <span className={`inline-flex flex-wrap gap-2 ${className ?? ""}`}>
      {whatsappUrl ? (
        <Button asChild variant="secondary" size={size} className={buttonClass}>
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={whatsappAriaLabel}
          >
            <MessageCircle aria-hidden />
            {whatsappLabel}
          </a>
        </Button>
      ) : null}
      {mailtoUrl ? (
        <Button asChild variant="outline" size={size} className={buttonClass}>
          <a href={mailtoUrl} aria-label={emailAriaLabel}>
            <Mail aria-hidden />
            {emailLabel}
          </a>
        </Button>
      ) : null}
    </span>
  );
}

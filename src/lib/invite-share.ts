// Invite sharing links (Hazem order 2026-12-28): the admin shares an
// invitation from their own WhatsApp or their own mailbox. Madrasti
// itself sends nothing -- no SMTP, no server call, no logging of the
// one-time family code -- so these builders only encode a message the
// admin reviews and sends themselves. The WhatsApp link deliberately
// carries no phone number: wa.me/?text=… opens WhatsApp's own contact
// picker instead of inventing a recipient.

/**
 * WhatsApp share URL with the message prefilled and no recipient:
 * the admin picks who receives it inside WhatsApp and can edit the
 * text before sending. An empty message builds nothing.
 */
export function buildWhatsAppShareUrl(message: string): string | null {
  if (!message.trim()) return null;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

// Strict enough for a mailto recipient: anything with whitespace,
// header separators (? & =), angle brackets or quotes is refused, so a
// stored invite_email can never smuggle extra mail headers (subject,
// cc, body) into the link. URI-unsafe atext is refused too (Ahmad
// al-Nil review 2026-12-28): "#" would start a fragment and swallow
// ?subject=&body=, and "%0d%0a" could decode back to CRLF header
// injection in a mail client; ^ ` { | } are likewise unsafe raw in a
// URI. The database already validates the shape; this is the
// fail-closed boundary at link-building time.
const SHAREABLE_EMAIL_RE = /^[A-Za-z0-9.!$*+\-/=_~]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

export function isShareableEmail(value: string): boolean {
  return SHAREABLE_EMAIL_RE.test(value.trim());
}

/**
 * mailto: URL opened in the admin's own mail client -- sharing from
 * the office mailbox, never SMTP from Madrasti. `to` is the staff
 * invitee's invite_email when known; for a family invitation there is
 * no stored recipient, so `to` stays empty and the admin addresses
 * the message themselves. Subject and body are percent-encoded; an
 * invalid recipient or an empty body builds nothing.
 */
export function buildMailtoUrl({
  to,
  subject,
  body,
}: {
  to?: string | null | undefined;
  subject: string;
  body: string;
}): string | null {
  if (!body.trim() || !subject.trim()) return null;
  const recipient = to?.trim() ?? "";
  if (recipient && !isShareableEmail(recipient)) return null;
  return `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

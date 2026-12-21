import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { kitButtons, kitFooter, kitFooterText, kitHelpText, kitIntro, kitIntroText, kitPage, kitStack, kitText } from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";

/**
 * The weekly email's confirmation link (docs/architecture.md, "Weekly email
 * (beehiiv)"): the footer's double opt-in. Transactional: one link, what it
 * does, how long it works, and that ignoring it sends nothing. No promotional
 * content (the person hasn't agreed to any yet). The brand look is
 * lib/server/email-kit.ts, shared with every email.
 */

export const NEWSLETTER_CONFIRM_SUBJECT = "Confirm your weekly what's on email";
export const NEWSLETTER_CONFIRM_BUTTON = "Confirm";
export const NEWSLETTER_IGNORE_LINE = "Didn't ask for this? Ignore this email and we won't send you anything.";

/**
 * The confirmation page. The token is in the fragment (never sent to a
 * server, so it's not in logs or Referers), and the page only confirms when
 * its button is pressed, so a mail scanner opening the link subscribes nobody.
 */
export function newsletterConfirmLink(siteUrl: string, token: string): string {
  return `${siteUrl}/newsletter/confirm#token=${token}`;
}

export function buildNewsletterConfirmationEmail(to: string, link: string, hoursValid: number, siteUrl: string): EmailMessage {
  const headline = "Confirm your weekly email.";
  const lead = "Press Confirm and we’ll email you what’s on, once a week. Every email has an unsubscribe link.";
  const validity = `The link works for ${hoursValid} hours.`;
  const footer = {
    siteUrl,
    tone: "customer" as const,
    reason: "You’re getting this because someone asked for Sheltüh’s weekly email at this address.",
  };

  const text = [
    ...kitIntroText("Weekly email", headline),
    "",
    lead,
    "",
    `${NEWSLETTER_CONFIRM_BUTTON}: ${link}`,
    validity,
    "",
    NEWSLETTER_IGNORE_LINE,
    "",
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: headline,
    preheader: "One click to start your weekly what’s on email.",
    siteUrl,
    tone: "customer",
    body: kitStack([
      kitIntro("Weekly email", headline),
      kitText(escapeHtml(lead)),
      kitButtons(siteUrl, [{ label: NEWSLETTER_CONFIRM_BUTTON, href: link, kind: "primary", large: true }]),
      kitText(`${escapeHtml(validity)} ${escapeHtml(NEWSLETTER_IGNORE_LINE)}`, { muted: true }),
      kitFooter(footer),
    ]),
  });

  return { to, subject: subjectLine(NEWSLETTER_CONFIRM_SUBJECT), text, html, inlineImages: [ticketWordmarkImage()] };
}

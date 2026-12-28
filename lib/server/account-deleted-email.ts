import { SUPPORT_EMAIL } from "@/lib/contact";
import type { EmailMessage } from "./email";
import { kitFooter, kitFooterText, kitIntro, kitIntroText, kitLink, kitPage, kitStack, kitText } from "./email-kit";
import { escapeHtml } from "./email-layout";
import { ticketWordmarkImage } from "./email-ticket-layout";

/**
 * The note that confirms an account's deletion (docs/architecture.md,
 * "Account deletion"), on the shared layout (./email-kit.ts): sent once, to
 * the address the account had, after the account is gone. A notice, so no
 * button and no unsubscribe link; it names no one and links nowhere but
 * support, since there is no account left to open.
 */

export const ACCOUNT_DELETED_SUBJECT = "Your Sheltüh account is deleted";

const HEADING = "Your account is deleted";
const DONE = "Your Sheltüh account has been deleted, and you’re signed out everywhere.";
const TICKETS = "Tickets you’ve bought still work from the emails we sent you.";
const NOT_YOU = "If this wasn’t you, email";
const REASON = "You’re getting this email because a Sheltüh account with this address was deleted.";

export function buildAccountDeletedEmail(input: { to: string; siteUrl: string }): EmailMessage {
  const { to, siteUrl } = input;
  // The last line already says where to write, so the footer's "Need help?" is left out.
  const footer = { siteUrl, tone: "customer" as const, reason: REASON, help: false };
  const html = kitPage({
    title: ACCOUNT_DELETED_SUBJECT,
    preheader: TICKETS,
    siteUrl,
    tone: "customer",
    body: kitStack([
      kitIntro("Account", HEADING),
      kitStack(
        [
          kitText(escapeHtml(DONE), { lead: true }),
          kitText(escapeHtml(TICKETS)),
          kitText(`${escapeHtml(NOT_YOU)} ${kitLink(`mailto:${SUPPORT_EMAIL}`, escapeHtml(SUPPORT_EMAIL))}.`),
        ],
        24,
      ),
      kitFooter(footer),
    ]),
  });
  const text = [...kitIntroText("Account", HEADING), "", DONE, "", TICKETS, "", `${NOT_YOU} ${SUPPORT_EMAIL}.`, "", kitFooterText(footer)].join("\n");
  return { to, subject: ACCOUNT_DELETED_SUBJECT, text, html, inlineImages: [ticketWordmarkImage()] };
}

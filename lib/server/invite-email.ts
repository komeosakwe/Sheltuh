import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { EMAIL_DISPLAY } from "./email-display";
import { kitButtons, kitFooter, kitFooterText, kitHelpText, kitIntro, kitIntroText, kitLink, kitPage, kitStack, kitText } from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";

/**
 * The account invite email (docs/architecture.md, "Account invites"): an
 * admin set up an invite for someone who asked to join Sheltüh, as an
 * organiser or a member. Transactional, sent once per admin action (no
 * automatic reminders): why they're getting it, the one link, how long it
 * works, that ignoring it sets nothing up, the support address and the
 * Privacy Policy. Everything essential is real text. The brand look is
 * lib/server/email-kit.ts, shared with every email.
 */

/**
 * The invite page. The token is in the fragment (never sent to a server, so
 * it's not in logs or Referers), and the page changes nothing until a
 * button is pressed, so a mail scanner opening the link does nothing.
 */
export function inviteLink(siteUrl: string, token: string): string {
  return `${siteUrl}/invite#token=${token}`;
}

export function privacyLink(siteUrl: string): string {
  return `${siteUrl}/privacy`;
}

export interface InviteEmailInput {
  to: string;
  kind: "organiser" | "member";
  /** An organiser invite's organiser (as the admin entered it). */
  organiserName?: string;
  link: string;
  daysValid: number;
  siteUrl: string;
  /** The inviting admin's first name, when the sender knows it (a member invite's headline). The organiser design says "The Sheltüh team". */
  inviterName?: string;
}

/**
 * The organiser invite, to the owner's design, and the member invite in the same layout with its own words: the
 * label (the organiser's name), the headline over what the invite is, the one button, how long the link works and
 * why it came, that ignoring it sets nothing up, and the Privacy Policy. The design's footer gives no reason line:
 * the body says it.
 *
 * "is ready to set up … as an organiser", not the design's "has set up … as an organiser, ready for you": the organiser is
 * only made when the invite is accepted (private.accept_account_invite), as the "Didn't ask for this?" line says.
 */
export function buildInviteEmail(input: InviteEmailInput): EmailMessage {
  const { to, kind, link, daysValid, siteUrl } = input;
  const organiser = kind === "organiser";
  // Admin-entered: kept to one line.
  const organiserName = organiser && input.organiserName ? subjectLine(input.organiserName) : undefined;
  const inviter = input.inviterName ? subjectLine(input.inviterName) : "";
  const footer = { siteUrl, tone: "customer" as const };
  const display = { siteUrl, image: organiser ? EMAIL_DISPLAY.urIn : EMAIL_DISPLAY.youreInvited };

  const eyebrow = organiser ? organiserName || "Organiser invite" : "Invite";
  const headline = organiser ? "You’re invited to Sheltüh as an organiser." : inviter ? `${inviter} invited you to join Sheltüh.` : "You’re invited to join Sheltüh.";
  const what = organiser
    ? `The Sheltüh team is ready to set up ${organiserName || "your account"} as an organiser. Create your account (or sign in) with this email address to take it over and start listing events.`
    : "Sheltüh is where Melbourne finds its people — fashion, art, music, pop-ups and third spaces, with tickets in one place.";
  // Why, and that ignoring it sets nothing up (the invite is only ever sent once, on an admin's action).
  const why = `The link works for ${daysValid} days. You’re getting this because you asked us to set this up for you.`;
  const ignore = "Didn’t ask for this? Ignore this email: nothing is set up unless you open the link and accept.";
  const button = organiser ? "Accept the invite" : "Accept invite";

  const text = [
    ...kitIntroText(eyebrow, headline, { display }),
    "",
    what,
    "",
    `${button}: ${link}`,
    "",
    why,
    ignore,
    "",
    `How we handle your details: ${privacyLink(siteUrl)}`,
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: headline,
    preheader: organiser ? headline : "Your invite to Sheltüh.",
    siteUrl,
    tone: "customer",
    body: kitStack(
      [
        kitIntro(eyebrow, headline, { display }),
        kitText(escapeHtml(what), { lead: true }),
        { before: 22, html: kitButtons(siteUrl, [{ label: button, href: link, kind: "primary" }]) },
        kitText(escapeHtml(why)),
        kitText(escapeHtml(ignore), { muted: true }),
        kitText(`How we handle your details: ${kitLink(privacyLink(siteUrl), "Privacy Policy")}`, { muted: true }),
        kitFooter(footer),
      ],
      18,
    ),
  });

  const subject = organiserName ? `You're invited to Sheltüh: ${organiserName}` : "You're invited to Sheltüh";
  return { to, subject: subjectLine(subject), text, html, inlineImages: [ticketWordmarkImage()] };
}

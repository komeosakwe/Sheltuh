import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { EMAIL_DISPLAY } from "./email-display";
import { kitButtons, kitFooter, kitFooterText,  kitHelpText, kitHeroImage, kitIntro, kitIntroText, kitNotice, kitPage, kitStack, kitText } from "./email-kit";
import { ticketAssetUrl, ticketWordmarkImage } from "./email-ticket-layout";
import { ORGANISER_MEETING_HERO_PATH } from "./onboarding-email";
import { emailWeekdayTime } from "./ticket-email";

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
  /** The inviting admin's first name ("Kome"), when the sender knows it; left out: "The Sheltüh team". */
  inviterName?: string;
  /** When the link was made (its expiry is `daysValid` days after). */
  now?: Date;
}

/** The invite frames' photo (the organiser emails' festoon lights): hosted on the site's origin. */
export const INVITE_PHOTO_PATH = ORGANISER_MEETING_HERO_PATH;

/**
 * The member and organiser invites (Figma 578:12664 / 578:12870), in the Front page system: the festoon-lights
 * photo full bleed, the label, "You're invited." in Bootzy over the invite's own heading, what the invite is, a
 * section about the link, the one big button and the footer.
 */
export function buildInviteEmail(input: InviteEmailInput): EmailMessage {
  const { to, kind, link, daysValid, siteUrl } = input;
  // Admin-entered: kept to one line.
  const organiserName = kind === "organiser" && input.organiserName ? subjectLine(input.organiserName) : undefined;
  const inviter = input.inviterName ? subjectLine(input.inviterName) : "";
  const expiresAt = new Date((input.now ?? new Date()).getTime() + daysValid * 86_400_000);
  // Why, and that ignoring it sets nothing up (the invite is only ever sent once, on an admin's action).
  const why =
    "You’re getting this because you asked us to set this up for you. Didn’t ask for this? Ignore this email: nothing is set up unless you open the link and accept.";
  const footer = { siteUrl, tone: "customer" as const, reason: why };
  // The festoon lights full bleed under the header (d1's artwork slot); decorative.
  const photo = kitHeroImage(ticketAssetUrl(siteUrl, INVITE_PHOTO_PATH), "");
  const display = { siteUrl, image: EMAIL_DISPLAY.youreInvited };

  const organiser = kind === "organiser";
  const eyebrow = organiser ? "Organiser invite" : "Invite";
  const headline = organiser ? "You’re invited to organise on Sheltüh." : inviter ? `${inviter} invited you to join Sheltüh.` : "You’re invited to join Sheltüh.";
  const who = inviter ? `${inviter} from the Sheltüh team` : "The Sheltüh team";
  const what = organiser
    ? `${who} made you an organiser link${organiserName ? ` for ${organiserName}` : ""}. Open it to set up your organiser profile — you’re approved straight away, no application needed.`
    : "Sheltüh is where Melbourne finds its people — gigs, art, workshops and pop-ups, with tickets in one place.";
  const noticeTitle = organiser ? "Before you open it" : "About this invite";
  const noticeLines = organiser
    ? [
        `The link works once, for ${daysValid} days — until ${emailWeekdayTime(expiresAt)}.`,
        "Create your account (or sign in) with this email address to take it over.",
      ]
    : [
        `It works for ${daysValid} days and we won’t send reminders.`,
        `${inviter ? `${inviter} asked` : "You asked"} us to send this — you can ignore it and we won’t email you again.`,
      ];
  const button = organiser ? "Set up my organiser profile" : "Accept invite";

  const text = [
    ...kitIntroText(eyebrow, headline, { display }),
    "",
    what,
    "",
    noticeTitle.toUpperCase(),
    ...noticeLines,
    "",
    `${button}: ${link}`,
    "",
    `How we handle your details: ${privacyLink(siteUrl)}`,
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: headline,
    preheader: organiserName ? `${organiserName} is ready for you on Sheltüh.` : "Your invite to Sheltüh.",
    siteUrl,
    tone: "customer",
    hero: photo,
    body: kitStack([
      kitIntro(eyebrow, headline, { display }),
      kitText(escapeHtml(what)),
      kitNotice(noticeTitle, noticeLines.map(escapeHtml)),
      kitButtons(siteUrl, [{ label: button, href: link, kind: "primary", large: true }]),
      kitFooter(footer),
    ]),
  });

  const subject = organiserName ? `You're invited to Sheltüh: ${organiserName}` : "You're invited to Sheltüh";
  return { to, subject: subjectLine(subject), text, html, inlineImages: [ticketWordmarkImage()] };
}

import { EMAIL_DISPLAY } from "./email-display";
import { organiserPageLink, publicEventUrl } from "@/lib/event-url";
import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { kitButtons, kitChips, kitFooter, kitFooterText, kitHelpText, kitIntro, kitIntroText, kitLinkLine, kitPage, kitStack, kitText } from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
import type { EventRecord } from "./types";
import { emailSummaryCard } from "./ticket-email";

/**
 * "New from {organiser}": the email a member chose (when following) to get
 * when an organiser they follow publishes new events (docs/architecture.md,
 * "Following organisers"). At most one a day per organiser per member; it
 * lists every event announced since the last one. The brand look is shared
 * with every email (lib/server/email-kit.ts). Every email carries its own
 * unsubscribe link (a page that POSTs the fragment's token), in the body and
 * as `List-Unsubscribe` (Spam Act 2003: a functional unsubscribe facility).
 */

/** Most events one email lists (the rest: "and N more" with the organiser's page). */
export const FOLLOWER_EMAIL_MAX_EVENTS = 6;

/** The unsubscribe link: a page that POSTs the fragment's token when its button is pressed (as the waitlist's). */
export function followerUnsubscribeLink(siteUrl: string, token: string): string {
  return `${siteUrl}/following/unsubscribe#token=${token}`;
}

/** Most organisers "More from people you follow" lists. */
export const FOLLOWER_EMAIL_MAX_ALSO_FOLLOWING = 3;

/**
 * `events`: the new events still published and
 * upcoming, soonest first (at least one). `total`: how many there are in all (more than `events` when the list was
 * cut at FOLLOWER_EMAIL_MAX_EVENTS). `alsoFollowing`: other organisers the member follows, for "More from people you
 * follow" (none: no such block).
 */
export function buildFollowerNewEventsEmail(input: {
  to: string;
  organiserName: string;
  organiserId: string;
  /** Their page's address, when they have one (linked over the id). */
  organiserSlug?: string;
  events: EventRecord[];
  total: number;
  siteUrl: string;
  unsubscribeLink: string;
  alsoFollowing?: ReadonlyArray<{ id: string; name: string; slug?: string | null }>;
}): EmailMessage {
  const { to, events, total, siteUrl, unsubscribeLink } = input;
  // Organiser-supplied: kept to one line, so it can't bend the subject header.
  const organiserName = subjectLine(input.organiserName);
  const organiserLink = organiserPageLink(siteUrl, input.organiserId, input.organiserSlug);
  const heading = total === 1 ? "A new event from people you follow." : `${total} new events from people you follow.`;
  const lead = `${organiserName} just announced ${total === 1 ? "this" : "these"}. Tickets are on sale now.`;
  const more = total - events.length;
  const also = (input.alsoFollowing ?? [])
    .slice(0, FOLLOWER_EMAIL_MAX_ALSO_FOLLOWING)
    .map((o) => ({ label: subjectLine(o.name), href: organiserPageLink(siteUrl, o.id, o.slug ?? undefined) }))
    .filter((o) => o.label !== "");
  // The token turns these emails off (the follow stays): "Unfollow" is the organiser's page, where the follow
  // button is; "Stop these emails" in the footer is the one-click way out.
  const unfollowLabel = `Unfollow ${organiserName}`;
  const footer = {
    siteUrl,
    tone: "customer" as const,
    reason: `You’re getting this because you follow ${organiserName} on Sheltüh and asked to hear about their new events.`,
    reasonLink: { label: "Stop these emails", href: unsubscribeLink, after: " (you’ll still follow them)." },
  };
  const cards = events.map((event) => {
    const href = publicEventUrl(event.slug, siteUrl);
    return emailSummaryCard(event, siteUrl, { viewLink: { label: "View event", href } });
  });

  const text = [
    ...kitIntroText(`From ${organiserName}`, heading, { display: { siteUrl, image: EMAIL_DISPLAY.newEvents } }),
    "",
    lead,
    "",
    ...cards.flatMap((c) => [...c.text, ""]),
    ...(more > 0 ? [`And ${more} more on ${organiserName}’s page.`] : []),
    `See all events: ${organiserLink}`,
    "",
    ...(also.length ? ["More from people you follow:", ...also.map((o) => `${o.label}: ${o.href}`), ""] : []),
    `${unfollowLabel}: ${organiserLink}`,
    "",
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: heading,
    preheader: events.map((event) => subjectLine(event.title)).join(" · "),
    siteUrl,
    tone: "customer",
    body: kitStack([
      kitIntro(`From ${organiserName}`, heading, { display: { siteUrl, image: EMAIL_DISPLAY.newEvents } }),
      { before: 18, html: kitText(escapeHtml(lead), { lead: true }) },
      ...cards.map((c, i) => ({ before: i === 0 ? 28 : 14, html: c.html })),
      more > 0 ? kitText(escapeHtml(`And ${more} more on ${organiserName}’s page.`), { muted: true }) : "",
      kitButtons(siteUrl, [{ label: "See all events", href: organiserLink, kind: "primary" }]),
      also.length ? kitChips("More from people you follow", also) : "",
      kitLinkLine(unfollowLabel, organiserLink),
      kitFooter(footer),
    ]),
  });

  return {
    to,
    subject: subjectLine(total === 1 ? `New from ${organiserName}: ${events[0].title}` : `${total} new events from ${organiserName}`),
    text,
    html,
    headers: { "List-Unsubscribe": `<${unsubscribeLink}>` },
    inlineImages: [ticketWordmarkImage()],
  };
}

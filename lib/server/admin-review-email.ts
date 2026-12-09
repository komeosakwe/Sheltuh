import type { StateCode } from "@/lib/time-zones";
import { subjectLine, type EmailMessage } from "./email";
import { isPlainEmailAddress } from "./email-address";
import {
  KIT,
  kitArrowImage,
  kitBody,
  kitButtons,
  kitFooter,
  kitFooterText,
  kitHeader,
  kitHelp,
  kitHelpText,
  kitHero,
  kitNotice,
  kitPage,
  kitStack,
} from "./email-kit";
import { escapeHtml } from "./email-layout";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { formatTicketDate, formatTicketTime, type EventZone } from "./ticket-email";

/**
 * The admins' "waiting for your review" emails (docs/architecture.md, "Admin
 * review emails"): an event an organiser submitted (or resubmitted) for
 * review, and an organiser application (new or resubmitted); and the
 * "an organiser published an event" email (an approved organiser's event
 * that went live without review, for admins to check after the fact); and
 * the "an organiser joined with a link" email (an organiser link made an
 * approved organiser, or approved a pending application); and the "a host
 * asked to delete their account" email (a host's deletion request). Internal and
 * transactional: no marketing, no tracking, nothing about buyers. Only what
 * an admin needs to know something is waiting (the event's title, its
 * organiser's name and its start; the applicant's organiser name) and the
 * link to the queue, where everything else is.
 *
 * Built on the 1120 email kit (lib/server/email-kit.ts) in Latte's organiser
 * shell (no admin email was drawn; the closest frames are A3 to A5): the
 * warm grey page, the wordmark, the black hero, the organiser's own text in
 * an outlined box under "As submitted by the organiser:", the orange button,
 * "Need help?" and the shared footer. The only images are inline (cid): the
 * wordmark and the button's arrow. Nothing remote, no tracking.
 *
 * The subjects and preheaders are fixed: an applicant's or organiser's own
 * text (an event title, an organiser name) never goes in them, so it can't
 * be used to send admins a convincing message from our signed address. It
 * appears only in the body, labelled as what the organiser submitted.
 */

/** Most addresses read from ADMIN_NOTIFY_EMAILS (the rest are ignored). */
export const MAX_ADMIN_NOTIFY_EMAILS = 20;

/**
 * ADMIN_NOTIFY_EMAILS: a comma-separated list of plain addresses. Blank
 * entries are skipped, invalid ones ignored (`ignored` counts them, so the
 * caller can log how many without logging what), repeats (ignoring case)
 * kept once, at most MAX_ADMIN_NOTIFY_EMAILS.
 */
export function parseAdminNotifyEmails(value: string | undefined): { emails: string[]; ignored: number } {
  const emails: string[] = [];
  const seen = new Set<string>();
  let ignored = 0;
  for (const raw of (value ?? "").split(",")) {
    const email = raw.trim();
    if (email === "") continue;
    if (!isPlainEmailAddress(email) || emails.length >= MAX_ADMIN_NOTIFY_EMAILS) {
      ignored += 1;
      continue;
    }
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    emails.push(email);
  }
  return { emails, ignored };
}

/** The event review queue, filtered to events waiting for review. */
export function eventReviewQueueLink(siteUrl: string): string {
  return `${siteUrl}/admin/events?status=pending_review`;
}

/**
 * The published events queue's "recently published" view (events that went
 * live in the last 14 days, newest first: GET /api/admin/events?recent=1).
 * Until the admin UI has that view, the link opens the published list.
 */
export function recentlyPublishedQueueLink(siteUrl: string): string {
  return `${siteUrl}/admin/events?status=published&view=recent`;
}

/** The organiser applications queue (it opens on pending applications). */
export function organiserReviewQueueLink(siteUrl: string): string {
  return `${siteUrl}/admin/organisers`;
}

/** The approved organisers list (where one who joined with a link is, with its log). */
export function approvedOrganisersLink(siteUrl: string): string {
  return `${siteUrl}/admin/organisers?status=approved`;
}

/**
 * "Saturday 6 March 2027, 8:00 pm AEDT": when the event starts, in its zone
 * (`where`; Melbourne by default: "Saturday 6 March 2027, 8:00 pm Perth time (AWST)").
 */
export function reviewEventStart(startsAt: string, where: EventZone = {}): string {
  return `${formatTicketDate(startsAt, undefined, where)}, ${formatTicketTime(startsAt, undefined, where)}`;
}

/** Why an admin got the email (the footer's reason line). */
const REASON = "You’re getting this because you’re a Sheltüh admin.";

/** The label over the organiser's own text, so it never reads as ours. */
const SUBMITTED_LABEL = "As submitted by the organiser:";
const PREHEADER = "Open the review queue to approve or reject it.";

/** One line of the organiser's own text: "Title: " then the value (plain text). */
interface SubmittedLine {
  label: string;
  value: string;
}

interface AdminEmail {
  /** The heading as one line (the title tag and the plain text's first line). */
  headline: string;
  /** The hero: the eyebrow and the headline over two lines (white, then orange). */
  hero: { eyebrow: string; line1: string; line2: string };
  preheader: string;
  /** An optional lead paragraph (plain text). */
  lead?: string;
  submitted: ReadonlyArray<SubmittedLine>;
  /** The button's label, and the plain text's "{action}: {link}". */
  button: { label: string; href: string; action: string };
  siteUrl: string;
}

/** The HTML and plain text of one admin email: the same content, in the same order. */
function renderAdminEmail(e: AdminEmail): { text: string; html: string } {
  const footer = { siteUrl: e.siteUrl, tone: "organiser" as const, reason: REASON };
  const text = [
    e.headline,
    "",
    ...(e.lead ? [e.lead, ""] : []),
    SUBMITTED_LABEL,
    ...e.submitted.map((l) => `${l.label}${l.value}`),
    "",
    `${e.button.action}: ${e.button.href}`,
    "",
    kitHelpText("organiser"),
    "",
    kitFooterText(footer),
  ].join("\n");

  // The label muted, the organiser's own words black.
  const lines = e.submitted.map((l) => `${escapeHtml(l.label)}<span style="color:${KIT.black}">${escapeHtml(l.value)}</span>`);
  const html = kitPage({
    title: e.headline,
    preheader: e.preheader,
    siteUrl: e.siteUrl,
    tone: "organiser",
    body: kitStack([
      kitHeader(),
      kitHero(e.hero),
      e.lead ? kitBody("", [e.lead]) : "",
      kitNotice(SUBMITTED_LABEL, lines),
      kitButtons(e.siteUrl, [{ label: e.button.label, href: e.button.href, kind: "primary" }], { hug: true, inlineArrow: true }),
      kitHelp("organiser"),
      kitFooter(footer),
    ]),
  });
  return { text, html };
}

/** The event's lines as the organiser submitted them. */
function eventLines(title: string, organiserName: string, starts: string): SubmittedLine[] {
  return [
    { label: "Title: ", value: title },
    { label: "Organiser: ", value: organiserName },
    { label: "Starts ", value: starts },
  ];
}

/** "Event submitted for review" (or "resubmitted"), to one admin. */
export function buildEventReviewEmail(input: {
  to: string;
  title: string;
  organiserName: string;
  startsAt: string;
  /** The event's zone and state (absent: Melbourne). */
  timeZone?: string;
  state?: StateCode | null;
  resubmitted: boolean;
  siteUrl: string;
}): EmailMessage {
  const { to, siteUrl, resubmitted } = input;
  // Organiser-supplied: kept to one line each.
  const title = subjectLine(input.title);
  const organiserName = subjectLine(input.organiserName);
  const starts = reviewEventStart(input.startsAt, { timeZone: input.timeZone, state: input.state });
  const link = eventReviewQueueLink(siteUrl);
  const headline = resubmitted ? "An event was resubmitted for review" : "An event is waiting for review";

  const { text, html } = renderAdminEmail({
    headline,
    hero: {
      eyebrow: "Event review",
      line1: resubmitted ? "An event was resubmitted" : "An event is waiting",
      line2: "for review",
    },
    preheader: PREHEADER,
    submitted: eventLines(title, organiserName, starts),
    button: { label: "Open the review queue", href: link, action: "Review it" },
    siteUrl,
  });

  const subject = resubmitted ? "Event resubmitted for review" : "Event submitted for review";
  return { to, subject, text, html, inlineImages: [ticketWordmarkImage(), kitArrowImage()] };
}

const PUBLISHED_PREHEADER = "It's live now. Open the list to check it, or unpublish it.";
const PUBLISHED_LEAD = "It went live without review. Check it, and unpublish it if it shouldn't be on Sheltüh.";

/**
 * "Event published by an organiser", to one admin: an approved organiser's
 * event went live without review. The title, the organiser's name, when it
 * starts (in the event's zone) and where its tickets are: "on Sheltüh", or
 * "sold on {host}" for an external ticket link (the link's host as the
 * browser shows it, punycode included, never the organiser's wording). No
 * description, venue or buyer data.
 */
export function buildEventPublishedEmail(input: {
  to: string;
  title: string;
  organiserName: string;
  startsAt: string;
  /** The event's zone and state (absent: Melbourne). */
  timeZone?: string;
  state?: StateCode | null;
  /** The external ticket link's host; absent for Sheltüh ticketing. */
  ticketHost?: string;
  siteUrl: string;
}): EmailMessage {
  const { to, siteUrl } = input;
  // Organiser-supplied: kept to one line each.
  const title = subjectLine(input.title);
  const organiserName = subjectLine(input.organiserName);
  const starts = reviewEventStart(input.startsAt, { timeZone: input.timeZone, state: input.state });
  const tickets = input.ticketHost ? `sold on ${subjectLine(input.ticketHost)}` : "on Sheltüh";
  const link = recentlyPublishedQueueLink(siteUrl);
  const headline = "An organiser published an event";

  const { text, html } = renderAdminEmail({
    headline,
    hero: { eyebrow: "Published event", line1: "An organiser published", line2: "an event" },
    preheader: PUBLISHED_PREHEADER,
    lead: PUBLISHED_LEAD,
    submitted: [...eventLines(title, organiserName, starts), { label: "Tickets: ", value: tickets }],
    button: { label: "Open recently published events", href: link, action: "Check it" },
    siteUrl,
  });

  return { to, subject: "Event published by an organiser", text, html, inlineImages: [ticketWordmarkImage(), kitArrowImage()] };
}

/** "Organiser application to review", to one admin (a new application or a resubmitted one). */
export function buildOrganiserReviewEmail(input: { to: string; organiserName: string; siteUrl: string }): EmailMessage {
  const { to, siteUrl } = input;
  const organiserName = subjectLine(input.organiserName);
  const link = organiserReviewQueueLink(siteUrl);
  const headline = "An organiser application is waiting for review";

  const { text, html } = renderAdminEmail({
    headline,
    hero: { eyebrow: "Organiser review", line1: "An organiser application", line2: "is waiting for review" },
    preheader: PREHEADER,
    submitted: [{ label: "Organiser name: ", value: organiserName }],
    button: { label: "Open the organiser queue", href: link, action: "Review it" },
    siteUrl,
  });

  return { to, subject: "Organiser application to review", text, html, inlineImages: [ticketWordmarkImage(), kitArrowImage()] };
}

const JOINED_PREHEADER = "They're approved now. Open the list to check their profile.";
const JOINED_LEAD =
  "They used an organiser link, so they're approved without review. Check their profile, and take it down if it shouldn't be on Sheltüh.";

/**
 * "Organiser joined with a link", to one admin: an organiser link made an
 * approved organiser (or approved a pending application). The organiser's
 * name only (labelled as theirs), and the link to the approved organisers.
 */
export function buildOrganiserJoinedEmail(input: { to: string; organiserName: string; siteUrl: string }): EmailMessage {
  const { to, siteUrl } = input;
  const organiserName = subjectLine(input.organiserName);
  const link = approvedOrganisersLink(siteUrl);
  const headline = "An organiser joined with a link";

  const { text, html } = renderAdminEmail({
    headline,
    hero: { eyebrow: "Organiser link", line1: "An organiser joined", line2: "with a link" },
    preheader: JOINED_PREHEADER,
    lead: JOINED_LEAD,
    submitted: [{ label: "Organiser name: ", value: organiserName }],
    button: { label: "Open approved organisers", href: link, action: "Check it" },
    siteUrl,
  });

  return { to, subject: "Organiser joined with a link", text, html, inlineImages: [ticketWordmarkImage(), kitArrowImage()] };
}

const DELETION_REQUEST_PREHEADER = "Close their host page, then delete the account.";

/**
 * "Host asked to delete their account", to one admin: a host (an account
 * whose organiser has a Stripe account or events) asked for their account to
 * be deleted (POST /api/me/account-deletion; docs/architecture.md, "Account
 * deletion", "Host requests"). The request's number in the lead
 * (`requestId`, private.account_deletion_requests.id: support finds it in
 * the queue by it), the organiser's name (labelled as theirs;
 * null when the account has no organiser any more), when they asked, and the
 * date they were told it would be done by (`dueBy`: requestedAt +
 * lib/account-deletion.ts HOST_DELETION_DAYS), both as dates in Melbourne.
 * Never the account's email or id: support reads them from the queue
 * (docs/supabase-setup.md, "Host deletion requests"). The button opens the
 * approved organisers list, where the host page is.
 */
export function buildAccountDeletionRequestEmail(input: {
  to: string;
  requestId: string;
  organiserName: string | null;
  requestedAt: string;
  dueBy: string;
  siteUrl: string;
}): EmailMessage {
  const { to, siteUrl } = input;
  const organiserName = input.organiserName === null ? "none (no host page any more)" : subjectLine(input.organiserName);
  const link = approvedOrganisersLink(siteUrl);
  const headline = "A host asked to delete their account";
  const lead =
    `Request ${input.requestId}. They asked on ${formatTicketDate(input.requestedAt)}, and we told them it would be done by ` +
    `${formatTicketDate(input.dueBy)}. Close their host page, then delete the account: the steps are in ` +
    `docs/supabase-setup.md, “Host deletion requests”. If they cancel first, the request leaves the queue.`;

  const { text, html } = renderAdminEmail({
    headline,
    hero: { eyebrow: "Account deletion", line1: "A host asked to delete", line2: "their account" },
    preheader: DELETION_REQUEST_PREHEADER,
    lead,
    submitted: [{ label: "Organiser name: ", value: organiserName }],
    button: { label: "Open approved organisers", href: link, action: "Find them" },
    siteUrl,
  });

  return { to, subject: "Host asked to delete their account", text, html, inlineImages: [ticketWordmarkImage(), kitArrowImage()] };
}

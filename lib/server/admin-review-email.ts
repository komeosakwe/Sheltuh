import { formatDayMonth } from "@/lib/format";
import type { StateCode } from "@/lib/time-zones";
import { subjectLine, type EmailMessage } from "./email";
import { isPlainEmailAddress } from "./email-address";
import { EMAIL_DISPLAY, type EmailDisplay } from "./email-display";
import { KIT_COMPANY_LINE, kitHelpText } from "./email-kit";
import {
  type AdminButton,
  type AdminDot,
  ADMIN_FOOTER_LINE,
  adminBox,
  adminButtons,
  adminFooter,
  adminIntro,
  adminPage,
  adminPath,
  type AdminRow,
  adminSubmittedRows,
  adminRowsText,
} from "./email-admin-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { emailDateLine, emailWeekdayTime, formatTicketDate, formatTicketTime, type EventZone } from "./ticket-email";

/**
 * The admins' "waiting for your review" emails (docs/architecture.md, "Admin
 * review emails"): an event an organiser submitted (or resubmitted) for
 * review, and an organiser application (new or resubmitted); and the
 * "an organiser published an event" email (an approved organiser's event
 * that went live without review, for admins to check after the fact); and
 * the "an organiser joined with a link" email (an organiser link made an
 * approved organiser, or approved a pending application); and the "a host
 * asked to delete their account" email (a host's deletion request). Internal and
 * transactional: no marketing, no tracking, nothing about buyers, and no
 * address or link of anyone's (not the organiser's contact email, website or
 * handle, nor the admin who made a link): only what an admin needs to judge
 * what's waiting (the event's title, organiser, dates, venue and suburb,
 * tickets; the applicant's name and categories; counts and times) and the
 * link to Admin, where everything else is.
 *
 * To the owner's Dec 2026 designs ("Event submitted", "Event published",
 * "Organiser application"; the pieces in lib/server/email-admin-kit.ts, and the
 * two undrawn emails in the same style). The headlines and the dots come from
 * the site, the same files for everyone; nothing tracks.
 *
 * The subjects and preheaders are fixed: an applicant's or organiser's own
 * text (an event title, an organiser name) never goes in them, so it can't
 * be used to send admins a convincing message from our signed address. It
 * appears only in the body, in the rows under "As submitted by the
 * organiser:". The headings are fixed wording too (each is an image, and also
 * the title tag).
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

/** The admin's approved organisers, searched for one organiser's name. */
export function adminOrganiserLink(siteUrl: string, organiserName: string): string {
  return `${siteUrl}/admin/organisers?status=approved&q=${encodeURIComponent(organiserName)}`;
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
export const ADMIN_EMAIL_REASON = "You’re getting this because you’re a Sheltüh admin.";
const PREHEADER = "Open the review queue to approve or reject it.";

/** A time as the admin rows write it: "Wed 25 Nov, 2:14 pm" (Melbourne), or null for a bad value. */
function at(value: string | undefined): string | null {
  return value && !Number.isNaN(Date.parse(value)) ? emailWeekdayTime(value) : null;
}

/** "Sat 12 Dec · 6–10 pm", in the event's zone. */
function dateLine(startsAt: string, endsAt: string | undefined, where: EventZone): string {
  return emailDateLine({ startsAt, ...(endsAt ? { endsAt } : {}), ...where });
}

/** The caption over the rows that hold the organiser's own text, so it never reads as ours. */
const SUBMITTED_LABEL = "As submitted by the organiser:";

interface AdminEmailParts {
  /** The headline's image; its alt text is the title tag too. Fixed wording only: never an organiser's text. Without an image (`path`), it's set as text. */
  display: EmailDisplay | { path?: undefined; alt: string };
  preheader: string;
  dot: AdminDot;
  status: string;
  lead?: string;
  rows: AdminRow[];
  /** Rows the design doesn't draw: in the plain text alone, after `rows`. */
  textRows?: AdminRow[];
  box?: { title: string; lines: string[] };
  buttons: AdminButton[];
  /** "In Admin: …" under the buttons. Without it the email ends as the published and application designs do: "Need help?" and the public footer line. */
  path?: string;
  siteUrl: string;
}

/** The HTML and plain text of one admin email (lib/server/email-admin-kit.ts): the same content, in the same order. */
function renderAdminEmail(e: AdminEmailParts): { text: string; html: string } {
  const headline = e.display.alt;
  const image = e.display.path === undefined ? undefined : e.display;
  const text = [
    e.status,
    headline,
    ...(e.lead ? [e.lead] : []),
    "",
    SUBMITTED_LABEL,
    ...adminRowsText([...e.rows, ...(e.textRows ?? [])]),
    ...(e.box ? ["", e.box.title.toUpperCase(), ...e.box.lines] : []),
    "",
    ...e.buttons.map((b) => `${b.label}: ${b.href}`),
    ...(e.path ? [`In Admin: ${e.path}`] : ["", kitHelpText("organiser")]),
    "",
    ADMIN_EMAIL_REASON,
    e.path ? ADMIN_FOOTER_LINE : KIT_COMPANY_LINE,
  ].join("\n");
  const html = adminPage({
    title: headline,
    preheader: e.preheader,
    siteUrl: e.siteUrl,
    blocks: [
      adminIntro({ dot: e.dot, status: e.status, heading: headline, ...(image ? { display: { siteUrl: e.siteUrl, image } } : {}), ...(e.lead ? { lead: e.lead } : {}) }),
      { before: 32, html: adminSubmittedRows(SUBMITTED_LABEL, e.rows) },
      e.box ? { before: 32, html: adminBox(e.box.title, e.box.lines) } : "",
      adminButtons(e.buttons),
      { before: 14, html: e.path ? adminPath(e.path) : "" },
      { before: e.path ? 48 : 14, html: adminFooter(ADMIN_EMAIL_REASON, { publicLine: !e.path }) },
    ],
  });
  return { text, html };
}

/** "2nd", "3rd", "4th": a resubmission's try. */
function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
}

/** The organiser row: "Here & Now Collective · approved 2 Nov" (mono when it has the date). */
function organiserRow(organiserName: string, approvedAt: string | undefined): AdminRow {
  return approvedAt && !Number.isNaN(Date.parse(approvedAt))
    ? { label: "Organiser", value: `${organiserName} · approved ${formatDayMonth(approvedAt)}` }
    : { label: "Organiser", value: organiserName };
}

/**
 * "Event submitted" (the owner's design) or "Event resubmitted" (the same, with what was asked for), to one admin. The extra
 * facts are optional (the sender reads what it has): the venue, the tickets line, when the organiser was
 * approved, their followers, when it was submitted, which try it is and what the admin asked for last time.
 */
export function buildEventReviewEmail(input: {
  to: string;
  title: string;
  organiserName: string;
  startsAt: string;
  endsAt?: string;
  /** The event's zone and state (absent: Melbourne). */
  timeZone?: string;
  state?: StateCode | null;
  resubmitted: boolean;
  siteUrl: string;
  /** "Interconnect Studio, Coburg North". */
  venue?: string;
  /** "120 · from A$19.50 · buyer pays fee". */
  tickets?: string;
  organiserApprovedAt?: string;
  /** The organiser's followers who get new-event emails. */
  followers?: number;
  submittedAt?: string;
  /** Which submission this is (2 for the second). */
  resubmission?: number;
  /** The reason an admin gave when they last rejected or unpublished it. */
  askedFor?: string;
}): EmailMessage {
  const { to, siteUrl, resubmitted } = input;
  // Organiser-supplied: kept to one line each.
  const title = subjectLine(input.title);
  const organiserName = subjectLine(input.organiserName);
  const where = { timeZone: input.timeZone, state: input.state };
  const submitted = at(input.submittedAt);
  const tryLabel = input.resubmission && input.resubmission > 1 ? ` · ${ordinal(input.resubmission)} try` : "";
  const followers = input.followers !== undefined && input.followers >= 0 ? input.followers : undefined;
  const lead = resubmitted
    ? undefined
    : followers === 0
      ? "Approving publishes it. The organiser has no followers to email yet."
      : followers !== undefined
      ? `Approving publishes it and emails the organiser’s ${followers} ${followers === 1 ? "follower" : "followers"}.`
      : "Approving publishes it.";
  const rows: AdminRow[] = [
    { label: "Event", value: title },
    organiserRow(organiserName, input.organiserApprovedAt),
    { label: "Date", value: dateLine(input.startsAt, input.endsAt, where) },
    ...(!resubmitted && input.venue ? [{ label: "Venue", value: subjectLine(input.venue) }] : []),
    ...(!resubmitted && input.tickets ? [{ label: "Tickets", value: input.tickets }] : []),
    ...(submitted ? [{ label: resubmitted ? "Resubmitted" : "Submitted", value: `${submitted}${resubmitted ? tryLabel : ""}` }] : []),
  ];
  const asked = input.askedFor ? subjectLine(input.askedFor) : "";
  const queue = eventReviewQueueLink(siteUrl);
  const buttons: AdminButton[] = resubmitted
    ? [{ label: "Review changes", href: queue, kind: "primary" }]
    : [
        { label: "Review event", href: queue, kind: "primary" },
        { label: "Open organiser", href: adminOrganiserLink(siteUrl, organiserName), kind: "secondary" },
      ];
  const { text, html } = renderAdminEmail({
    display: resubmitted ? EMAIL_DISPLAY.adminEventResubmitted : EMAIL_DISPLAY.adminEventSubmitted,
    preheader: resubmitted ? PREHEADER : "Approving publishes it.",
    dot: "orange",
    status: resubmitted ? "Event resubmitted · Needs review" : "Event submitted · Needs review",
    ...(lead ? { lead } : {}),
    rows,
    ...(resubmitted && asked
      ? { box: { title: "What changed", lines: [`You asked: “${asked}”`, "Open the event to see what they changed."] } }
      : {}),
    buttons,
    path: "Admin → Events → Waiting for review",
    siteUrl,
  });
  const subject = resubmitted ? "Event resubmitted for review" : "Event submitted for review";
  return { to, subject, text, html, inlineImages: [ticketWordmarkImage()] };
}

const PUBLISHED_PREHEADER = "It went live without review.";

/**
 * "Event published" (the owner's design), to one admin: an approved organiser's event went live without review.
 * The title links to the event's page; when it was published and how many followers were emailed are in the plain
 * text alone (the design has neither). The
 * tickets row says where they're sold: "on Sheltüh", or "Sold on {host}" for an external ticket link (the link's
 * host as the browser shows it, never the organiser's wording).
 */
export function buildEventPublishedEmail(input: {
  to: string;
  title: string;
  organiserName: string;
  startsAt: string;
  endsAt?: string;
  /** The event's zone and state (absent: Melbourne). */
  timeZone?: string;
  state?: StateCode | null;
  /** The external ticket link's host; absent for Sheltüh ticketing. */
  ticketHost?: string;
  siteUrl: string;
  /** When it went live. */
  publishedAt?: string;
  /** The organiser's followers who get new-event emails. */
  followers?: number;
  /** The event's public page. */
  eventUrl?: string;
}): EmailMessage {
  const { to, siteUrl } = input;
  const title = subjectLine(input.title);
  const organiserName = subjectLine(input.organiserName);
  const where = { timeZone: input.timeZone, state: input.state };
  const tickets = input.ticketHost ? `Sold on ${subjectLine(input.ticketHost)}` : "on Sheltüh";
  const published = at(input.publishedAt);
  const rows: AdminRow[] = [
    { label: "Title", value: title, ...(input.eventUrl ? { href: input.eventUrl } : {}) },
    { label: "Organiser", value: organiserName },
    { label: "Starts", value: reviewEventStart(input.startsAt, where) },
    { label: "Tickets", value: tickets },
  ];
  const textRows: AdminRow[] = [
    ...(published ? [{ label: "Published", value: published }] : []),
    ...(input.followers !== undefined && input.followers >= 0 ? [{ label: "Followers emailed", value: String(input.followers) }] : []),
  ];
  const queue = recentlyPublishedQueueLink(siteUrl);
  const { text, html } = renderAdminEmail({
    display: EMAIL_DISPLAY.adminEventPublished,
    preheader: PUBLISHED_PREHEADER,
    dot: "green",
    status: "Published event",
    lead: "It went live without review. Check it, and unpublish it if it shouldn’t be on Sheltüh.",
    rows,
    textRows,
    buttons: [{ label: "Open recently published events", href: queue, kind: "primary" }],
    siteUrl,
  });
  return { to, subject: "Event published by an organiser", text, html, inlineImages: [ticketWordmarkImage()] };
}

/** An organiser's application as the admin email shows it (all optional; plain text). */
export interface ApplicationFacts {
  categories?: string;
  appliedAt?: string;
}

/** "Organiser application" (the owner's design), to one admin (a new application or a resubmitted one). What they make and when they applied are in the plain text alone (the design has the name only). */
export function buildOrganiserReviewEmail(input: { to: string; organiserName: string; siteUrl: string; application?: ApplicationFacts }): EmailMessage {
  const { to, siteUrl } = input;
  const organiserName = subjectLine(input.organiserName);
  const a = input.application ?? {};
  const applied = at(a.appliedAt);
  const rows: AdminRow[] = [
    { label: "Organiser name", value: organiserName },
  ];
  const textRows: AdminRow[] = [
    ...(a.categories ? [{ label: "Categories", value: subjectLine(a.categories) }] : []),
    ...(applied ? [{ label: "Applied", value: applied }] : []),
  ];
  const { text, html } = renderAdminEmail({
    display: EMAIL_DISPLAY.adminApplication,
    preheader: EMAIL_DISPLAY.adminApplication.alt,
    dot: "orange",
    status: "Organiser review",
    rows,
    textRows,
    buttons: [{ label: "Open the organiser queue", href: organiserReviewQueueLink(siteUrl), kind: "primary" }],
    siteUrl,
  });
  return { to, subject: "Organiser application to review", text, html, inlineImages: [ticketWordmarkImage()] };
}

const JOINED_PREHEADER = "They're approved now. Open the list to check their profile.";

/** "Organiser joined", to one admin: an organiser link made an approved organiser (or approved a pending application). */
export function buildOrganiserJoinedEmail(input: {
  to: string;
  organiserName: string;
  siteUrl: string;
  linkMadeAt?: string;
  joinedAt?: string;
  /** How many events they have. */
  events?: number;
}): EmailMessage {
  const { to, siteUrl } = input;
  const organiserName = subjectLine(input.organiserName);
  const made = at(input.linkMadeAt);
  const joined = at(input.joinedAt);
  const rows: AdminRow[] = [
    { label: "Organiser", value: organiserName },
    ...(made ? [{ label: "Link made", value: made }] : []),
    ...(joined ? [{ label: "Joined", value: joined }] : []),
    ...(input.events !== undefined && input.events >= 0 ? [{ label: "Events", value: input.events === 0 ? "None yet" : String(input.events) }] : []),
  ];
  const { text, html } = renderAdminEmail({
    display: EMAIL_DISPLAY.adminOrganiserJoined,
    preheader: JOINED_PREHEADER,
    dot: "green",
    status: "Organiser joined",
    lead: "They used an organiser link, so they were approved straight away.",
    rows,
    buttons: [{ label: "View organiser", href: approvedOrganisersLink(siteUrl), kind: "primary" }],
    path: "Admin → Invites → Links made",
    siteUrl,
  });
  return { to, subject: "Organiser joined with a link", text, html, inlineImages: [ticketWordmarkImage()] };
}

const DELETION_REQUEST_PREHEADER = "Reply to them about closing their host page and account.";

/**
 * "Host asked to delete their account", to one admin: a host (an account
 * whose organiser has a Stripe account or events) asked for their account to
 * be deleted (POST /api/me/account-deletion; docs/architecture.md, "Account
 * deletion", "Host requests"). The request's number in the lead
 * (`requestId`, private.account_deletion_requests.id: support finds it in
 * the queue by it), the organiser's name (labelled as theirs;
 * null when the account has no organiser any more), when they asked, and the
 * date they were told they'd have a reply by (`replyBy`: requestedAt +
 * lib/account-deletion.ts HOST_REPLY_DAYS), both as dates in Melbourne.
 * Never the account's email or id: support reads them from the queue
 * (docs/supabase-setup.md, "Host deletion requests"). The button opens the
 * approved organisers list, where the host page is.
 */
export function buildAccountDeletionRequestEmail(input: {
  to: string;
  requestId: string;
  organiserName: string | null;
  requestedAt: string;
  replyBy: string;
  siteUrl: string;
}): EmailMessage {
  const { to, siteUrl } = input;
  const organiserName = input.organiserName === null ? "none (no host page any more)" : subjectLine(input.organiserName);
  const lead =
    `Request ${input.requestId}. They asked on ${formatTicketDate(input.requestedAt)}, and we told them we’d reply by ` +
    `${formatTicketDate(input.replyBy)}. Reply to them about closing their host page and account: the steps are in ` +
    `docs/supabase-setup.md, “Host deletion requests”. If they cancel first, the request leaves the queue.`;

  const { text, html } = renderAdminEmail({
    display: { alt: "A host asked to delete their account." },
    preheader: DELETION_REQUEST_PREHEADER,
    dot: "orange",
    status: "Account deletion · Needs action",
    lead,
    rows: [{ label: "Organiser", value: organiserName }],
    buttons: [{ label: "Open approved organisers", href: approvedOrganisersLink(siteUrl), kind: "primary" }],
    path: "Admin → Organisers → Approved",
    siteUrl,
  });
  return { to, subject: "Host asked to delete their account", text, html, inlineImages: [ticketWordmarkImage()] };
}

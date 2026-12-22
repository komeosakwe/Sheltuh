import { formatDayMonth } from "@/lib/format";
import type { StateCode } from "@/lib/time-zones";
import { subjectLine, type EmailMessage } from "./email";
import { isPlainEmailAddress } from "./email-address";
import {
  type AdminButton,
  type AdminDot,
  ADMIN_FOOTER_LINE,
  adminBox,
  adminButtons,
  adminFooter,
  adminHeader,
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
 * Built on Figma's admin template ("02 · Admin & ops", 579:12160; the pieces
 * in lib/server/email-admin-kit.ts): the wordmark and "Admin" pill, a status
 * line, the heading, label / value rows, the buttons, the "In Admin" path and
 * the admin footer. The only image is inline (cid): the wordmark. Nothing
 * remote, no tracking.
 *
 * The subjects and preheaders are fixed: an applicant's or organiser's own
 * text (an event title, an organiser name) never goes in them, so it can't
 * be used to send admins a convincing message from our signed address. It
 * appears only in the body, in the rows under "As submitted by the
 * organiser:". The headings are fixed wording too (the frames put the
 * organiser's name or the event's title in the heading, which is also the
 * title tag: kept out for the same reason).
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
  /** Fixed wording only: never an organiser's text (it's the title tag too). */
  headline: string;
  preheader: string;
  dot: AdminDot;
  status: string;
  lead?: string;
  rows: AdminRow[];
  box?: { title: string; lines: string[] };
  buttons: AdminButton[];
  path: string;
  siteUrl: string;
}

/** The HTML and plain text of one admin email (lib/server/email-admin-kit.ts): the same content, in the same order. */
function renderAdminEmail(e: AdminEmailParts): { text: string; html: string } {
  const text = [
    e.status,
    e.headline,
    ...(e.lead ? [e.lead] : []),
    "",
    SUBMITTED_LABEL,
    ...adminRowsText(e.rows),
    ...(e.box ? ["", e.box.title.toUpperCase(), ...e.box.lines] : []),
    "",
    ...e.buttons.map((b) => `${b.label}: ${b.href}`),
    `In Admin: ${e.path}`,
    "",
    ADMIN_EMAIL_REASON,
    ADMIN_FOOTER_LINE,
  ].join("\n");
  const html = adminPage({
    title: e.headline,
    preheader: e.preheader,
    siteUrl: e.siteUrl,
    blocks: [
      adminHeader(),
      adminIntro({ dot: e.dot, status: e.status, heading: e.headline, ...(e.lead ? { lead: e.lead } : {}) }),
      adminSubmittedRows(SUBMITTED_LABEL, e.rows),
      e.box ? adminBox(e.box.title, e.box.lines) : "",
      adminButtons(e.buttons),
      adminPath(e.path),
      adminFooter(ADMIN_EMAIL_REASON),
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
    ? { label: "Organiser", value: `${organiserName} · approved ${formatDayMonth(approvedAt)}`, mono: true }
    : { label: "Organiser", value: organiserName };
}

/**
 * "Event submitted" or "Event resubmitted" (Figma 579:12178 / 579:12499 and 579:12226), to one admin. The extra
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
    { label: "Date", value: dateLine(input.startsAt, input.endsAt, where), mono: true },
    ...(!resubmitted && input.venue ? [{ label: "Venue", value: subjectLine(input.venue) }] : []),
    ...(!resubmitted && input.tickets ? [{ label: "Tickets", value: input.tickets }] : []),
    ...(submitted ? [{ label: resubmitted ? "Resubmitted" : "Submitted", value: `${submitted}${resubmitted ? tryLabel : ""}`, mono: true }] : []),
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
    headline: resubmitted ? "An organiser resubmitted an event." : "An organiser submitted an event.",
    preheader: PREHEADER,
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

const PUBLISHED_PREHEADER = "It's live now. Open the list to check it, or unpublish it.";

/**
 * "Event published" (Figma 579:12271), to one admin: an approved organiser's event went live without review. The
 * tickets row says where they're sold: "On Sheltüh", or "Sold on {host}" for an external ticket link (the link's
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
  const tickets = input.ticketHost ? `Sold on ${subjectLine(input.ticketHost)}` : "On Sheltüh";
  const published = at(input.publishedAt);
  const rows: AdminRow[] = [
    { label: "Event", value: title },
    { label: "Organiser", value: organiserName },
    { label: "Date", value: dateLine(input.startsAt, input.endsAt, where), mono: true },
    ...(published ? [{ label: "Published", value: `${published} · no review`, mono: true }] : []),
    ...(input.followers !== undefined && input.followers >= 0 ? [{ label: "Followers emailed", value: String(input.followers) }] : []),
    { label: "Tickets", value: tickets },
  ];
  const queue = recentlyPublishedQueueLink(siteUrl);
  const { text, html } = renderAdminEmail({
    headline: "An organiser’s event is live.",
    preheader: PUBLISHED_PREHEADER,
    dot: "green",
    status: "Event published",
    lead: "It went live without review, so it’s on Discover now and the organiser’s followers are being emailed. Check it, and unpublish it if it shouldn’t be on Sheltüh.",
    rows,
    buttons: [
      ...(input.eventUrl ? [{ label: "View event page", href: input.eventUrl, kind: "primary" as const }] : []),
      { label: "Open in Admin", href: queue, kind: input.eventUrl ? "secondary" : "primary" },
    ],
    path: "Admin → Events → Published",
    siteUrl,
  });
  return { to, subject: "Event published by an organiser", text, html, inlineImages: [ticketWordmarkImage()] };
}

/** An organiser's application as the admin email shows it (all optional; plain text). */
export interface ApplicationFacts {
  categories?: string;
  appliedAt?: string;
}

/** "Organiser application" (Figma 579:12316), to one admin (a new application or a resubmitted one). */
export function buildOrganiserReviewEmail(input: { to: string; organiserName: string; siteUrl: string; application?: ApplicationFacts }): EmailMessage {
  const { to, siteUrl } = input;
  const organiserName = subjectLine(input.organiserName);
  const a = input.application ?? {};
  const applied = at(a.appliedAt);
  const rows: AdminRow[] = [
    { label: "Name", value: organiserName },
    ...(a.categories ? [{ label: "Categories", value: subjectLine(a.categories) }] : []),
    ...(applied ? [{ label: "Applied", value: applied, mono: true }] : []),
  ];
  const { text, html } = renderAdminEmail({
    headline: "New organiser application.",
    preheader: PREHEADER,
    dot: "orange",
    status: "Organiser application · Needs review",
    rows,
    box: {
      title: "Before you approve",
      lines: ["Check their links and past events. A rejected or suspended organiser can only come back by applying again."],
    },
    buttons: [{ label: "Review application", href: organiserReviewQueueLink(siteUrl), kind: "primary" }],
    path: "Admin → Organisers → Pending",
    siteUrl,
  });
  return { to, subject: "Organiser application to review", text, html, inlineImages: [ticketWordmarkImage()] };
}

const JOINED_PREHEADER = "They're approved now. Open the list to check their profile.";

/** "Organiser joined" (Figma 579:12364), to one admin: an organiser link made an approved organiser (or approved a pending application). */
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
    ...(made ? [{ label: "Link made", value: made, mono: true }] : []),
    ...(joined ? [{ label: "Joined", value: joined, mono: true }] : []),
    ...(input.events !== undefined && input.events >= 0 ? [{ label: "Events", value: input.events === 0 ? "None yet" : String(input.events) }] : []),
  ];
  const { text, html } = renderAdminEmail({
    headline: "An organiser joined with a link.",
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
  const lead =
    `Request ${input.requestId}. They asked on ${formatTicketDate(input.requestedAt)}, and we told them it would be done by ` +
    `${formatTicketDate(input.dueBy)}. Close their host page, then delete the account: the steps are in ` +
    `docs/supabase-setup.md, “Host deletion requests”. If they cancel first, the request leaves the queue.`;

  const { text, html } = renderAdminEmail({
    headline: "A host asked to delete their account.",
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

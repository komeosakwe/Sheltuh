import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildEventPublishedEmail, buildEventReviewEmail, buildOrganiserJoinedEmail, buildOrganiserReviewEmail } from "@/lib/server/admin-review-email";
import type { EmailMessage } from "@/lib/server/email";
import { buildEventReminderEmail } from "@/lib/server/event-reminder-email";
import { EMAIL_COLOURS, emailFooterImageUrl, escapeHtml, INK, SIGNAL, WORDMARK_CID, wordmarkImage } from "@/lib/server/email-layout";
import { MODERN_COLOURS, ICON_PATHS } from "@/lib/server/email-modern-layout";
import { EMAIL_WORDMARK } from "@/lib/server/email-wordmark";
import { KIT, KIT_ARROW_CID, KIT_ARROW_PATH, KIT_ARROW_PNG_BASE64 } from "@/lib/server/email-kit";
import { ADMIN_DOT, ADMIN_FOOTER_LINE } from "@/lib/server/email-admin-kit";
import { TICKET_EMAIL_COLOURS } from "@/lib/server/email-ticket-layout";
import { buildFollowerNewEventsEmail } from "@/lib/server/follower-email";
import { DETAILS_NOTICE } from "@/lib/buyer-details";
import { buildFreeConfirmationEmail } from "@/lib/server/free-confirmation-email";
import { buildHolderMessageEmail } from "@/lib/server/holder-message-email";
import { buildHostSaleEmail } from "@/lib/server/host-sale-email";
import { buildInviteEmail } from "@/lib/server/invite-email";
import { buildCheckoutSurgeAlertEmail, buildOpsAlertEmail } from "@/lib/server/ops-alert-email";
import { buildTicketEmail } from "@/lib/server/ticket-email";
import type { EventRecord, OrderLineItem, OrderRecord, TicketSeat } from "@/lib/server/types";
import { buildOrderNotReservedEmail } from "@/lib/server/order-refund-email";
import { buildWaitlistAvailableEmail, buildWaitlistConfirmationEmail } from "@/lib/server/waitlist-email";

// Every email is built on one layout, the 1120 email kit
// (lib/server/email-kit.ts, Latte's 20 Nov frames): customer emails on the
// cream page, organiser, admin and ops emails on the warm grey one, so they
// can't drift apart. The tickets email keeps its orange-framed ticket card
// inside it (owner rule 21 Nov), held to TICKET_EMAIL_COLOURS. No email is
// left on the classic ivory layout (lib/server/email-layout.ts's page); its
// helpers (escapeHtml, the wordmark) are still shared.

const site = "https://sheltuh.test";

const event = {
  eventId: "00000000-0000-4000-8000-000000000001",
  slug: "neon-static",
  title: "Neon & <Static>",
  venueName: "The Cellar Door",
  suburb: "Melbourne",
  venueAddress: "12 Hosier Lane, Melbourne VIC 3000",
  startsAt: "2027-03-06T09:00:00.000Z",
  endsAt: "2027-03-06T13:00:00.000Z",
  // Published, so the ticket email shows its date and venue (an unlisted event's would say it's no longer listed).
  status: "published",
} as EventRecord;

const lineItems: OrderLineItem[] = [
  { ticketTypeId: "ga", ticketTypeName: "General admission", unitPriceCents: 0, feePolicy: "buyer-pays", quantity: 2 },
];

const seat: TicketSeat = { section: "Stalls", row: "A", seat: "2", kind: "standard" };

const order = {
  orderId: "ord_abc",
  buyerEmail: "fan@example.com",
  totalCents: 6400,
  tickets: [
    { ticketCode: "ABCD-EFGH", ticketTypeId: "ga", ticketTypeName: "GA" },
    { ticketCode: "JKLM-NPQR", ticketTypeId: "ga", ticketTypeName: "GA" },
  ],
} as OrderRecord;

const follower = (total: number, events: EventRecord[]) =>
  buildFollowerNewEventsEmail({
    to: "fan@example.com",
    organiserName: "Cellar Door Sound",
    organiserId: "org_1",
    events,
    total,
    siteUrl: site,
    unsubscribeLink: `${site}/following/unsubscribe#token=x`,
  });

const emails: Record<string, () => EmailMessage> = {
  ticketPaid: () => buildTicketEmail(order, event, site),
  ticketFreeOne: () => buildTicketEmail({ ...order, totalCents: 0, tickets: [order.tickets[0]] }, event, site),
  ticketSeated: () => buildTicketEmail({ ...order, tickets: [{ ...order.tickets[0], seat }] }, event, site),
  freeConfirmation: () => buildFreeConfirmationEmail("fan@example.com", event, lineItems, `${site}/checkout/confirm#token=x`, 24),
  freeConfirmationSeated: () =>
    buildFreeConfirmationEmail("fan@example.com", event, lineItems, `${site}/checkout/confirm#token=x`, 24, [seat]),
  waitlistConfirmation: () => buildWaitlistConfirmationEmail("fan@example.com", event, `${site}/waitlist/confirm#token=x`, 24),
  orderNotReserved: () =>
    buildOrderNotReservedEmail(
      "fan@example.com",
      { orderId: "ord_0a1b2c3d4e5f60718293a4b5", eventTitle: event.title, totalCents: 6460 },
      { ...event, slug: "neon-static", status: "published" },
      site,
    ),
  waitlistAvailable: () =>
    buildWaitlistAvailableEmail("fan@example.com", event, `${site}/events/neon-static#tickets`, `${site}/waitlist/leave#token=x`),
  followerOne: () => follower(1, [event]),
  followerMany: () => follower(9, [event, { ...event, slug: "second" } as EventRecord]),
  eventReview: () =>
    buildEventReviewEmail({
      to: "ops@sheltuh.test",
      title: event.title,
      organiserName: "Cellar Door Sound",
      startsAt: event.startsAt,
      resubmitted: false,
      siteUrl: site,
    }),
  eventReviewResubmitted: () =>
    buildEventReviewEmail({
      to: "ops@sheltuh.test",
      title: event.title,
      organiserName: "Cellar Door Sound",
      startsAt: event.startsAt,
      resubmitted: true,
      siteUrl: site,
    }),
  organiserReview: () => buildOrganiserReviewEmail({ to: "ops@sheltuh.test", organiserName: "Cellar Door Sound", siteUrl: site }),
  organiserJoined: () => buildOrganiserJoinedEmail({ to: "ops@sheltuh.test", organiserName: "Cellar Door <Sound>", siteUrl: site }),
  eventPublished: () =>
    buildEventPublishedEmail({
      to: "ops@sheltuh.test",
      title: event.title,
      organiserName: "Cellar Door <Sound>",
      startsAt: event.startsAt,
      ticketHost: "tickets.example.com",
      siteUrl: site,
    }),
  opsAlertUrgent: () =>
    buildOpsAlertEmail(
      "ops@sheltuh.test",
      {
        kind: "amount_mismatch",
        reference: "#7C1F2E0A",
        orderStatus: "failed",
        urgent: true,
        details: { amountChargedCents: 14460, totalCents: 14960, supportCents: 500, currency: "aud" },
        stripeEventId: "evt_123",
        openedAt: new Date("2027-03-01T00:00:00.000Z"),
      },
      site,
    ),
  opsAlertUnmatched: () =>
    buildOpsAlertEmail(
      "ops@sheltuh.test",
      { kind: "partial_refund", urgent: false, details: { refundAmountCents: 1000 }, openedAt: new Date("2027-03-01T00:00:00.000Z") },
      site,
    ),
  checkoutSurge: () =>
    buildCheckoutSurgeAlertEmail(
      "ops@sheltuh.test",
      {
        eventId: event.eventId,
        eventTitle: event.title,
        eventSlug: event.slug,
        threshold: 200,
        window: "10 minutes",
        queuedAt: new Date("2027-03-01T00:00:00.000Z"),
      },
      site,
    ),
  inviteOrganiser: () =>
    buildInviteEmail({
      to: "fan@example.com",
      kind: "organiser",
      organiserName: "Cellar Door <Sound>",
      link: `${site}/invite#token=x`,
      daysValid: 14,
      siteUrl: site,
    }),
  inviteMember: () =>
    buildInviteEmail({ to: "fan@example.com", kind: "member", link: `${site}/invite#token=x`, daysValid: 14, siteUrl: site }),
  eventReminder: () =>
    buildEventReminderEmail({
      to: "fan@example.com",
      orderId: "ord_abc",
      event: { ...event, organiserName: "Cellar Door <Sound>" } as EventRecord,
      siteUrl: site,
      now: new Date("2027-03-05T09:00:00.000Z"),
    }),
  holderMessage: () =>
    buildHolderMessageEmail({
      to: "fan@example.com",
      messageId: "00000000-0000-4000-8000-000000000002",
      eventTitle: event.title,
      organiserName: "Cellar Door <Sound>",
      organiserId: "org_1",
      subject: "Doors now open at 7pm",
      body: "Doors open at 7pm & not 8pm.\nBring <ID>.",
      siteUrl: site,
      stopToken: "t".repeat(43),
    }),
  hostSale: () =>
    buildHostSaleEmail({
      to: "host@example.com",
      event,
      siteUrl: site,
      orders: 2,
      lines: [
        { ticketTypeName: "GA <early>", quantity: 3, admits: 1, amountCents: 9000 },
        { ticketTypeName: "Table", quantity: 1, admits: 4, amountCents: 20000 },
      ],
      netCents: 29000,
      sold: 7,
      capacity: 1200,
    }),
};

/** Every colour value in the markup: style properties and bgcolor attributes. */
function coloursIn(html: string): string[] {
  return [...html.matchAll(/(?:bgcolor="|color:\s*|solid\s+)(#[0-9a-f]{3,8}\b|[a-z]+\b)/gi)].map((m) => m[1].toLowerCase());
}

const OLD_PALETTE = ["#2b3cff", "#f3f0e8", "#0b0b0b", "#5b574e", "#e3ded1"];

/** The tickets email: the shared 1120 layout around its own orange-framed card (TICKET_EMAIL_COLOURS). */
const TICKET_EMAILS = ["ticketPaid", "ticketFreeOne", "ticketSeated"];
/** Emails on the shared 1120 layout (lib/server/email-kit.ts, Latte's frames), with their tone. */
const KIT_EMAILS: Record<string, "customer" | "organiser"> = {
  ticketPaid: "customer",
  ticketFreeOne: "customer",
  ticketSeated: "customer",
  eventReminder: "customer",
  holderMessage: "customer",
  hostSale: "organiser",
  freeConfirmation: "customer",
  freeConfirmationSeated: "customer",
  waitlistConfirmation: "customer",
  orderNotReserved: "customer",
  waitlistAvailable: "customer",
  followerOne: "customer",
  followerMany: "customer",
  inviteMember: "customer",
  // The organiser invite is a customer frame in the 1125 file (578:12870): the cream page.
  inviteOrganiser: "customer",
  // The admin and ops emails: no Latte frame, so the organiser shell (A3 to A5).
  eventReview: "organiser",
  eventReviewResubmitted: "organiser",
  organiserReview: "organiser",
  organiserJoined: "organiser",
  eventPublished: "organiser",
  opsAlertUrgent: "organiser",
  opsAlertUnmatched: "organiser",
  checkoutSurge: "organiser",
};
/** The emails only Sheltüh's own admins and ops inbox get. */
const ADMIN_EMAILS = [
  "eventReview",
  "eventReviewResubmitted",
  "organiserReview",
  "organiserJoined",
  "eventPublished",
  "opsAlertUrgent",
  "opsAlertUnmatched",
  "checkoutSurge",
];
const isKit = (name: string) => name in KIT_EMAILS;
/** The two emails in the modern look: hosted https logo (no cid), compact footer, MODERN_COLOURS. */
const MODERN: string[] = [];
const classic = Object.entries(emails).filter(([name]) => !MODERN.includes(name) && !isKit(name));
/** The kit's tokens (the Front page palette) and the admin status dots. */
const KIT_TOKENS: Record<string, string> = {
  ...KIT,
  ...Object.fromEntries(Object.entries(ADMIN_DOT).map(([k, v]) => [`dot_${k}`, v])),
};
const coloursOf = (name: string): Record<string, string> =>
  TICKET_EMAILS.includes(name)
    ? { ...KIT_TOKENS, ...TICKET_EMAIL_COLOURS }
    : isKit(name)
      ? KIT_TOKENS
      : MODERN.includes(name)
        ? MODERN_COLOURS
        : EMAIL_COLOURS;

describe("every transactional email uses the shared brand layout", () => {
  it.each(Object.entries(emails))("%s: no old palette colour, and only its look's tokens", (name, build) => {
    const { html } = build();
    for (const old of OLD_PALETTE) expect(html.toLowerCase()).not.toContain(old);
    const allowed = new Set<string>(Object.values(coloursOf(name)).map((c) => c.toLowerCase()));
    const used = coloursIn(html);
    expect(used.length).toBeGreaterThan(0);
    for (const colour of used) expect(allowed).toContain(colour);
  });

  it("no email is left on the classic ivory layout", () => {
    expect(classic.map(([name]) => name)).toEqual([]);
    for (const [name, build] of Object.entries(emails)) {
      const { html } = build();
      expect(html, name).not.toContain(EMAIL_COLOURS.card); // the ivory column
      expect(html, name).not.toContain(EMAIL_COLOURS.page); // the warm frame around it
      expect(html, name).not.toContain('class="column"');
      expect(html, name).not.toContain("Nunito");
    }
  });

  it.each(Object.keys(KIT_EMAILS).filter((n) => !ADMIN_EMAILS.includes(n)))("%s: the Front page layout: a white 600px column on white, light only, one h1, the black wordmark top and bottom, the quiet footer", (name) => {
    const { html } = emails[name]();
    expect(html).toContain('<meta name="color-scheme" content="light only">');
    expect(html).toContain(`<body bgcolor="${KIT.white}"`);
    expect(html).toContain(`bgcolor="${KIT.white}" style="width:100%;max-width:600px;background-color:${KIT.white}"`);
    expect(html).toContain(".kx{padding-left:20px!important;padding-right:20px!important}");
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain('href="mailto:support@sheltuh.com.au"');
    expect(html.split(`<img src="cid:${WORDMARK_CID}"`)).toHaveLength(3);
    // The footer (d1): the reason in grey-600, the underlined links, the company line in IBM Plex Mono 12/18.
    expect(html).toContain(
      `<a href="${site}/privacy" style="color:${KIT.black};text-decoration:underline;text-underline-offset:3px">Privacy</a> &middot; <a href="${site}/terms" style="color:${KIT.black};text-decoration:underline;text-underline-offset:3px">Terms</a> &middot; <a href="${site}/help"`,
    );
    expect(html).toContain(`font-family:'IBM Plex Mono','Courier New',monospace;font-size:12px;line-height:18px;font-weight:400;color:${KIT.muted};padding-top:12px">Sheltüh · Naarm / Melbourne</p>`);
    // The mockups' company line waits for the owner's company details.
    expect(html).not.toMatch(/Pty Ltd|\bABN\s/);
    expect(html).not.toContain(emailFooterImageUrl(site)!);
    expect(html).not.toMatch(/gradient|box-shadow|text-shadow|background-image|display:\s*(flex|grid)|<script/i);
    // Every orange call to action carries a black label; orange is never the colour of small text.
    for (const cta of html.match(/<a class="kbp" [^>]*style="[^"]*"/g) ?? []) expect(cta).toContain(`color:${INK}`);
    expect(html).not.toMatch(/[;"]color:#ff4800;[^"]*font-size:(1\d|2[0-3])px/);
  });

  it.each(Object.keys(KIT_EMAILS).filter((n) => !ADMIN_EMAILS.includes(n) && n !== "holderMessage" && n !== "hostSale"))("%s: one Bootzy headline, as a hosted PNG with its words as alt text (never live Bootzy text)", (name) => {
    const { html } = emails[name]();
    const h1 = html.match(/<h1 [^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";
    expect(h1).toMatch(new RegExp(`^<img class="kdi kd\\d+" src="${site}/email/display/[a-z-]+\\.png" width="\\d+" height="\\d+" alt="[^"]+"`));
    expect(html).not.toMatch(/font-family:Bootzy/);
  });

  it.each(TICKET_EMAILS)("%s: the ticket is Pass it on's notched stub: white, a 1.5px black edge, the Admit one strip, the QR and backup code, and the orange call to action", (name) => {
    const { html } = emails[name]();
    expect(html).toContain(`bgcolor="${KIT.white}" class="ticket" style="width:100%;max-width:520px;background-color:${KIT.white};border:1.5px solid ${INK};border-radius:16px`);
    expect(html).toContain(`src="${site}/email/display/admit-one.png" width="520" height="50" alt="Admit one"`);
    expect(html).toMatch(/<h2 class="tt" style="margin:0;font-family:'Instrument Sans',Arial,Helvetica,sans-serif;font-size:\d+px;[^"]*font-weight:700;[^"]*color:#000000;/);
    expect(html).toContain("border-radius:0 14px 14px 0"); // the notches
    expect(html).toContain("border-top:2px dashed #000000"); // the perforation
    expect(html).toMatch(new RegExp(`<td align="center" bgcolor="${SIGNAL}" [^>]*><a class="kbp" [^>]*style="[^"]*color:${INK}`));
    expect(html).toContain("Backup code&nbsp;");
  });

  it.each(ADMIN_EMAILS)("%s: the plain Front page: a white 600px column on white, the Admin pill, one sans h1 (no Bootzy, no artwork, no band), the admin footer", (name) => {
    const { html, text } = emails[name]();
    expect(html).toContain('<meta name="color-scheme" content="light only">');
    expect(html).toContain(`<body bgcolor="${KIT.white}"`);
    expect(html).toContain(`bgcolor="${KIT.white}" style="width:100%;max-width:600px;background-color:${KIT.white}"`);
    expect(html).toContain(">Admin</td>");
    expect(html.match(/<h1 /g)).toHaveLength(1);
    expect(html).toMatch(/<h1 class="kah" style="margin:0;font-family:'Instrument Sans',Arial,[^"]*font-size:34px;line-height:38px;font-weight:700/);
    expect(html).toContain(".kah{font-size:26px!important;line-height:30px!important");
    expect(html).not.toContain("/email/display/");
    expect(html).toContain(">In Admin: Admin → ");
    expect(html).toContain(escapeHtml(ADMIN_FOOTER_LINE));
    expect(text).toContain(ADMIN_FOOTER_LINE);
    expect(text).toContain("In Admin: Admin →");
    expect(html).not.toMatch(/Pty Ltd|\bABN\s/);
    expect(html).not.toMatch(/gradient|box-shadow|text-shadow|background-image|display:\s*(flex|grid)|<script/i);
  });

  it.each(ADMIN_EMAILS)("%s: no remote image and no tracking: the inline wordmark (header and footer) is its only image, and the buttons have no arrow", (name) => {
    const email = emails[name]();
    expect([...email.html.matchAll(/<img [^>]*src="([^"]*)"/g)].map((m) => m[1])).toEqual([`cid:${WORDMARK_CID}`, `cid:${WORDMARK_CID}`]);
    expect((email.inlineImages ?? []).map((i) => i.cid)).toEqual([WORDMARK_CID]);
    expect(email.html).not.toContain(`cid:${KIT_ARROW_CID}`);
    expect(email.html).not.toContain(`${site}/email/`); // no hosted icons
  });

  it("the follower and waitlist emails name the town under each event card (the 1125 summary's venue line, \"Venue · Suburb\"), even with no venue name", () => {
    const townHall = { ...event, venueName: "Town Hall", venueAddress: "", suburb: "Castlemaine", state: "VIC" } as EventRecord;
    const noVenue = { ...event, slug: "no-venue", title: "Open Studio", venueName: "", venueAddress: "", suburb: "Ballarat", state: "VIC" } as EventRecord;
    const emails = [
      follower(2, [townHall, noVenue]),
      buildWaitlistConfirmationEmail("fan@example.com", townHall, `${site}/waitlist/confirm#token=x`, 24),
      buildWaitlistAvailableEmail("fan@example.com", noVenue, `${site}/events/no-venue#tickets`, `${site}/waitlist/leave#token=x`),
    ];
    const [followed, confirm, available] = emails.map((e) => e.html);
    expect(followed).toContain(">Town Hall · Castlemaine</p>");
    expect(followed).toContain(">Ballarat</p>");
    expect(confirm).toContain(">Town Hall · Castlemaine</p>");
    expect(available).toContain(">Ballarat</p>");
    // The plain text says the same.
    expect(emails[0].text).toContain("\nTown Hall · Castlemaine\n");
    expect(emails[0].text).toContain("\nBallarat\n");
  });

  it("sets the event title in black in the free-confirmation, waitlist and follower emails (d1's event chip: Bold 18/24)", () => {
    const title = `font-size:18px;line-height:24px;font-weight:700;color:${INK};letter-spacing:-0.135px;overflow-wrap:break-word;word-wrap:break-word">${escapeHtml(event.title)}`;
    for (const name of ["freeConfirmation", "waitlistConfirmation", "waitlistAvailable", "followerOne"]) {
      expect(emails[name]().html, name).toContain(title);
    }
    // The stub's title is black too: no orange text under 24px.
    expect(emails.ticketPaid().html).toMatch(new RegExp(`font-weight:700;[^"]*color:${INK};[^"]*">${escapeHtml(event.title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</h2>`));
  });

  it("the host's sale email: escaped, plain facts, the Orders tab as its one action, and the off switch in the footer", () => {
    const { subject, html, text, headers } = emails.hostSale();
    expect(subject).toBe("7 tickets sold: Neon & <Static>");
    expect(html).toContain(">3 × GA &#60;early&#62;<");
    expect(html).not.toContain("<Static>");
    expect(html).toContain(">1 × Table (4 tickets)<");
    expect(text).toContain("Your share, after fees: A$290.00");
    expect(text).toContain("Tickets sold so far: 7 of 1,200");
    expect(html.match(/<a class="kbp"/g)).toHaveLength(1);
    expect(html).toContain(`href="${site}/dashboard/events/${event.eventId}/orders"`);
    expect(html).toContain(`href="${site}/dashboard/profile#sale-emails"`);
    expect(headers).toEqual({ "Auto-Submitted": "auto-generated" });
  });

  it("the reminder and the holder message: escaped text, an automatic message, why it came; only the message names its sender and has a stop link", () => {
    const reminder = emails.eventReminder();
    expect(reminder.html).toContain("Neon &#38; &#60;Static&#62;");
    expect(reminder.html).not.toContain("<Static>");
    expect(reminder.html).toContain("Open your ticket");
    expect(reminder.text).toContain("See you tomorrow at Neon & <Static>.");
    expect(reminder.text).toContain("You’re getting this email because you have tickets for this event.");
    const message = emails.holderMessage();
    expect(message.html).toContain("Doors open at 7pm &#38; not 8pm.<br>Bring &#60;ID&#62;.");
    expect(message.html).not.toContain("<ID>");
    expect(message.text).toContain("Sheltüh sent this for Cellar Door <Sound>. You’re getting it because you have tickets for");
    expect(message.text).toContain("Report this message: mailto:support@sheltuh.com.au?subject=");
    expect(message.text).toContain("About Cellar Door <Sound>: https://sheltuh.test/organisers/org_1");
    expect(message.text).toContain("Replies don’t reach the host.");
    expect(`${message.html}${message.text}`).not.toContain("Reply to organiser");
    // The reminder is service information about a purchase: no opt-out.
    expect(reminder.headers).toEqual({ "Auto-Submitted": "auto-generated" });
    expect(`${reminder.html}${reminder.text}`.toLowerCase()).not.toContain("unsubscribe");
    // The message offers "Stop messages from {organiser}" (a page with a button) and the one-click headers.
    const token = "t".repeat(43);
    expect(message.text).toContain(`Stop messages from Cellar Door <Sound>: https://sheltuh.test/holder-messages/stop#token=${token}`);
    expect(message.html).toContain(`href="https://sheltuh.test/holder-messages/stop#token=${token}"`);
    expect(message.html).toContain("Stop messages from Cellar Door &#60;Sound&#62;");
    expect(message.headers).toEqual({
      "Auto-Submitted": "auto-generated",
      "List-Unsubscribe": `<https://sheltuh.test/api/holder-messages/stop?token=${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("keeps each email's own content: QR tickets, seat lines, totals with booking fees, footer banner", () => {
    const paid = emails.ticketPaid();
    // An inline QR for each ticket (Figma "Ticket email v3": every ticket in full), plus the inline wordmark
    // (header and footer, the only other cid image).
    expect(paid.html.match(/<img src="cid:ticket-qr-/g)).toHaveLength(2);
    expect(paid.html).toContain(">Ticket 2 of 2</p>");
    expect(paid.html.match(/src="cid:/g)).toHaveLength(4);
    expect(paid.html).toContain('<img src="cid:sheltuh-wordmark@sheltuh.com.au"');
    expect(paid.html).toContain("Incl. booking fees");
    expect(paid.html).toContain("Get directions");
    expect(emails.ticketSeated().html).toContain("Stalls · Row A · Seat 2");
    const seated = emails.freeConfirmationSeated();
    expect(seated.html).toContain("Stalls · Row A · Seat 2");
    expect(seated.html).toContain("only held once you confirm");
    // The 1125 summary card counts the tickets; the plain text also names their types.
    expect(emails.freeConfirmation().html).toContain("Melbourne · Free · 2 tickets");
    expect(emails.freeConfirmation().text).toContain("Tickets: 2 × General admission");
  });

  it("the free-ticket confirmation repeats the sharing notice, in both parts: confirming is when the organiser can see the guest", () => {
    for (const name of ["freeConfirmation", "freeConfirmationSeated"] as const) {
      const mail = emails[name]();
      expect(mail.text, name).toContain(DETAILS_NOTICE);
      expect(mail.html, name).toContain(DETAILS_NOTICE);
    }
  });
});

// ---------------------------------------------------------------------------
// The two emails in the modern look
// ---------------------------------------------------------------------------

/** WCAG contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The PNG's pixel size, read from its IHDR. */
function pngSize(file: string): [number, number] {
  const png = readFileSync(path.join(process.cwd(), "public", file));
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

const IMAGE_PATH = "/api/events/00000000-0000-4000-8000-000000000001/image?v=1700000000";
const TICKET_EMAIL_ICON_PIN = "/email/ticket/pin.png";

const reminderOf = (overrides: Partial<EventRecord> = {}, siteUrl = site, now = new Date("2027-03-05T09:00:00.000Z")) =>
  buildEventReminderEmail({
    to: "fan@example.com",
    orderId: "ord_abc",
    event: { ...event, organiserName: "Static Collective", imageUrl: IMAGE_PATH, ...overrides } as EventRecord,
    siteUrl,
    now,
  });

const announcementOf = (overrides: { siteUrl?: string; body?: string } = {}) =>
  buildHolderMessageEmail({
    to: "fan@example.com",
    messageId: "00000000-0000-4000-8000-000000000002",
    eventTitle: "Neon Static",
    organiserName: "Static Collective",
    organiserId: "org_1",
    subject: "Doors now open at 7pm",
    body: overrides.body ?? "Doors open at 7pm.\nBring ID.",
    siteUrl: overrides.siteUrl ?? site,
    stopToken: "t".repeat(43),
  });

describe("the modern look's assets and colours", () => {
  it("the hosted wordmark and icons exist at the sizes the markup says (2x)", () => {
    expect(pngSize("brand/sheltuh-wordmark-email.png")).toEqual([212, 48]); // shown at 106 x 24
    for (const file of Object.values(ICON_PATHS)) expect(pngSize(file)).toEqual([40, 40]); // shown at 20 x 20
  });

  it("the primary button's arrow: a 40 x 40 PNG (shown at 20 x 20), the inline copy the same bytes as the hosted one", () => {
    expect(pngSize(KIT_ARROW_PATH)).toEqual([40, 40]);
    const hosted = readFileSync(path.join(process.cwd(), "public", KIT_ARROW_PATH));
    expect(Buffer.from(KIT_ARROW_PNG_BASE64, "base64").equals(hosted)).toBe(true);
  });

  it("the button's ink on the orange, and the muted text on the ivory and on the tint, pass AA", () => {
    const { ink, accent, muted, bg, tint } = MODERN_COLOURS;
    expect(contrast(ink, accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, bg)).toBeGreaterThanOrEqual(7);
    expect(contrast(muted, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, tint)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the email wordmarks", () => {
  const CLASSIC = "public/brand/sheltuh-wordmark-email.png"; // inline in email-layout.ts, hosted in email-modern-layout.ts
  const TICKET = "public/email/ticket/wordmark.png"; // inline in email-ticket-layout.ts

  it("the inline wordmark is the PNG shipped in public/brand, at 2x", () => {
    const shipped = readFileSync(path.join(process.cwd(), CLASSIC));
    const png = Buffer.from(EMAIL_WORDMARK.pngBase64, "base64");
    expect(png.equals(shipped)).toBe(true);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([EMAIL_WORDMARK.displayWidth * 2, EMAIL_WORDMARK.displayHeight * 2]);
    expect(wordmarkImage().content.equals(shipped)).toBe(true);
  });

  it.each([CLASSIC, TICKET])("%s: Signal Orange on transparent, legible on every ground it sits on", async (file) => {
    const { data, info } = await sharp(path.join(process.cwd(), file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const signal = [1, 3, 5].map((i) => parseInt(SIGNAL.slice(i, i + 2), 16));
    let opaque = 0;
    let clear = 0;
    const offColour: string[] = [];
    for (let i = 0; i < info.width * info.height; i += 1) {
      const [r, g, b, a] = data.subarray(i * 4, i * 4 + 4);
      if (a === 0) clear += 1;
      if (a !== 255) continue;
      opaque += 1;
      if (r !== signal[0] || g !== signal[1] || b !== signal[2]) offColour.push(`${i}: ${r},${g},${b}`);
    }
    expect(offColour).toEqual([]); // every solid pixel is the orange: no plate, no black
    expect(opaque).toBeGreaterThan(1000); // the mark is there
    expect(clear).toBeGreaterThan(1000); // and nothing is behind it
    // A logo, so held to the 3:1 for graphics: on each layout's ground, and on a dark page a client may force.
    for (const ground of [TICKET_EMAIL_COLOURS.white, EMAIL_COLOURS.card, MODERN_COLOURS.bg, "#1e1e1e"]) {
      expect(contrast(SIGNAL, ground), ground).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the event reminder (Latte's 1120 Reminder frame)", () => {
  it("reads in order: the artwork, the label, the Bootzy headline, the summary, the ticket chip, the When / Where panel, Open your ticket, the footer", () => {
    const { html } = reminderOf();
    const order = [
      `<img class="kim" src="${site}/api/events/`,
      ">Tomorrow · Sat 6 Mar</p>",
      'alt="See you there."',
      ">See you tomorrow at Neon &#38; &#60;Static&#62;.</p>",
      ">Neon &#38; &#60;Static&#62;</p>",
      ">Sat 6 Mar · 8 pm–12 am<br>The Cellar Door</p>",
      ">Saturday 6 March 2027</p>",
      "Add to calendar: ",
      ">12 Hosier Lane, Melbourne VIC 3000</p>",
      "Get directions&nbsp;&#8599;",
      ">Open your ticket</a>",
      ">You’re getting this email because you have tickets for this event.",
      "support@sheltuh.com.au</a>",
    ];
    let at = -1;
    for (const piece of order) {
      const next = html.indexOf(piece, at + 1);
      expect(next, piece).toBeGreaterThan(at);
      at = next;
    }
  });

  it("says it's today when it is", () => {
    const { html, subject } = reminderOf({}, site, new Date("2027-03-05T21:30:00.000Z"));
    expect(subject).toBe("Today: Neon & <Static>");
    expect(html).toContain(">See you today at Neon &#38; &#60;Static&#62;.</p>");
  });

  it("the artwork full bleed (600 wide) when the event has one, left out otherwise; the ticket chip under a grey-200 hairline", () => {
    const { html } = reminderOf();
    expect(html).toContain(`border-bottom:1px solid ${KIT.line};padding:0 0 24px 0`);
    expect(html).toMatch(new RegExp(`<img class="kim" src="${site}/api/events/[^"]*" width="600" alt="Event image for Neon &#38; &#60;Static&#62;"`));
    expect(reminderOf({ imageUrl: undefined }).html).not.toContain("/api/events/");
  });

  it("shows only the site's own image, on an https site: never a foreign, protocol-relative or non-https one", () => {
    for (const gone of [
      reminderOf({}, "http://localhost:3000"), // not https
      reminderOf({ imageUrl: "https://evil.example/x.png" }), // not the site's own
      reminderOf({ imageUrl: "//evil.example/x.png" }),
      reminderOf({ imageUrl: "http://evil.example/x.png" }),
    ]) {
      expect(gone.html).not.toContain("evil.example");
      expect(gone.html).not.toContain("/api/events/");
      expect(gone.html).not.toContain('<img class="kim"');
    }
  });

  it("leaves out the venue row and Get directions when there is no venue or address", () => {
    const { html } = reminderOf({ venueName: "", venueAddress: "", suburb: "" });
    expect(html).not.toContain(TICKET_EMAIL_ICON_PIN);
    expect(html).not.toContain("Get directions");
  });

  it("is only an automatic message: the wordmark inline, no unsubscribe, the plain text complete", () => {
    const email = reminderOf();
    expect((email.inlineImages ?? []).map((i) => i.cid)).toEqual([WORDMARK_CID]);
    expect(email.headers).toEqual({ "Auto-Submitted": "auto-generated" });
    expect(email.text).toContain("Open your ticket: https://sheltuh.test/checkout/success?session_id=ord_abc");
    expect(email.text).toContain("Need a hand? support@sheltuh.com.au");
    expect(email.text.toLowerCase()).not.toContain("unsubscribe");
  });

  it("escapes organiser text: the title, and the venue and address in the Ticket card and the detail rows", () => {
    const { html } = reminderOf({ title: "<b>Hi</b>", venueName: "<i>V</i>", venueAddress: "1 <u>St</u>" });
    expect(html).not.toMatch(/<\/?(b|i|u)>/);
    expect(html).toContain("&#60;b&#62;Hi&#60;/b&#62;");
    // The venue: once in the compact Ticket card, once as the venue row's title.
    expect(html.split(">&#60;i&#62;V&#60;/i&#62;</p>").length - 1).toBe(2);
    expect(html).toContain("1 &#60;u&#62;St&#60;/u&#62;");
    // With no venue name, the address is the venue row's title: still escaped.
    const addressOnly = reminderOf({ venueName: "", venueAddress: "1 <u>St</u>" }).html;
    expect(addressOnly).not.toMatch(/<\/?u>/);
    expect(addressOnly).toContain("1 &#60;u&#62;St&#60;/u&#62;");
  });
});

describe("the organiser announcement (Figma \"Message from organiser\", 578:12167)", () => {
  it("d1's message: the event chip (its title the h1), the host's initial, name and 'Message from the host', their words in 19/30; the topic is the subject and preheader", () => {
    const { html, text } = announcementOf();
    expect(html).toContain(">Neon Static</h1>");
    expect(html).toContain(">S</td>"); // the initial
    expect(html).toContain(">Static Collective</p>");
    expect(html).toMatch(/>Message from the host( · [^<]+)?<\/p>/);
    expect(html).toMatch(/font-size:19px;line-height:30px;[^"]*">Doors open at 7pm\.<br>Bring ID\.<\/p>/);
    expect(text).toContain("Message from Static Collective");
    expect(html).toContain(">Doors now open at 7pm&nbsp;"); // the preheader
    expect(text).toContain("Subject: Doors now open at 7pm");
  });

  it("keeps the organiser page, Report and Stop links, and the footer with the reason", () => {
    const { html, text } = announcementOf();
    expect(html).toContain('href="https://sheltuh.test/organisers/org_1"');
    expect(html).toContain(">About Static Collective</a>");
    expect(html).not.toContain("Reply to organiser");
    expect(html).toContain(">Report this message</a>");
    expect(html).toContain(">Stop messages from Static Collective</a>");
    expect(html).toContain("Sheltüh sent this for Static Collective. You’re getting it because you have tickets for Neon Static on Sheltüh. Replies don’t reach the host.");
    expect(text).toContain("Stop messages from Static Collective: https://sheltuh.test/holder-messages/stop#token=");
  });

  it("is still an automatic message with one-click stop headers, and only the wordmark inline", () => {
    const email = announcementOf();
    expect((email.inlineImages ?? []).map((i) => i.cid)).toEqual([WORDMARK_CID]);
    expect(email.headers).toMatchObject({ "Auto-Submitted": "auto-generated", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(email.subject).toBe("Neon Static: Doors now open at 7pm");
    expect(email.text).toContain("Doors open at 7pm.\nBring ID.");
  });
});

describe("the admin and ops emails (the 1125 admin template, 579:12160)", () => {
  /** Each piece appears after the one before it. */
  const inOrder = (html: string, pieces: string[]) => {
    let at = -1;
    for (const piece of pieces) {
      const next = html.indexOf(piece, at + 1);
      expect(next, piece).toBeGreaterThan(at);
      at = next;
    }
  };
  const reason = "You’re getting this because you’re a Sheltüh admin.";
  /** A row: the Mono/S label cell, then the value cell. */
  const row = (label: string, value: string) => new RegExp(`>${label}</td><td [^>]*>${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</td>`);

  it("the review email: wordmark and Admin pill, status, a fixed heading, the organiser's text under its caption, the button, the path, the admin footer", () => {
    const { html } = emails.eventReviewResubmitted();
    inOrder(html, [
      `<img src="cid:${WORDMARK_CID}"`,
      ">Admin</td>",
      `bgcolor="${ADMIN_DOT.orange}"`,
      ">Event resubmitted · Needs review</p>",
      ">An organiser resubmitted an event.</h1>",
      ">As submitted by the organiser:</p>",
      ">Neon &#38; &#60;Static&#62;</td>",
      ">Cellar Door Sound</td>",
      `href="${site}/admin/events?status=pending_review"`,
      ">Review changes</a>",
      ">In Admin: Admin → Events → Waiting for review</p>",
      `>${reason}</p>`,
      `>${ADMIN_FOOTER_LINE}</p>`,
    ]);
    expect(html).toMatch(row("Event", "Neon &#38; &#60;Static&#62;"));
    expect(html).toMatch(row("Date", "Sat 6 Mar · 8 pm"));
    // The organiser's text never reaches the heading (also the title tag).
    expect(html).toContain("<title>An organiser resubmitted an event.</title>");
    expect(html.match(/<h1 [^>]*>([^<]*)<\/h1>/)?.[1]).not.toContain("Static");
  });

  it("the published and joined emails lead with what happened (a green dot), then the organiser's text", () => {
    inOrder(emails.eventPublished().html, [
      `bgcolor="${ADMIN_DOT.green}"`,
      ">Event published</p>",
      ">An organiser’s event is live.</h1>",
      ">It went live without review, so it’s on Discover now and the organiser’s followers are being emailed. Check it, and unpublish it if it shouldn’t be on Sheltüh.</p>",
      ">As submitted by the organiser:</p>",
      ">Cellar Door &#60;Sound&#62;</td>",
      ">Sold on tickets.example.com</td>",
      `href="${site}/admin/events?status=published&#38;view=recent"`,
      ">In Admin: Admin → Events → Published</p>",
    ]);
    inOrder(emails.organiserJoined().html, [
      `bgcolor="${ADMIN_DOT.green}"`,
      ">An organiser joined with a link.</h1>",
      ">They used an organiser link, so they were approved straight away.</p>",
      ">Cellar Door &#60;Sound&#62;</td>",
      `href="${site}/admin/organisers?status=approved"`,
    ]);
  });

  it("the plain text says the same as the HTML, in the same order", () => {
    const { text } = emails.eventPublished();
    expect(text).toBe(
      [
        "Event published",
        "An organiser’s event is live.",
        "It went live without review, so it’s on Discover now and the organiser’s followers are being emailed. Check it, and unpublish it if it shouldn’t be on Sheltüh.",
        "",
        "As submitted by the organiser:",
        "Event: Neon & <Static>",
        "Organiser: Cellar Door <Sound>",
        "Date: Sat 6 Mar · 8 pm",
        "Tickets: Sold on tickets.example.com",
        "",
        `Open in Admin: ${site}/admin/events?status=published&view=recent`,
        "In Admin: Admin → Events → Published",
        "",
        reason,
        ADMIN_FOOTER_LINE,
      ].join("\n"),
    );
    expect(emails.organiserReview().text).toMatch(/^Organiser application · Needs review\nNew organiser application\.\n\nAs submitted by the organiser:\nName: Cellar Door Sound\n\n/);
  });

  it("the payment exception: the orange banner, the status, the heading, the lead, the rows, what to do, the buttons and where", () => {
    const { html, text } = emails.opsAlertUrgent();
    inOrder(html, [
      ">URGENT: a payment didn&#39;t match its order. Check it, and its automatic refund, in Stripe.&nbsp;", // the preheader
      `bgcolor="${KIT.orange}"`,
      ">Ops alert · Urgent payment problem</td>",
      ">Payments · Needs a person now</p>",
      ">Payment amount mismatch: order #7C1F2E0A.</h1>",
      ">A payment didn&#39;t match its order. Check it, and its automatic refund, in Stripe.</p>",
      ">#7C1F2E0A</td>",
      ">A$149.60</td>",
      ">What to do</p>",
      ">Stripe charged a different amount",
      `Open exceptions: GET ${site}/api/admin/payment-exceptions (admin sign-in).`,
      `href="${site}/admin/payouts"`,
      'href="https://dashboard.stripe.com/events/evt_123"',
      ">In Admin: Admin → Payouts</p>",
      ">You’re getting this because this address gets Sheltüh’s ops alerts.</p>",
    ]);
    expect(html).toMatch(row("Order total", "A$149.60"));
    expect(text).toMatch(/^Payment amount mismatch\n\nOps alert · Urgent payment problem\nPayments · Needs a person now\nPayment amount mismatch: order #7C1F2E0A\.\nA payment didn't match its order\..*\n\nOrder: #7C1F2E0A\nOrder status: failed\n/);
    expect(text).toContain(`\nOpen exceptions: GET ${site}/api/admin/payment-exceptions (admin sign-in).\n\n`);
    expect(text.endsWith(`You’re getting this because this address gets Sheltüh’s ops alerts.\n${ADMIN_FOOTER_LINE}`)).toBe(true);
    // Not urgent, no order yet: a black dot, no urgent line, and the row says so.
    const plain = emails.opsAlertUnmatched();
    expect(plain.html).toContain(">Partial refund.</h1>");
    expect(plain.html).toContain(">Ops alert · Payment problem</td>");
    expect(plain.html).toContain(`bgcolor="${ADMIN_DOT.black}"`);
    expect(plain.html).toMatch(row("Order", "not matched to an order yet"));
    expect(plain.html).not.toContain("URGENT");
  });

  it("the checkout surge: the black banner, the event in the heading (escaped), its page linked", () => {
    const { html, text } = emails.checkoutSurge();
    expect(html).toContain(`bgcolor="${KIT.black}"`);
    expect(html).toContain(">Ops alert · Checkout surge</td>");
    expect(html).toContain(">Checkout traffic is high for Neon &#38; &#60;Static&#62;.</h1>");
    expect(html).not.toContain("<Static>");
    expect(html).toContain(`${site}/events/neon-static`);
    expect(text).toContain(`\nEvent page: ${site}/events/neon-static\n`);
  });
});

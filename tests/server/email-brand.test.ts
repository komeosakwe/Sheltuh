import { existsSync, readFileSync } from "node:fs";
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
// (lib/server/email-kit.ts, the owner's Dec 2026 designs), so they can't drift
// apart. The tickets email's ticket is held to TICKET_EMAIL_COLOURS. No email is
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
    expect(html).toMatch(/\.kx\{padding-left:24px!important;padding-right:24px!important\}/);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain('href="mailto:support@sheltuh.com.au"');
    expect(html.split(`<img src="cid:${WORDMARK_CID}"`)).toHaveLength(3);
    // The footer: IBM Plex Mono 11.5 in grey, the links underlined.
    const link = (path: string, label: string) => `<a href="${site}/${path}" style="color:${KIT.muted};text-decoration:underline">${label}</a>`;
    expect(html).toContain(
      `Sheltüh · Melbourne &nbsp;&middot;&nbsp; ${link("privacy", "Privacy policy")} &nbsp;&middot;&nbsp; ${link("terms", "Terms")} &nbsp;&middot;&nbsp; ${link("help", "Help centre")}</div>`,
    );
    // The mockups' company line waits for the owner's company details.
    expect(html).not.toMatch(/Pty Ltd|\bABN\s/);
    expect(html).not.toContain(emailFooterImageUrl(site)!);
    // The orange button's glow is the one shadow, and nothing depends on it.
    expect(html.replaceAll("box-shadow:0 8px 24px rgba(255,72,0,.38)", "")).not.toMatch(/gradient|box-shadow|text-shadow|background-image|calc\(|display:\s*(flex|grid)|<script/i);
    // Every orange call to action carries a white label (the owner's design); orange is never the colour of text.
    for (const cta of html.match(/<a class="kbp" [^>]*style="[^"]*"/g) ?? []) expect(cta).toContain(`color:${KIT.white}`);
    expect(html).not.toMatch(/[;"]color:#ff4800/);
  });

  it.each(Object.keys(KIT_EMAILS).filter((n) => !ADMIN_EMAILS.includes(n) && n !== "holderMessage"))("%s: one Bootzy headline, as a hosted PNG with its words as alt text (never live Bootzy text)", (name) => {
    const { html } = emails[name]();
    const h1 = html.match(/<h1 [^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";
    expect(h1).toMatch(new RegExp(`^<img class="kdi" src="${site}/email/headline/[a-z-]+\\.png" width="\\d+" height="\\d+" alt="[^"]+"`));
    expect(html).not.toMatch(/font-family:Bootzy/);
  });

  it("an event's photo is the one stored (a JPEG or PNG wherever it fits), never a sized WebP copy (&w=), which Outlook on Windows can't show", () => {
    const withPhoto = { ...event, imageUrl: "/api/events/00000000-0000-4000-8000-000000000001/image?v=1730000000" } as EventRecord;
    const { html } = buildHostSaleEmail({ to: "h@example.com", event: withPhoto, siteUrl: site, orders: 1, lines: [], netCents: 0, sold: 0, capacity: 1 });
    const photos = [html, ...Object.values(emails).map((build) => build().html)].flatMap((h) => h.match(/src="[^"]*\/api\/events\/[^"]*"/g) ?? []);
    expect(photos).toContain(`src="${site}${withPhoto.imageUrl}"`);
    for (const src of photos) expect(src).not.toContain("w=");
  });

  it.each(TICKET_EMAILS)("%s: the ticket is the owner's design: white, a 1.5px black edge, radius 28, Admit one, the title, the dashed line, the QR and its code", (name) => {
    const { html } = emails[name]();
    expect(html).toMatch(/class="ticket" style="[^"]*background-color:#ffffff;border:1.5px solid #000000;border-radius:28px/);
    expect(html).toContain(">Admit one &middot; Sheltüh</td>");
    expect(html).toMatch(/<h2 class="tt" style="margin:0;font-family:'Instrument Sans',Helvetica,Arial,sans-serif;font-size:\d+px;[^"]*font-weight:700;[^"]*text-transform:uppercase/);
    expect(html).toContain("border-top:1.5px dashed #000000"); // the perforation
    expect(html).toMatch(/>Show this at the door &middot; ticket 1 of \d+</);
  });

  it.each(ADMIN_EMAILS)("%s: a white 600px column on white, the outlined Admin tag, one h1 (a hosted headline of fixed words, or live text), where to go in Admin, the footer", (name) => {
    const { html, text } = emails[name]();
    expect(html).toContain('<meta name="color-scheme" content="light only">');
    expect(html).toContain(`<body bgcolor="${KIT.white}"`);
    expect(html).toContain(`bgcolor="${KIT.white}" style="width:100%;max-width:600px;background-color:${KIT.white}"`);
    expect(html).toContain(">Admin</td>");
    expect(html.match(/<h1 /g)).toHaveLength(1);
    // The ops alerts' headings hold an order or event, so they're live text; the others are images.
    const heading = html.match(/<h1 [^>]*>([\s\S]*?)<\/h1>/)![0];
    if (/^(ops|checkout)/.test(name)) expect(heading).toMatch(/^<h1 style="margin:0;font-family:'Instrument Sans',[^"]*font-size:28px;line-height:1\.06;font-weight:700/);
    else expect(heading).toMatch(new RegExp(`^<h1 style="margin:0"><img class="kdi" src="${site}/email/headline/admin-[a-z-]+\\.png"`));
    // The published and application designs end with "Need help?" and the public line instead of the Admin path.
    const publicEnd = name === "eventPublished" || name === "organiserReview";
    for (const part of [html, text]) {
      expect(part.includes("In Admin: Admin →")).toBe(!publicEnd);
      expect(part.includes("Need help? ")).toBe(publicEnd);
      expect(part).toContain(publicEnd ? "Sheltüh · Melbourne" : ADMIN_FOOTER_LINE);
    }
    expect(html).not.toMatch(/Pty Ltd|\bABN\s/);
    expect(html.replaceAll("box-shadow:0 8px 24px rgba(255,72,0,.38)", "")).not.toMatch(/gradient|box-shadow|text-shadow|background-image|calc\(|display:\s*(flex|grid)|<script/i);
  });

  it.each(ADMIN_EMAILS)("%s: no tracking: its images are the inline wordmark (header and footer), and the static dots and headline every copy shares", (name) => {
    const email = emails[name]();
    const images = [...email.html.matchAll(/<img [^>]*src="([^"]*)"/g)].map((m) => m[1]);
    expect(images.filter((src) => src.startsWith("cid:"))).toEqual([`cid:${WORDMARK_CID}`, `cid:${WORDMARK_CID}`]);
    for (const src of images.filter((s) => !s.startsWith("cid:"))) {
      expect(src).toMatch(new RegExp(`^${site}/email/headline/(dots|admin-[a-z-]+)\\.png$`)); // no query, no id
      expect(existsSync(path.join(process.cwd(), "public", new URL(src).pathname)), src).toBe(true);
    }
    expect((email.inlineImages ?? []).map((i) => i.cid)).toEqual([WORDMARK_CID]);
    expect(email.html).not.toContain(`cid:${KIT_ARROW_CID}`);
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

  it("sets the event title in black in the free-confirmation, waitlist and follower emails (Bold 21, capitals)", () => {
    const title = new RegExp(`font-size:21px;line-height:[\\d.]+;font-weight:700;color:${INK};[^"]*text-transform:uppercase[^"]*">${escapeHtml(event.title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<`);
    for (const name of ["freeConfirmation", "waitlistConfirmation", "waitlistAvailable", "followerOne"]) {
      expect(emails[name]().html, name).toMatch(title);
    }
    // The ticket's title is black too.
    expect(emails.ticketPaid().html).toMatch(new RegExp(`font-weight:700;[^"]*color:${INK};[^"]*">(<a [^>]*>)?${escapeHtml(event.title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(</a>)?</h2>`));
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

  it("the host's sale email: thousands are grouped, in the HTML and the text", () => {
    const { html, text } = buildHostSaleEmail({
      to: "host@example.com",
      event,
      siteUrl: site,
      orders: 3,
      lines: [
        { ticketTypeName: "GA", quantity: 1250, admits: 1, amountCents: 3125000 },
        { ticketTypeName: "Table", quantity: 2, admits: 10, amountCents: 50000 },
      ],
      netCents: 2985000,
      sold: 1270,
      capacity: 12000,
    });
    for (const amount of ["A$31,250.00", "A$500.00", "−A$1,900.00", "A$29,850.00"]) expect(html).toContain(`>${amount}<`);
    expect(text).toContain("1,250 × GA: A$31,250.00\n");
    expect(text).toContain("Booking fees you cover: −A$1,900.00\nYour share, after fees: A$29,850.00\n");
    expect(html + text).not.toMatch(/A\$\d{4}/);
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
    expect(message.text).toContain(`You received this email because you are part of ${event.title} on Sheltüh.`);
    expect(message.text).toContain("Report this message: mailto:support@sheltuh.com.au?subject=");
    expect(message.html).toContain('href="https://sheltuh.test/organisers/org_1"');
    // No Reply-To given: no promise that replies reach the host.
    expect(message.replyTo).toBeUndefined();
    expect(`${message.html}${message.text}`).not.toContain("reply to this email");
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

  it("keeps each email's own content: QR tickets, seat lines, totals with booking fees", () => {
    const paid = emails.ticketPaid();
    // An inline QR for each ticket (Figma "Ticket email v3": every ticket in full), plus the inline wordmark
    // (header and footer, the only other cid image).
    expect(paid.html.match(/<img src="cid:ticket-qr-/g)).toHaveLength(2);
    expect(paid.html).toContain(">Show this at the door &middot; ticket 2 of 2<");
    expect(paid.html.match(/src="cid:/g)).toHaveLength(4);
    expect(paid.html).toContain('<img src="cid:sheltuh-wordmark@sheltuh.com.au"');
    // The order's total and the way there are in the plain text (the owner's ticket has neither).
    expect(paid.text).toContain("incl. booking fees");
    expect(paid.text).toContain("Get directions: ");
    expect(emails.ticketSeated().html).toContain("Stalls · Row A · Seat 2");
    const seated = emails.freeConfirmationSeated();
    expect(seated.html).toContain("Stalls · Row A · Seat 2");
    expect(seated.html).toContain("only held once you confirm");
    expect(emails.freeConfirmation().html).toContain(">2 × General admission</td>");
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

describe("the event reminder", () => {
  it("reads in order: the label, the Bootzy headline, the summary, the event card with its photo, the button, the When / Where rows, the footer", () => {
    const { html } = reminderOf();
    const order = [
      ">Tomorrow · Sat 6 Mar</td>",
      'alt="See you there."',
      ">See you tomorrow at Neon &#38; &#60;Static&#62;.</p>",
      `src="${site}/api/events/`,
      ">Sat 6 Mar · 8 pm–12 am</p>",
      ">Neon &#38; &#60;Static&#62;</p>",
      ">The Cellar Door</p>",
      ">Open your ticket<",
      ">Saturday 6 March 2027</div>",
      "Add to calendar: ",
      ">12 Hosier Lane, Melbourne VIC 3000</div>",
      "Get directions&nbsp;&#8599;",
      "support@sheltuh.com.au</a>",
      ">You’re getting this email because you have tickets for this event.",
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

  it("the event's photo is the card's thumbnail when it has one, left out otherwise", () => {
    const { html } = reminderOf();
    expect(html).toMatch(new RegExp(`<img class="[^"]*" src="${site}/api/events/[^"]*" width="\\d+"[^>]*alt=""`));
    expect(html.match(/\/api\/events\//g)).toHaveLength(1);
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
    }
  });

  it("leaves out the venue row and Get directions when there is no venue or address", () => {
    const { html } = reminderOf({ venueName: "", venueAddress: "", suburb: "" });
    expect(html).not.toContain(">Where</td>");
    expect(html).not.toContain("Get directions");
  });

  it("is only an automatic message: the wordmark inline, no unsubscribe, the plain text complete", () => {
    const email = reminderOf();
    expect((email.inlineImages ?? []).map((i) => i.cid)).toEqual([WORDMARK_CID]);
    expect(email.headers).toEqual({ "Auto-Submitted": "auto-generated" });
    expect(email.text).toContain("Open your ticket: https://sheltuh.test/checkout/success?session_id=ord_abc");
    expect(email.text).toContain("Need help? support@sheltuh.com.au");
    expect(email.text.toLowerCase()).not.toContain("unsubscribe");
  });

  it("escapes organiser text: the title, and the venue and address in the Ticket card and the detail rows", () => {
    const { html } = reminderOf({ title: "<b>Hi</b>", venueName: "<i>V</i>", venueAddress: "1 <u>St</u>" });
    expect(html).not.toMatch(/<\/?(b|i|u)>/);
    expect(html).toContain("&#60;b&#62;Hi&#60;/b&#62;");
    // The venue: once in the event card, once as the Where row's title.
    expect(html).toContain(">&#60;i&#62;V&#60;/i&#62;</p>");
    expect(html).toContain(">&#60;i&#62;V&#60;/i&#62;</div>");
    expect(html).toContain("1 &#60;u&#62;St&#60;/u&#62;");
    // With no venue name, the address is the venue row's title: still escaped.
    const addressOnly = reminderOf({ venueName: "", venueAddress: "1 <u>St</u>" }).html;
    expect(addressOnly).not.toMatch(/<\/?u>/);
    expect(addressOnly).toContain("1 &#60;u&#62;St&#60;/u&#62;");
  });
});

describe("the message to ticket holders (the owner's Jan 2027 design)", () => {
  /** Each piece appears after the one before it. */
  const inOrder = (html: string, pieces: string[]) => {
    let at = -1;
    for (const piece of pieces) {
      const next = html.indexOf(piece, at + 1);
      expect(next, piece).toBeGreaterThan(at);
      at = next;
    }
  };
  const published = {
    ...event,
    status: "published",
    slug: "block-party",
    title: "Tell a Friend <Block party>",
    venueName: "Artful Yoga Gallery",
    venueAddress: "1 Vale St",
    suburb: "St Kilda",
    startsAt: "2026-12-13T01:00:00.000Z",
    imageUrl: IMAGE_PATH,
  } as EventRecord;
  const designed = (overrides: Partial<Parameters<typeof buildHolderMessageEmail>[0]> = {}) =>
    buildHolderMessageEmail({
      to: "fan@example.com",
      messageId: "00000000-0000-4000-8000-000000000002",
      eventTitle: published.title,
      organiserName: "Mukisa",
      organiserId: "org_1",
      subject: "See you Sunday, [First name]",
      body: "heyyy [First name]! so excited.\nBring <ID>.\n\nSee you, [FIRST NAME].",
      siteUrl: site,
      stopToken: "t".repeat(43),
      event: published,
      firstName: "Sam",
      replyTo: "host@example.com",
      ...overrides,
    });

  it("the event row (photo, title as the h1, 'Dec 13, 12:00 PM · venue, address', the arrow), the host, the words, View event, why, then Report and Stop", () => {
    const { html } = designed();
    const link = `${site}/events/block-party`;
    inOrder(html, [
      `src="${site}${IMAGE_PATH}" width="64"`,
      ">Tell a Friend &#60;Block party&#62;</h1>",
      ">Dec 13, 12:00 PM · Artful Yoga Gallery, 1 Vale St, St Kilda</p>",
      `href="${link}" title="View event" aria-label="View event"`,
      "&#8599;",
      ">M</td>",
      ">Mukisa</a>",
      "heyyy Sam! so excited.<br>Bring &#60;ID&#62;.</p>",
      "See you, Sam.</p>",
      `href="${link}" style="display:inline-block;padding:14px 24px;`,
      ">View event</a>",
      `You received this email because you are part of <a href="${link}" style="color:#d03e00;text-decoration:underline">Tell a Friend &#60;Block party&#62;</a> on Sheltüh. To contact the host, reply to this email.`,
      'href="mailto:support@sheltuh.com.au"',
      "Sheltüh · Melbourne",
      ">Report this message</a>",
      ">Stop messages from Mukisa</a>",
    ]);
    // The button: black Bold text on orange, radius 10.
    expect(html).toMatch(/bgcolor="#ff4800" style="background-color:#ff4800;border-radius:10px;[^"]*"><a href="[^"]+" style="[^"]*font-weight:700;color:#000000;text-decoration:none;border-radius:10px">View event<\/a>/);
    // The body text: Instrument Sans Regular 16, line height 1.55.
    expect(html).toMatch(/font-size:16px;line-height:1\.55;font-weight:400;color:#000000;[^"]*">heyyy Sam!/);
    // Gone: the outlined event card, "Message from the host", who it was sent to, "About {host}", "View order".
    expect(html).not.toContain("border-radius:22px");
    expect(html).not.toContain("Message from the host");
    expect(html).not.toContain("Sent to everyone with a ticket");
    expect(html).not.toContain("About Mukisa");
    expect(html).not.toContain("View order");
  });

  it("the plain text follows the same order", () => {
    const { text } = designed();
    inOrder(text, [
      "Tell a Friend <Block party>\nDec 13, 12:00 PM · Artful Yoga Gallery, 1 Vale St, St Kilda\n",
      "\nMukisa\n",
      "heyyy Sam! so excited.\nBring <ID>.\n\nSee you, Sam.",
      `View event: ${site}/events/block-party`,
      "You received this email because you are part of Tell a Friend <Block party> on Sheltüh. To contact the host, reply to this email.",
      "Report this message: mailto:",
      "Stop messages from Mukisa: https://sheltuh.test/holder-messages/stop#token=",
      "Need help? support@sheltuh.com.au",
      "Privacy policy: ",
    ]);
    expect(text).not.toContain("[First name]");
  });

  it("'[First name]' (any case) becomes the reader's first name in the subject, the preheader and the text; 'there' without one", () => {
    const named = designed();
    expect(named.subject).toBe("Tell a Friend <Block party>: See you Sunday, Sam");
    expect(named.html).toContain(">See you Sunday, Sam&nbsp;"); // the preheader
    for (const firstName of [null, undefined, ""]) {
      const unnamed = designed({ firstName });
      expect(unnamed.subject).toBe("Tell a Friend <Block party>: See you Sunday, there");
      expect(unnamed.text).toContain("heyyy there! so excited.");
      expect(unnamed.text).toContain("See you, there.");
      expect(unnamed.html).not.toMatch(/\[first name\]/i);
    }
    // Only the exact placeholder: nothing like it is touched.
    expect(designed({ body: "Hi [First  name], [Firstname], [first name, {First name}." }).text).toContain("Hi [First  name], [Firstname], [first name, {First name}.");
    // The name is escaped like the rest of the text.
    expect(designed({ firstName: "<b>Sam</b>" }).html).toContain("heyyy &#60;b&#62;Sam&#60;/b&#62;!");
  });

  it("Reply-To is the host's address when given, and the email says replies reach them; without one, neither", () => {
    const withReply = designed();
    expect(withReply.replyTo).toBe("host@example.com");
    const without = designed({ replyTo: undefined });
    expect(without.replyTo).toBeUndefined();
    expect(`${without.html}${without.text}`).not.toContain("reply to this email");
    expect(without.text).toContain("You received this email because you are part of Tell a Friend <Block party> on Sheltüh.\n");
  });

  it("the host's photo in the tile when they have one; no event: the title alone, no photo, arrow or button", () => {
    const thumb = "/api/organisers/org_1/logo?size=thumb&v=1";
    const { html } = designed({ event: { ...published, organiserLogoThumbUrl: thumb } });
    expect(html).toContain(`<img class="kha" src="${site}${thumb.replace("&", "&#38;")}" width="36" alt=""`);
    expect(html).not.toContain(">M</td>");
    const bare = designed({ event: undefined });
    expect(bare.html).toContain(">Tell a Friend &#60;Block party&#62;</h1>");
    expect(bare.html).not.toContain('width="64"');
    expect(bare.html).not.toContain("&#8599;");
    expect(bare.html).not.toContain(">View event</a>");
    expect(bare.html).toContain("you are part of Tell a Friend &#60;Block party&#62; on Sheltüh.");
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
      ">Event resubmitted · Needs review</td>",
      'alt="An organiser resubmitted an event."',
      ">As submitted by the organiser:</h2>",
      ">Neon &#38; &#60;Static&#62;</td>",
      ">Cellar Door Sound</td>",
      `href="${site}/admin/events?status=pending_review"`,
      ">Review changes<",
      ">In Admin: Admin → Events → Waiting for review</p>",
      `>${ADMIN_FOOTER_LINE} `,
      `>${reason}</div>`,
    ]);
    expect(html).toMatch(row("Event", "Neon &#38; &#60;Static&#62;"));
    expect(html).toMatch(row("Date", "Sat 6 Mar · 8 pm"));
    // The organiser's text never reaches the heading (also the title tag).
    expect(html).toContain("<title>An organiser resubmitted an event.</title>");
    expect(html.match(/<h1 [\s\S]*?<\/h1>/)![0]).not.toContain("Static");
  });

  it("the published and joined emails lead with what happened, then the organiser's text", () => {
    inOrder(emails.eventPublished().html, [
      ">Published event</td>",
      'alt="An organiser published an event"',
      ">It went live without review. Check it, and unpublish it if it shouldn’t be on Sheltüh.</p>",
      ">As submitted by the organiser:</h2>",
      ">Title</td>",
      ">Cellar Door &#60;Sound&#62;</td>",
      ">Sold on tickets.example.com</td>",
      `href="${site}/admin/events?status=published&#38;view=recent"`,
      ">Open recently published events<",
      ">Need help? ",
    ]);
    inOrder(emails.organiserJoined().html, [
      ">Organiser joined</td>",
      'alt="An organiser joined with a link."',
      ">They used an organiser link, so they were approved straight away.</p>",
      ">Cellar Door &#60;Sound&#62;</td>",
      `href="${site}/admin/organisers?status=approved"`,
    ]);
  });

  it("the plain text says the same as the HTML, in the same order", () => {
    const { text } = emails.eventPublished();
    expect(text).toBe(
      [
        "Published event",
        "An organiser published an event",
        "It went live without review. Check it, and unpublish it if it shouldn’t be on Sheltüh.",
        "",
        "As submitted by the organiser:",
        "Title: Neon & <Static>",
        "Organiser: Cellar Door <Sound>",
        "Starts: Saturday 6 March 2027, 8:00 pm AEDT",
        "Tickets: Sold on tickets.example.com",
        "",
        `Open recently published events: ${site}/admin/events?status=published&view=recent`,
        "",
        "Need help? support@sheltuh.com.au",
        "",
        reason,
        "Sheltüh · Melbourne",
      ].join("\n"),
    );
    expect(emails.organiserReview().text).toMatch(/^Organiser review\nAn organiser application is waiting for review\n\nAs submitted by the organiser:\nOrganiser name: Cellar Door Sound\n\n/);
  });

  it("the payment exception: the orange banner, the status, the heading, the lead, the rows, what to do, the buttons and where", () => {
    const { html, text } = emails.opsAlertUrgent();
    inOrder(html, [
      ">URGENT: a payment didn&#39;t match its order. Check it, and its automatic refund, in Stripe.&nbsp;", // the preheader
      `bgcolor="${KIT.orange}"`,
      ">Ops alert · Urgent payment problem</td>",
      ">Payments · Needs a person now</td>",
      ">Payment amount mismatch: order #7C1F2E0A.</h1>",
      ">A payment didn&#39;t match its order. Check it, and its automatic refund, in Stripe.</p>",
      ">#7C1F2E0A</td>",
      ">A$149.60</td>",
      ">What to do</h2>",
      ">Stripe charged a different amount",
      `Open exceptions: GET ${site}/api/admin/payment-exceptions (admin sign-in).`,
      `href="${site}/admin/payouts"`,
      'href="https://dashboard.stripe.com/events/evt_123"',
      ">In Admin: Admin → Payouts</p>",
      ">You’re getting this because this address gets Sheltüh’s ops alerts.</div>",
    ]);
    expect(html).toMatch(row("Order total", "A$149.60"));
    expect(text).toMatch(/^Payment amount mismatch\n\nOps alert · Urgent payment problem\nPayments · Needs a person now\nPayment amount mismatch: order #7C1F2E0A\.\nA payment didn't match its order\..*\n\nOrder: #7C1F2E0A\nOrder status: failed\n/);
    expect(text).toContain(`\nOpen exceptions: GET ${site}/api/admin/payment-exceptions (admin sign-in).\n\n`);
    expect(text.endsWith(`You’re getting this because this address gets Sheltüh’s ops alerts.\n${ADMIN_FOOTER_LINE}`)).toBe(true);
    // Not urgent, no order yet: no urgent line, and the row says so.
    const plain = emails.opsAlertUnmatched();
    expect(plain.html).toContain(">Partial refund.</h1>");
    expect(plain.html).toContain(">Ops alert · Payment problem</td>");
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

/**
 * Renders every Sheltüh email with the data of its Figma frame (page "All
 * emails" and the 1201 ticket page) and screenshots each at the frames'
 * widths, 648 (the 600 column on its page) and 375, with Playwright's
 * Chromium at deviceScaleFactor 2. Sends nothing and touches no service.
 *
 *   node --import tsx scripts/preview-all-emails.ts [--out=dir] [--only=name,name] [--photos=dir]
 *
 * Output: <name>.html, <name>.txt and <name>-648.png / <name>-375.png per
 * email, plus manifest.json (each name with its Figma frame ids), which
 * scripts/preview-email-compare.py puts side by side with the Figma PNGs.
 * Everything is self-contained: `cid:` images, the hosted icons, the fonts
 * and the event photos are swapped for data URIs of local files (nothing is
 * fetched). `--photos`: a folder with here-and-now.jpg (the frames' poster);
 * the stock photos in public/events stand in for the others. A browser
 * isn't an email client: check real clients before trusting the layout.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAuthEmailTemplates, EMAIL as AUTH_EMAIL, TOKEN as AUTH_TOKEN } from "../lib/server/auth-email-templates";
import { buildEventPublishedEmail, buildEventReviewEmail, buildOrganiserJoinedEmail, buildOrganiserReviewEmail } from "../lib/server/admin-review-email";
import type { EmailMessage } from "../lib/server/email";
import { buildEventReminderEmail } from "../lib/server/event-reminder-email";
import { buildFollowerNewEventsEmail } from "../lib/server/follower-email";
import { buildFreeConfirmationEmail } from "../lib/server/free-confirmation-email";
import { buildHolderMessageEmail } from "../lib/server/holder-message-email";
import { buildHostSaleEmail, type HostSaleEmailInput } from "../lib/server/host-sale-email";
import { buildInviteEmail } from "../lib/server/invite-email";
import {
  buildMemberWelcomeEmail,
  buildOrganiserAfterEventEmail,
  buildOrganiserBeyondTicketsEmail,
  buildOrganiserMeetingEmail,
  buildOrganiserNextStepsEmail,
  buildOrganiserWelcomeEmail,
} from "../lib/server/onboarding-email";
import { buildCheckoutSurgeAlertEmail, buildOpsAlertEmail } from "../lib/server/ops-alert-email";
import { buildTicketEmail } from "../lib/server/ticket-email";
import { buildTransferAcceptedEmail, buildTransferBackEmail, buildTransferOfferEmail, buildTransferTicketEmail } from "../lib/server/ticket-transfer-email";
import type { EventRecord, OrderRecord } from "../lib/server/types";
import { buildOrderNotReservedEmail } from "../lib/server/order-refund-email";
import { buildWaitlistAvailableEmail, buildWaitlistConfirmationEmail } from "../lib/server/waitlist-email";

const args = process.argv.slice(2);
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const siteUrl = "https://sheltuh.com.au";
const outDir = path.resolve(arg("out") ?? path.join(tmpdir(), "sheltuh-all-emails"));
const only = arg("only")?.split(",");
const photosDir = arg("photos");
const PINNED_CHROMIUM = "/opt/pw-browsers/chromium";

// Built "now": two days before Here & Now (Thu 12 Nov 2026, 3:12 pm AEDT), as the frames' dates read.
const NOW = new Date("2026-11-13T04:12:00.000Z");
process.env.NEXT_PUBLIC_TICKET_TRANSFERS ??= "1";

/** The fictional events' image paths, the shape the API gives them; each swapped for a local photo. */
const image = (n: number) => `/api/events/00000000-0000-4000-8000-00000000e00${n}/image?v=1`;
const PHOTOS: Record<string, string> = {
  [image(1)]: photosDir && existsSync(path.join(photosDir, "here-and-now.jpg")) ? path.join(photosDir, "here-and-now.jpg") : "public/events/gallery-opening.jpg",
  [image(2)]: "public/events/record-shop-dj.jpg",
  [image(3)]: "public/events/street-market.jpg",
  [image(4)]: photosDir && existsSync(path.join(photosDir, "tell-a-friend.jpg")) ? path.join(photosDir, "tell-a-friend.jpg") : "public/events/gallery-opening.jpg",
};

const hereAndNow = {
  eventId: "00000000-0000-4000-8000-00000000e001",
  slug: "here-and-now",
  title: "Here & Now",
  venueName: "Interconnect Studio",
  venueAddress: "16 Catherine St",
  suburb: "Coburg North",
  state: "VIC",
  startsAt: "2026-11-14T06:00:00.000Z", // Sat 14 Nov, 5:00 pm AEDT
  endsAt: "2026-11-14T10:00:00.000Z",
  lastEntryAt: "2026-11-14T09:00:00.000Z",
  status: "published",
  imageUrl: image(1),
  ticketNote: "Be here. Be now. Phones stay in the pouch.",
  organiserId: "00000000-0000-4000-8000-00000000a001",
  organiserName: "Here & Now Collective",
  beforeYouGo: [
    { label: "Entry", value: "Doors open 5:00 pm · last entry 8:00 pm." },
    { label: "Age", value: "18+ event — bring photo ID that matches the ticket holder name." },
    { label: "Phones", value: "Phone-free night: scan in with your phone, then it goes into a locked pouch until you leave. It unlocks at the exit." },
  ],
} as EventRecord;
const openStudio = {
  ...hereAndNow,
  eventId: "00000000-0000-4000-8000-00000000e002",
  slug: "open-studio",
  title: "Open Studio",
  venueName: "Coburg Studio",
  venueAddress: "12 Sydney Rd",
  suburb: "Coburg",
  startsAt: "2026-11-15T03:00:00.000Z", // Sun 15 Nov, 2 pm
  endsAt: "2026-11-15T07:00:00.000Z",
  lastEntryAt: undefined,
  imageUrl: image(2),
  beforeYouGo: [
    { label: "Entry", value: "Doors open 2:00 pm · free entry with your ticket." },
    { label: "Age", value: "All ages — under 16s come with an adult." },
  ],
} as EventRecord;
const zineFair = {
  ...hereAndNow,
  eventId: "00000000-0000-4000-8000-00000000e003",
  slug: "zine-fair",
  title: "Zine Fair",
  venueName: "Brunswick Town Hall",
  venueAddress: "233 Sydney Rd",
  suburb: "Brunswick",
  startsAt: "2026-11-20T00:00:00.000Z", // Fri? 20 Nov 11 am AEDT
  endsAt: "2026-11-20T06:00:00.000Z",
  lastEntryAt: undefined,
  imageUrl: image(3),
  organiserId: "00000000-0000-4000-8000-00000000a002",
  organiserName: "Paper Trail Collective",
  beforeYouGo: [],
} as EventRecord;
const summerEdition = {
  ...hereAndNow,
  eventId: "00000000-0000-4000-8000-00000000e005",
  slug: "here-and-now-summer",
  title: "Here & Now — Summer edition",
  startsAt: "2026-12-12T07:00:00.000Z", // Sat 12 Dec, 6 pm AEDT
  endsAt: "2026-12-12T11:00:00.000Z",
} as EventRecord;
const lateNight = {
  ...hereAndNow,
  eventId: "00000000-0000-4000-8000-00000000e006",
  slug: "late-night-listening",
  title: "Late Night Listening",
  venueName: "Northcote Social Club",
  suburb: "Northcote",
  startsAt: "2026-12-05T09:00:00.000Z", // Fri 5 Dec, 8 pm AEDT
  endsAt: "2026-12-05T12:00:00.000Z",
  imageUrl: image(2),
} as EventRecord;
/** The owner's real event (Mukisa's "Tell a Friend to Tell a Friend"), for the long-content check. */
const tellAFriend = {
  ...hereAndNow,
  eventId: "00000000-0000-4000-8000-00000000e004",
  slug: "tell-a-friend-to-tell-a-friend",
  title: "Tell a Friend to Tell a Friend · Block party",
  venueName: "Artful Yoga Gallery",
  venueAddress: "1 Vale St",
  suburb: "St Kilda",
  startsAt: "2026-12-13T01:00:00.000Z", // Sun 13 Dec, 12:00 pm AEDT
  endsAt: "2026-12-13T06:00:00.000Z",
  lastEntryAt: undefined,
  imageUrl: image(4),
  organiserName: "Mukisa",
  organiserId: "00000000-0000-4000-8000-00000000a004",
} as EventRecord;

const ORDER_ID = "ord_a90133c95b3d4f6e9a182d4c6b8e0f13";
const order = (codes: string[], unit: number, fee: number, name = "Second release", id = ORDER_ID) =>
  ({
    orderId: id,
    buyerEmail: "alex@example.com",
    status: "paid",
    subtotalCents: unit * codes.length,
    buyerFeeCents: fee * codes.length,
    totalCents: (unit + fee) * codes.length,
    createdAt: "2026-11-12T10:41:00.000Z",
    lineItems: [{ ticketTypeId: "t2", ticketTypeName: name, unitPriceCents: unit, feePolicy: "buyer-pays" as const, quantity: codes.length }],
    tickets: codes.map((code) => ({ ticketCode: code, ticketTypeId: "t2", ticketTypeName: name })),
  }) as OrderRecord;
const FIGMA_TICKET = { wallet: { google: true, apple: true } as const };

const MUKISA_LONG = [
  "Hey [First name],",
  "",
  "TELL A FRIEND TO TELL A FRIEND.",
  "",
  "We’re taking over Artful Yoga Gallery for one long Sunday afternoon: music on the deck, paint on the walls and the whole street invited. Bring the friend who always says “next time” — this is next time.",
  "",
  "WHEN: SUN 13 DEC 2026 · 12PM–5PM",
  "WHERE: ARTFUL YOGA GALLERY · 1 VALE STREET, ST KILDA VIC",
  "",
  "WHAT’S HAPPENING",
  "Live sets from 12, a community mural from 1, and food from the neighbours’ kitchen all afternoon. There’s a quiet room upstairs if you need a minute, and the garden stays open until the last song.",
  "",
  "ABOUT THE VENUE",
  "Artful Yoga Gallery is a light-filled studio and gallery a short walk from the Acland Street tram stop. It’s step-free at the front door; bikes go in the laneway racks.",
  "",
  "Tell a friend,",
  "Mukisa",
].join("\n");

/** A host's sale email (one order, buyers paying the fee) with `change`. */
const hostSale = (change: Partial<HostSaleEmailInput> = {}) => () =>
  buildHostSaleEmail({
    to: "host@example.com",
    event: hereAndNow,
    siteUrl,
    orders: 1,
    lines: [{ ticketTypeName: "Second release", quantity: 2, admits: 1, amountCents: 4600 }],
    netCents: 4600,
    sold: 14,
    capacity: 120,
    ...change,
  });

interface Preview {
  email: () => EmailMessage;
  /** The Figma frames: desktop (648) and phone (375), when drawn. */
  figma: { desktop?: string; mobile?: string };
}

const previews: Record<string, Preview> = {
  // --- 01 · Customer emails (578:12160) ---
  "c1-holder-message": {
    figma: { desktop: "578:12167", mobile: "578:12216" },
    email: () =>
      buildHolderMessageEmail({
        to: "alex@example.com",
        messageId: "7a1c2e0a-5b3d-4f6e-9a18-2d4c6b8e0f13",
        eventTitle: hereAndNow.title,
        organiserName: "Here & Now Collective",
        organiserId: hereAndNow.organiserId!,
        subject: "Doors now open at 5:30",
        body: "Hi all — doors now open at 5:30 pm, not 5:00. The first set still starts at 6:00.\n\nBring a jacket, the courtyard gets cold after dark. See you Saturday!",
        siteUrl,
        stopToken: "preview-stop-token",
        event: hereAndNow,
        orderId: ORDER_ID,
        sentAt: "2026-11-13T05:10:00.000Z",
      }),
  },
  "c2-free-confirmation": {
    figma: { desktop: "578:12266", mobile: "578:12314" },
    email: () =>
      buildFreeConfirmationEmail(
        "alex@example.com",
        openStudio,
        [{ ticketTypeId: "t", ticketTypeName: "Free entry", unitPriceCents: 0, feePolicy: "buyer-pays", quantity: 2 }],
        `${siteUrl}/checkout/confirm#token=preview`,
        24,
      ),
  },
  "s1-first-sale": { figma: {}, email: hostSale({ lines: [{ ticketTypeName: "First release", quantity: 1, admits: 1, amountCents: 2300 }], netCents: 2300, sold: 1 }) },
  "s2-grouped-sales": {
    figma: {},
    email: hostSale({
      orders: 9,
      lines: [
        { ticketTypeName: "Second release", quantity: 11, admits: 1, amountCents: 25300 },
        { ticketTypeName: "Table", quantity: 2, admits: 4, amountCents: 16000 },
        { ticketTypeName: "Door list", quantity: 1, admits: 1, amountCents: 0 },
      ],
      netCents: 40240,
      sold: 34,
      dailyLimitReached: 10,
    }),
  },
  "s3-free-only": {
    figma: {},
    email: hostSale({ event: openStudio, lines: [{ ticketTypeName: "Free entry", quantity: 2, admits: 1, amountCents: 0 }], netCents: 0, sold: 9, capacity: 60 }),
  },
  "s4-long-names": {
    figma: {},
    email: hostSale({
      event: {
        ...tellAFriend,
        title: "Tell a Friend to Tell a Friend, We’re Throwing a Neighbourhood Block Party and Everyone on Vale Street Is Invited This Summer",
        venueName: "The Artful Yoga Gallery and Community Performance Space",
      },
      orders: 3,
      lines: [
        { ticketTypeName: "Second release general admission with a drink on arrival and early entry to the mural wall", quantity: 1250, admits: 1, amountCents: 3125000 },
        { ticketTypeName: "Neighbourhoodcommunitysupporterssupersaverconcessionticket", quantity: 2, admits: 10, amountCents: 50000 },
      ],
      netCents: 2985000,
      sold: 1270,
      capacity: 12000,
    }),
  },
  "t9-order-not-reserved": {
    figma: {},
    email: () =>
      buildOrderNotReservedEmail(
        "alex@example.com",
        { orderId: "ord_0a1b2c3d4e5f60718293a4b5c6d7e8f9", eventTitle: "Zine Fair", totalCents: 6460 },
        { slug: "zine-fair", status: "published" },
        siteUrl,
      ),
  },
  "c3-waitlist-confirm": {
    figma: { desktop: "578:12363", mobile: "578:12413" },
    email: () => buildWaitlistConfirmationEmail("alex@example.com", zineFair, `${siteUrl}/waitlist/confirm#token=preview`, 24),
  },
  "c4-waitlist-available": {
    figma: { desktop: "578:12464", mobile: "578:12511" },
    email: () =>
      buildWaitlistAvailableEmail("alex@example.com", zineFair, `${siteUrl}/events/zine-fair#tickets`, `${siteUrl}/waitlist/leave#token=preview`),
  },
  "c5-follower-new-events": {
    figma: { desktop: "578:12559", mobile: "578:12611" },
    email: () =>
      buildFollowerNewEventsEmail({
        to: "alex@example.com",
        organiserName: "Here & Now Collective",
        organiserId: hereAndNow.organiserId!,
        events: [summerEdition, lateNight],
        total: 2,
        siteUrl,
        unsubscribeLink: `${siteUrl}/following/unsubscribe#token=preview`,
        alsoFollowing: [
          { id: "00000000-0000-4000-8000-00000000a002", name: "Paper Trail Collective" },
          { id: "00000000-0000-4000-8000-00000000a003", name: "Print Club" },
          { id: "00000000-0000-4000-8000-00000000a005", name: "Northcote Social Club" },
        ],
      }),
  },
  "c6-member-invite": {
    figma: { desktop: "578:12664", mobile: "578:12708" },
    email: () => buildInviteEmail({ to: "sam@example.com", kind: "member", link: `${siteUrl}/invite#token=preview`, daysValid: 14, siteUrl, inviterName: "Kome" }),
  },
  "c7-member-welcome": {
    figma: { desktop: "578:12753", mobile: "578:12811" },
    email: () => buildMemberWelcomeEmail({ to: "sam@example.com", firstName: "Sam", siteUrl }),
  },
  "c8-organiser-invite": {
    figma: { desktop: "578:12870", mobile: "578:12914" },
    email: () =>
      buildInviteEmail({
        to: "sam@example.com",
        kind: "organiser",
        organiserName: "Print Club",
        link: `${siteUrl}/invite#token=preview`,
        daysValid: 7,
        siteUrl,
        inviterName: "Kome",
      }),
  },
  // The owner's real content: Mukisa's two emails, on the frame they are (Message from the organiser).
  "r1-mukisa-message": {
    figma: { desktop: "578:12167", mobile: "578:12216" },
    email: () =>
      buildHolderMessageEmail({
        to: "alex@example.com",
        messageId: "7a1c2e0a-5b3d-4f6e-9a18-2d4c6b8e0f14",
        eventTitle: tellAFriend.title,
        organiserName: "Mukisa",
        organiserId: tellAFriend.organiserId!,
        subject: "See you Sunday",
        body: "heyyy [First name]! so excited to see you on Sunday. Doors are at 12 — come early for the first set, bring a friend (and tell them to bring a friend).\n\nIt might rain, so there’s cover in the garden. Any questions, just reply to this email.",
        siteUrl,
        stopToken: "preview-stop-token",
        event: tellAFriend,
        orderId: ORDER_ID,
        sentAt: "2026-12-11T23:02:00.000Z",
      }),
  },
  "r2-mukisa-announcement": {
    figma: { desktop: "578:12167", mobile: "578:12216" },
    email: () =>
      buildHolderMessageEmail({
        to: "alex@example.com",
        messageId: "7a1c2e0a-5b3d-4f6e-9a18-2d4c6b8e0f15",
        eventTitle: tellAFriend.title,
        organiserName: "Mukisa",
        organiserId: tellAFriend.organiserId!,
        subject: "Tell a friend to tell a friend",
        body: MUKISA_LONG,
        siteUrl,
        stopToken: "preview-stop-token",
        event: tellAFriend,
        orderId: ORDER_ID,
        sentAt: "2026-12-01T22:30:00.000Z",
      }),
  },
  // --- 02 · Admin & ops (579:12160) ---
  "d1-event-submitted": {
    figma: { desktop: "579:12178", mobile: "579:12499" },
    email: () =>
      buildEventReviewEmail({
        to: "admin@example.com",
        title: "Here & Now — Summer edition",
        organiserName: "Here & Now Collective",
        startsAt: summerEdition.startsAt,
        ...("endsAt" in summerEdition ? { endsAt: summerEdition.endsAt as string } : {}),
        resubmitted: false,
        siteUrl,
        venue: "Interconnect Studio, Coburg North",
        tickets: "120 · from A$19.50 · buyer pays fee",
        organiserApprovedAt: "2026-11-02T01:00:00.000Z",
        followers: 214,
        submittedAt: "2026-11-25T03:14:00.000Z",
      }),
  },
  "d2-event-resubmitted": {
    figma: { desktop: "579:12226" },
    email: () =>
      buildEventReviewEmail({
        to: "admin@example.com",
        title: "Late Night Listening",
        organiserName: "Here & Now Collective",
        startsAt: lateNight.startsAt,
        ...("endsAt" in lateNight ? { endsAt: lateNight.endsAt as string } : {}),
        resubmitted: true,
        siteUrl,
        submittedAt: "2026-11-25T04:40:00.000Z",
        resubmission: 2,
        askedFor: "Venue address is missing.",
      }),
  },
  "d3-event-published": {
    figma: { desktop: "579:12271" },
    email: () =>
      buildEventPublishedEmail({
        to: "admin@example.com",
        title: "Zine Fair",
        organiserName: "Paper Trail Collective",
        startsAt: zineFair.startsAt,
        ...("endsAt" in zineFair ? { endsAt: zineFair.endsAt as string } : {}),
        siteUrl,
        publishedAt: "2026-11-25T05:02:00.000Z",
        followers: 140,
        eventUrl: `${siteUrl}/events/zine-fair`,
      }),
  },
  "d4-organiser-application": {
    figma: { desktop: "579:12316" },
    email: () =>
      buildOrganiserReviewEmail({
        to: "admin@example.com",
        organiserName: "Print Club",
        siteUrl,
        application: {
          categories: "Art · Workshop",
          appliedAt: "2026-11-25T00:20:00.000Z",
        },
      }),
  },
  "d5-organiser-joined": {
    figma: { desktop: "579:12364" },
    email: () =>
      buildOrganiserJoinedEmail({
        to: "admin@example.com",
        organiserName: "Almost",
        siteUrl,
        linkMadeAt: "2026-11-09T07:39:00.000Z",
        joinedAt: "2026-11-17T21:07:00.000Z",
        events: 0,
      }),
  },
  "d6-payment-problem": {
    figma: { desktop: "579:12404", mobile: "579:12547" },
    email: () =>
      buildOpsAlertEmail(
        "ops@example.com",
        {
          kind: "refund_not_completed",
          reference: "#7C1F2E0A",
          orderStatus: "voided",
          urgent: true,
          details: { refundId: "re_123", status: "failed" } as never,
          stripeEventId: "evt_1Q2W3E4R5T6Y",
          openedAt: new Date("2026-11-25T08:02:00.000Z"),
        },
        siteUrl,
      ),
  },
  "d7-checkout-surge": {
    figma: { desktop: "579:12453" },
    email: () =>
      buildCheckoutSurgeAlertEmail(
        "ops@example.com",
        {
          eventId: zineFair.eventId,
          eventTitle: "Zine Fair",
          eventSlug: "zine-fair",
          threshold: 200,
          window: "10 minutes",
          queuedAt: new Date("2026-11-25T08:02:00.000Z"),
        },
        siteUrl,
      ),
  },
  // --- 03 · Organiser emails (526:15940, 526:16428) ---
  "o1-a1-application-received": {
    figma: { desktop: "526:16131", mobile: "526:16171" },
    email: () => buildOrganiserWelcomeEmail({ to: "sam@example.com", status: "pending", siteUrl }),
  },
  "o2-a2-approved": {
    figma: { desktop: "526:15942", mobile: "526:15982" },
    email: () => buildOrganiserWelcomeEmail({ to: "sam@example.com", status: "approved", siteUrl }),
  },
  "o3-a3-before-first-event": {
    figma: { desktop: "526:16023", mobile: "526:16077" },
    email: () => buildOrganiserNextStepsEmail({ to: "sam@example.com", siteUrl }),
  },
  "o4-a4-beyond-tickets": {
    figma: { desktop: "526:16212", mobile: "526:16264" },
    email: () => buildOrganiserBeyondTicketsEmail({ to: "sam@example.com", siteUrl }),
  },
  "o5-a5-after-event": {
    figma: { desktop: "526:16317", mobile: "526:16372" },
    email: () =>
      buildOrganiserAfterEventEmail({
        to: "sam@example.com",
        siteUrl,
        stats: { eventTitle: "[Event name]", analyticsHref: `${siteUrl}/dashboard`, pageViews: 595, ticketsSold: 64, orderConversion: 0.087, checkedIn: 45 },
      }),
  },
  "o6-b1-after-meeting": {
    figma: { desktop: "526:16429", mobile: "526:16502" },
    email: () => buildOrganiserMeetingEmail({ to: "sam@example.com", firstName: "[First name]", eventName: "[Event]", teamMemberName: "[Your name]", siteUrl }),
  },
  // --- Ticket emails (769:12465) ---
  "t1-ticket": {
    figma: { desktop: "769:12104", mobile: "769:12139" },
    email: () => buildTicketEmail(order(["BPT7-7P6W"], 2300, 294), hereAndNow, siteUrl, NOW, FIGMA_TICKET.wallet, { buyerName: "Alex Chen" }),
  },
  "t2-two-tickets": {
    figma: { desktop: "769:12173", mobile: "769:12216" },
    email: () => buildTicketEmail(order(["BPT7-7P6W", "K3QD-9XLM"], 2300, 294), hereAndNow, siteUrl, NOW, FIGMA_TICKET.wallet, { buyerName: "Alex Chen" }),
  },
  "t3-free-ticket": {
    figma: { desktop: "769:12258", mobile: "769:12291" },
    email: () =>
      buildTicketEmail(order(["BPT7-7P6W"], 0, 0, "Free entry", "ord_b21877k2c3d4f6e9a182d4c6b8e0f13"), hereAndNow, siteUrl, NOW, FIGMA_TICKET.wallet, {
        buyerName: "Alex Chen",
      }),
  },
  "t4-ticket-received": {
    figma: { desktop: "769:12323", mobile: "769:12351" },
    email: () =>
      buildTransferOfferEmail({
        to: "sam@email.com",
        siteUrl,
        token: "preview-token-preview-token-preview-token-x",
        senderName: "Alex Chen",
        recipientName: "Sam Lee",
        event: hereAndNow,
        ticket: { typeName: "Second release" },
      }),
  },
  "t5-friend-ticket": {
    figma: { desktop: "769:12378", mobile: "769:12407" },
    email: () =>
      buildTransferTicketEmail({
        to: "sam@email.com",
        siteUrl,
        transferId: "3f2b9c4e-8a1d-4f6b-9e0c-7a5d2b8e1f43",
        senderName: "Alex Chen",
        holderName: "Sam Lee",
        code: "BPT7-7P6W",
        event: hereAndNow,
        ticket: { typeName: "Second release" },
      }),
  },
  "t6-transfer-expired": {
    figma: { desktop: "769:12435", mobile: "769:12450" },
    email: () =>
      buildTransferBackEmail("transfer_expired", {
        to: "alex@email.com",
        siteUrl,
        orderId: ORDER_ID,
        senderKind: "buyer",
        recipientName: "Sam Lee",
        ticketNumber: 1,
        ticketCount: 1,
        // The offer lasts TICKET_TRANSFER_RULES.pendingFor (72 hours), not the frame's 48.
        offerHours: 72,
        event: hereAndNow,
        closed: false,
      }),
  },
  "t7-transfer-accepted": {
    figma: {},
    email: () =>
      buildTransferAcceptedEmail({
        to: "alex@example.com",
        siteUrl,
        orderId: ORDER_ID,
        senderKind: "buyer",
        holderName: "Sam Lee",
        recipientEmail: "sam@example.com",
        acceptedEmail: "sam@example.com",
        maskedAcceptedEmail: "s••@example.com",
        ticketNumber: 2,
        ticketCount: 2,
        event: hereAndNow,
      }),
  },
  "t8-reminder": {
    figma: {},
    email: () => buildEventReminderEmail({ to: "alex@example.com", orderId: ORDER_ID, event: hereAndNow, siteUrl, now: NOW }),
  },
  // Supabase Auth's templates, with a sample code and address in its placeholders.
  ...Object.fromEntries(
    buildAuthEmailTemplates(siteUrl).map((t, i) => [
      `s${i + 1}-${t.file.replace(/\.html$/, "")}`,
      {
        figma: {},
        email: () => {
          const fill = (text: string) => text.replaceAll(AUTH_TOKEN, "48213907").replaceAll(AUTH_EMAIL, "alex@example.com");
          return { to: "alex@example.com", subject: fill(t.subject), text: "", html: fill(t.html) };
        },
      },
    ]),
  ),
};

const dataUri = (file: string, type: string) => `data:${type};base64,${readFileSync(file).toString("base64")}`;
const typeOf = (file: string) =>
  file.endsWith(".woff2") ? "font/woff2" : file.endsWith(".jpg") || file.endsWith(".jpeg") ? "image/jpeg" : file.endsWith(".svg") ? "image/svg+xml" : "image/png";

/** The email's HTML with every image and font from a local file. */
function selfContained(email: EmailMessage): string {
  let html = email.html;
  for (const img of email.inlineImages ?? []) {
    html = html.replaceAll(`cid:${img.cid}`, `data:${img.contentType};base64,${img.content.toString("base64")}`);
  }
  for (const [imagePath, file] of Object.entries(PHOTOS)) {
    html = html.replaceAll(new URL(imagePath, siteUrl).href.replaceAll("&", "&#38;"), dataUri(path.resolve(file), "image/jpeg"));
  }
  return html.replace(/https:\/\/sheltuh\.com\.au(\/(?:email|fonts|brand)\/[^'")\s]+)/g, (whole, file: string) => {
    const local = path.join(process.cwd(), "public", file);
    return existsSync(local) ? dataUri(local, typeOf(file)) : whole;
  });
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(existsSync(PINNED_CHROMIUM) ? { executablePath: PINNED_CHROMIUM } : {});
  const manifest: Record<string, Preview["figma"]> = {};
  const overflows: string[] = [];
  try {
    for (const [name, preview] of Object.entries(previews)) {
      if (only && !only.includes(name)) continue;
      const email = preview.email();
      const file = path.join(outDir, `${name}.html`);
      writeFileSync(file, selfContained(email));
      writeFileSync(path.join(outDir, `${name}.txt`), `Subject: ${email.subject}\n${Object.entries(email.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${email.text}`);
      for (const width of [648, 375]) {
        const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
        await page.goto(`file://${file}`);
        await page.evaluate(() => document.fonts.ready);
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        if (scrollWidth > width) overflows.push(`${name} at ${width}px: ${scrollWidth}px`);
        await page.screenshot({ path: path.join(outDir, `${name}-${width}.png`), fullPage: true });
        await page.close();
      }
      manifest[name] = preview.figma;
    }
  } finally {
    await browser.close();
  }
  writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(overflows.length ? `Horizontal overflow:\n  ${overflows.join("\n  ")}` : "No horizontal overflow.");
  console.log(`Wrote ${Object.keys(manifest).length} emails to ${outDir}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

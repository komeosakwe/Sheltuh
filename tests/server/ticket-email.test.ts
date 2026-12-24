import { readFileSync } from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { googleCalendarUrl, outlookCalendarUrl } from "@/lib/calendar";
import { REFUND_ACL_STATEMENT } from "@/lib/refund-policy";
import { SUPPORT_REFUND_NOTE } from "@/lib/support";
import { mailOptions } from "@/lib/server/email";
import { KIT_ARROW_PATH } from "@/lib/server/email-kit";
import { TICKET_EMAIL_ASSETS, TICKET_EMAIL_COLOURS, TICKET_EMAIL_FONTS, TICKET_EMAIL_WALLET_BADGES } from "@/lib/server/email-ticket-layout";
import { EMAIL_WORDMARK_BLACK_PNG_BASE64 } from "@/lib/server/email-display";
import { TICKET_EMAIL_WORDMARK } from "@/lib/server/email-ticket-wordmark";
import { POSTER_QR_MARGIN, POSTER_QR_PX_PER_MODULE, POSTER_QR_SCALE, ticketPosterQrPng } from "@/lib/server/qr-image";
import { ticketQrMatrix } from "@/lib/ticket-qr";
import {
  buildTicketEmail,
  eventImageEmailUrl,
  EVENT_UNLISTED_TEXT,
  formatInfoTime,
  formatStubTime,
  formatTicketDate,
  formatTicketTime,
  orderReference,
  otherTicketsNote,
  SCREENSHOT_NOTE,
  ticketAddressLine,
  ticketCalendarLinks,
  ticketDirectionsLink,
  TICKET_EMAIL_HTML_BUDGET,
  TICKET_EMAIL_MAX_FULL_TICKETS,
  ticketEmailLineItems,
  ticketEmailRefundPolicy,
  TICKET_EMAIL_ACL_STATEMENT,
  ticketPageLink,
  ticketQrAlt,
  ticketSendingOpen,
  ticketTitleSizes,
  ticketWalletLinks,
  ticketWhen,
  walletCaption,
  walletPassLink,
} from "@/lib/server/ticket-email";
import { buildTransferTicketEmail } from "@/lib/server/ticket-transfer-email";
import type { EventRecord, OrderRecord } from "@/lib/server/types";

/*
 * The ticket email (docs/design/ticket-email.md): the owner's Dec 2026 design, one ticket card per issued code,
 * and nothing in the HTML that the design doesn't draw; the plain text has the rest. Structure, copy, links,
 * group orders, the size budget and the plain-text part; the QR's decoding is
 * tests/ticket-qr-decode.test.tsx.
 */

const SITE = "https://sheltuh.com.au";

const event = {
  eventId: "00000000-0000-4000-8000-0000000000e1",
  slug: "paint-and-sip",
  title: "Paint & <Sip>",
  description: "Paint, sip and talk. Bring a friend.",
  venueName: "Studio 5",
  venueAddress: "5 Smith St, Fitzroy",
  suburb: "Fitzroy",
  state: "VIC",
  startsAt: "2027-03-06T09:00:00.000Z", // 8:00 pm AEDT
  endsAt: "2027-03-06T11:00:00.000Z", // 10:00 pm AEDT
  status: "published",
} as EventRecord;

const order = {
  orderId: "ord_abc",
  buyerEmail: "fan@example.com",
  status: "paid",
  totalCents: 6400,
  tickets: [
    { ticketCode: "ABCD-EFGH", ticketTypeId: "ga", ticketTypeName: "GA" },
    { ticketCode: "JKLM-NPQR", ticketTypeId: "ga", ticketTypeName: "GA" },
  ],
} as OrderRecord;

/** The design's fixture (Latte's 1120 ticket email): HERE & NOW, one "Second release" ticket, A$23.00 + A$2.94 booking fee = A$25.94, #A90133C9. */
const mockEvent = {
  ...event,
  slug: "here-and-now",
  title: "HERE & NOW",
  venueName: "Interconnect Studio",
  venueAddress: "16 Catherine St",
  suburb: "Coburg North",
  state: "VIC",
  startsAt: "2026-11-14T06:00:00.000Z", // Sat 14 Nov 2026, 5:00 pm AEDT
  endsAt: "2026-11-14T10:00:00.000Z", // 9:00 pm AEDT
  organiserId: "org_herenow",
  organiserName: "Here & Now Collective",
} as EventRecord;
const mockOrder = {
  orderId: "ord_a90133c95b3d4f6e9a182d4c6b8e0f13",
  buyerEmail: "fan@example.com",
  status: "paid",
  totalCents: 2594,
  subtotalCents: 2300,
  buyerFeeCents: 294,
  createdAt: "2026-11-12T10:41:00.000Z", // 9:41 pm AEDT
  lineItems: [{ ticketTypeId: "t2", ticketTypeName: "Second release", unitPriceCents: 2300, feePolicy: "buyer-pays", quantity: 1 }],
  tickets: [{ ticketCode: "BPT7-7P6W", ticketTypeId: "t2", ticketTypeName: "Second release" }],
} as OrderRecord;
const BUILT = new Date("2026-11-01T00:00:00.000Z");
const BOTH = { google: true, apple: true };

// Tests that stub NEXT_PUBLIC_TICKET_TRANSFERS (sending on) put it back.
afterEach(() => {
  vi.unstubAllEnvs();
});
const NO_WALLETS = { google: false, apple: false };

const IMAGE_PATH = "/api/events/00000000-0000-4000-8000-000000000001/image?v=1730000000";
const withImage = { ...event, imageUrl: IMAGE_PATH } as EventRecord;
const WORDMARK_CID = "sheltuh-wordmark@sheltuh.com.au";
/** Each ticket stub's opening (its white card), so tickets can be counted and split. */
const CARD = 'bgcolor="#ffffff" class="ticket"';
/** Each ticket's markup: up to its own closing tag (its rows end in "</tr>", then a line of its own). */
const cardsOf = (html: string) => html.split(CARD).slice(1).map((rest) => rest.slice(0, rest.indexOf("\n</table>")));
/** An event's details as a received ticket draws them (kitDetails): the tickets email has them in its plain text. */
const detailsHtml = (e: EventRecord) =>
  buildTransferTicketEmail({ to: "sam@example.com", siteUrl: SITE, transferId: "3f2b9c4e-8a1d-4f6b-9e0c-7a5d2b8e1f43", senderName: "Alex Chen", code: "BPT7-7P6W", event: e, ticket: { typeName: "GA" } }).html;
const qrImages = (email: ReturnType<typeof buildTicketEmail>) => (email.inlineImages ?? []).filter((image) => image.cid.startsWith("ticket-qr-"));
const visibleText = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#38;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&middot;/g, "·")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "’")
    .replace(/&Uuml;/g, "Ü")
    .replace(/&uuml;/g, "ü")
    .replace(/&#8599;/g, "↗")
    .replace(/&#8594;/g, "→")
    .replace(/\s+/g, " ");
const esc = (s: string) => s.replaceAll("&", "&#38;");

/** Figma "Ticket email v3"'s extras on the design's fixture: last entry, the line on the ticket, Before you go. */
const figmaEvent = {
  ...mockEvent,
  imageUrl: IMAGE_PATH,
  lastEntryAt: "2026-11-14T09:00:00.000Z", // 8:00 pm AEDT
  ticketNote: "Be here. Be now. Phones stay in the pouch.",
  beforeYouGo: [
    { label: "Entry", value: "Doors open 5:00 pm · last entry 8:00 pm" },
    { label: "Age", value: "18+ event, bring photo ID" },
  ],
} as EventRecord;

describe("buildTicketEmail: the design's fixture, top to bottom", () => {
  const email = buildTicketEmail(mockOrder, figmaEvent, SITE, BUILT, BOTH, { buyerName: "Alex Chen" });
  const text = visibleText(email.html);

  it("reads in the design's order, word for word", () => {
    const sequence = [
      "Order #A90133C9 · Confirmed",
      // The Bootzy "SEE Ü THERE." is an image (its alt text in the h1 test below); the line under it is text.
      "Your tickets are confirmed.",
      "Admit one · Sheltüh",
      "HERE & NOW",
      "Interconnect Studio · Coburg North",
      "Date",
      "Sat 14 Nov",
      "Time",
      "5–9 pm",
      "Ticket",
      "Second release",
      "BPT7-7P6W",
      "Show this at the door · ticket 1 of 1",
      // The wallet badges are images, their words the alt text.
      "To add your ticket to Apple Wallet, open this email on your iPhone or Mac.",
      "tell a friend to tell a friend.",
      "Need help? support@sheltuh.com.au",
      "Sheltüh · Melbourne · Privacy policy · Terms · Help centre",
    ];
    let at = -1;
    for (const piece of sequence) {
      const next = text.indexOf(piece, at + 1);
      expect(next, piece).toBeGreaterThan(at);
      at = next;
    }
    // And nothing else: the words of the whole email, in full.
    expect(text.slice(text.indexOf("Order #")).trim()).toBe(sequence.join(" "));
  });

  it("what the design leaves out isn't lost: the order line opens the order's page, the photo and the title the ticket page; the plain text has every detail", () => {
    const page = ticketPageLink(SITE, mockOrder.orderId);
    const bare = 'style="color:#000000;text-decoration:none';
    // Nothing drawn for them: no underline, the same black.
    expect(email.html).toContain(`<a href="${page}" ${bare}">Order #A90133C9 · Confirmed</a>`);
    expect(email.html).toMatch(new RegExp(`<a href="${page.replace(/[.?]/g, "\\$&")}" ${bare};display:block"><img class="kpo" `));
    expect(email.html).toContain(`<a href="${page}" ${bare}">HERE &#38; NOW</a></h2>`);
    for (const gone of ["View your ticket", "Manage order", "Get directions", "Add to calendar", "Order summary", "A$", "Refund", "refund", "WhatsApp", "Before you go", "Contact host", "16 Catherine St", "last entry", "Phones stay in the pouch", "Alex Chen", "You’re getting this email because"]) {
      expect(email.html, gone).not.toContain(gone);
    }
    for (const kept of ["View your ticket: ", "Manage order: ", "Get directions: ", "Add to calendar", "ORDER SUMMARY", "Total paid: A$25.94", "No refunds for change of mind.", "WhatsApp: ", "BEFORE YOU GO", "Ask the host: ", "16 Catherine St, Coburg North VIC", "Last entry 8 pm", "Be here. Be now. Phones stay in the pouch."]) {
      expect(email.text, kept).toContain(kept);
    }
  });

  it("has no Copy link, and nothing from the mock that isn't real (no card, GST or ABN data exists)", () => {
    for (const gone of ["Pty Ltd", "ABN", "Copy link", "XX XXX", "2nd release", "lorem", "Visa", "GST", "tax invoice", "Release your ticket"]) {
      expect(email.html).not.toContain(gone);
      expect(email.text).not.toContain(gone);
    }
  });

  it("is light only, at most 600px wide, with the self-hosted Instrument Sans and IBM Plex Mono and their fallbacks", () => {
    const { html } = email;
    expect(html).toContain('<html lang="en-AU"');
    expect(html).toContain('<meta name="color-scheme" content="light only">');
    expect(html).toContain('<meta name="supported-color-schemes" content="light">');
    expect(html).toContain(":root{color-scheme:light only;supported-color-schemes:light}");
    // The Front page: a white 600px column on a white page.
    expect(html).toContain('bgcolor="#ffffff" style="width:100%;max-width:600px;background-color:#ffffff"');
    expect(html).toContain('<body bgcolor="#ffffff"');
    expect(html).toContain("font-family:'Instrument Sans',Helvetica,Arial,sans-serif");
    expect(html).toContain("font-family:'IBM Plex Mono',Menlo,Consolas,'Courier New',monospace");
    for (const file of Object.values(TICKET_EMAIL_FONTS)) {
      expect(html).toContain(`src:url('https://sheltuh.com.au${file}') format('woff2')`);
      expect(readFileSync(path.join(process.cwd(), "public", file)).subarray(0, 4).toString("ascii")).toBe("wOF2");
    }
    for (const licence of ["public/fonts/instrument-sans/OFL.txt", "public/fonts/ibm-plex-mono/OFL.txt"]) {
      expect(readFileSync(path.join(process.cwd(), licence), "utf8")).toContain("SIL Open Font License");
    }
    // Never a third-party font host, and never the site's licensed display face (Bootzy is only ever a pre-rendered image).
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|@import|Bootzy-Regular|\.otf/);
    expect(html).not.toMatch(/@font-face\{font-family:'?Bootzy/);
    expect(html).toContain("<!--[if mso]><style>body,table,td,p,a,h1,h2,span{font-family:Arial,sans-serif!important}</style><![endif]-->");
    // No layout email clients drop.
    expect(html).not.toMatch(/display:\s*(flex|grid)|<script|background-image|<svg/i);
    // A local http site gets no web fonts (the fallbacks alone).
    expect(buildTicketEmail(order, event, "http://127.0.0.1:3000").html).not.toContain("@font-face");
  });

  it("has the phone values in one @media (max-width:620px) block, the title's sized to fit", () => {
    const media = email.html.match(/@media only screen and \(max-width:620px\)\{([\s\S]*?)\n\}/)?.[1] ?? "";
    const { desktop, phone } = ticketTitleSizes("HERE & NOW");
    expect([desktop, phone]).toEqual([28, 28]);
    for (const rule of [".kx{padding-left:24px!important;padding-right:24px!important}", ".tt{font-size:28px!important}"]) expect(media).toContain(rule);
    // The photo's crop is in a style block of its own, last: a client that drops it for the rule it doesn't know keeps the rest.
    expect(email.html).toMatch(/<style>@supports \(object-fit:cover\)\{[^<]*\.kpo\{height:232px!important;object-fit:cover!important\}[^<]*<\/style>\n<\/head>/);
    expect(email.html.replace(/<style>@supports[^<]*<\/style>/, "")).not.toMatch(/object-fit|calc\(/);
    expect(email.html.match(/@media only screen and \(max-width:620px\)/g)).toHaveLength(1);
    // A long word steps the title down so it fits the ticket's content (477px, and 229px on a 320px phone), to 14px at the least.
    const long = ticketTitleSizes("Supercalifragilistic");
    expect(long.desktop * 20 * 0.7).toBeLessThanOrEqual(477);
    expect(long.phone * 20 * 0.7).toBeLessThanOrEqual(229);
    const longer = ticketTitleSizes("Pneumonoultramicroscopicsilicovolcano");
    expect(longer.desktop * 37 * 0.7).toBeLessThanOrEqual(477);
    expect([longer.desktop < 28, longer.phone]).toEqual([true, 14]);
  });

  it("uses only the design's colours, and no orange: the ticket email has no orange button", () => {
    const colours = new Set(email.html.match(/#[0-9a-fA-F]{6}\b/g)?.map((c) => c.toLowerCase()));
    for (const colour of colours) expect(Object.values<string>(TICKET_EMAIL_COLOURS)).toContain(colour);
    expect(email.html).not.toContain("#ff4800");
    // The label over the headline: IBM Plex Mono 12, uppercase, black.
    expect(email.html).toMatch(/font-size:12px;line-height:1\.55;font-weight:400;color:#000000;letter-spacing:\.14em;text-transform:uppercase;[^"]*"><a [^>]*>Order #A90133C9 · Confirmed<\/a><\/td>/);
    expect(TICKET_EMAIL_COLOURS.muted).toBe("#55524a");
    expect(email.html).toContain("color:#55524a");
  });

  it("weights: headings, the event's name, the ticket's values and the buttons Bold; every line of body text Regular", () => {
    const weightOf = (words: string) => {
      const at = email.html.indexOf(`>${words}`);
      expect(at, words).toBeGreaterThan(0);
      return [...email.html.slice(0, at).matchAll(/font-weight:(\d+)/g)].at(-1)![1];
    };
    for (const bold of ["HERE &#38; NOW<", "Sat 14 Nov<", "5–9 pm<", "Second release<", "tell a friend to tell a friend."]) expect(weightOf(bold), bold).toBe("700");
    for (const regular of ["Your tickets are confirmed.</p>", "Show this at the door", "To add your ticket to Apple Wallet", "Need help?", "support@sheltuh.com.au<", "Order #A90133C9", "Interconnect Studio · Coburg North", "BPT7-7P6W"]) {
      expect(weightOf(regular), regular).toBe("400");
    }
  });

  it("one h1 (the Bootzy headline image, its alt text in plain words), and an h2 for the ticket", () => {
    expect(email.html.match(/<h1/g)).toHaveLength(1);
    expect(email.html).toMatch(/<h1 style="margin:0"><img class="kdi" src="https:\/\/sheltuh\.com\.au\/email\/headline\/see-u-there\.png" width="\d+" height="\d+" alt="See you there\."[^>]*><\/h1>/);
    expect([...email.html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""))).toEqual(["HERE &#38; NOW"]);
  });

  it("every layout table is presentational, and every image has its size and alt text", () => {
    for (const table of email.html.match(/<table[^>]*>/g) ?? []) expect(table).toContain('role="presentation"');
    for (const tag of email.html.match(/<img [^>]*>/g) ?? []) {
      expect(tag).toMatch(/ width="\d+"/);
      expect(tag).toMatch(/ alt="[^"]*"/);
      // Only the event's photo has no height (its proportions aren't stored).
      if (!tag.includes("/api/events/")) expect(tag).toMatch(/ height="\d+"/);
    }
  });
});

describe("the ticket", () => {
  it("white with a 1.5px black edge and radius 28 (bgcolor, so Outlook draws it), 520 wide: Admit one, photo, title, venue, the dashed line, the fields, the QR, its code, Show this at the door", () => {
    const { html } = buildTicketEmail(mockOrder, figmaEvent, SITE, BUILT, NO_WALLETS, { buyerName: "Alex Chen" });
    const cards = cardsOf(html);
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(html).toContain(
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" ${CARD} style="width:100%;max-width:520px;background-color:#ffffff;border:1.5px solid #000000;border-radius:28px;border-collapse:separate">`,
    );
    const field = (label: string) => `text-transform:uppercase;word-wrap:break-word;word-break:break-word;padding-bottom:4px">${label}</div>`;
    const sequence = [
      `src="${SITE}/email/headline/dots.png" width="26"`,
      ">Admit one &middot; Sheltüh</td>",
      `src="${SITE}${IMAGE_PATH}"`,
      '<h2 class="tt" style="margin:0;font-family:\'Instrument Sans\',Helvetica,Arial,sans-serif;font-size:28px;line-height:1.06;font-weight:700;',
      ">HERE &#38; NOW</a></h2>",
      ">Interconnect Studio · Coburg North</p>",
      "border-top:1.5px dashed #000000",
      field("Date"),
      ">Sat 14 Nov</div>",
      field("Time"),
      ">5–9 pm</div>",
      field("Ticket"),
      ">Second release</div>",
      'src="cid:ticket-qr-1@sheltuh.com.au"',
      ">BPT7-7P6W</p>",
      ">Show this at the door &middot; ticket 1 of 1</p>",
    ];
    let at = -1;
    for (const piece of sequence) {
      const next = card.indexOf(piece, at + 1);
      expect(next, piece).toBeGreaterThan(at);
      at = next;
    }
    // Three fields in one row of three columns.
    expect(card.match(/<div style="[^"]*font-size:17px;[^"]*font-weight:700/g)).toHaveLength(3);
    // Nothing of the older tickets.
    for (const old of ["admit-one.png", "stripes-", "notch-left.png", "Backup code", "Ticket holder"]) expect(html).not.toContain(old);
    // The title is the ticket's only heading.
    expect(card.match(/<h[1-6]/g)).toHaveLength(1);
  });

  it("the event image: the site's own https URL, 478 wide (the ticket's content), cropped to 232 high where the client can, with alt text", () => {
    const { html } = buildTicketEmail(order, withImage, SITE);
    const tag = html.match(/<img class="kpo" src="https:\/\/sheltuh\.com\.au\/api\/events\/[^"]+"[^>]*>/)?.[0] ?? "";
    expect(tag).toContain('width="478"');
    expect(tag).not.toContain("height=");
    expect(tag).toContain('alt="Event image for Paint &#38; &#60;Sip&#62;"');
    expect(tag).toContain("width:100%;max-width:478px;height:auto;border-radius:18px;");
    expect(html).toContain('<div style="max-height:232px;overflow:hidden;border-radius:18px">');
    // Its subject stays in frame where it's cropped.
    const focused = buildTicketEmail(order, { ...withImage, imageFocus: { x: 30, y: 70 } } as EventRecord, SITE).html;
    expect(focused).toMatch(/<img class="kpo" [^>]*object-position:30% 70%;/);
    // Remote images are only on our own origin, and none carries anything about the order or buyer.
    const remote = [...html.matchAll(/src="(https?:[^"]+)"/g)].map((m) => m[1]);
    expect(remote.length).toBeGreaterThan(0);
    for (const url of remote) {
      expect(url.startsWith(`${SITE}/`)).toBe(true);
      expect(url).not.toMatch(/ord_|fan@|ABCD|JKLM/);
    }
  });

  it("leaves the image row out when there's none, the site isn't https, or the event isn't listed", () => {
    for (const [e, site] of [
      [event, SITE],
      [withImage, "http://127.0.0.1:3000"],
      [{ ...withImage, status: "draft" }, SITE],
    ] as const) {
      const { html } = buildTicketEmail(order, e as EventRecord, site);
      expect(html).not.toContain("/api/events/");
      expect(html).not.toContain("Event image");
      expect(html).not.toContain('class="kpo"');
    }
  });

  it("leaves Last entry and the line on the ticket out of the text when the event has neither", () => {
    const { html, text } = buildTicketEmail(mockOrder, mockEvent, SITE);
    const [card] = cardsOf(html);
    expect(card).toContain(">5–9 pm</div>");
    expect(`${html}${text}`).not.toMatch(/last entry/i);
    expect(`${html}${text}`).not.toContain("Before you go");
    expect(card).not.toContain("Phones stay in the pouch");
    expect(text).toContain("HERE & NOW\nSat 14 Nov · 5–9 pm\nInterconnect Studio, 16 Catherine St, Coburg North\n");
  });

  it("every ticket in full with its own QR and code: the design's card repeated, each saying which it is; the send link and the note in the plain text", () => {
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    const codes = ["K7QM-2XPD", "R4TN-9WJC", "B8VF-3HLZ", "M2GD-6SYA"];
    const four = { ...order, tickets: codes.map((code, i) => ({ ticketCode: code, ticketTypeId: "t", ticketTypeName: i === 3 ? "VIP" : "GA" })) } as OrderRecord;
    const email = buildTicketEmail(four, event, SITE, BUILT, NO_WALLETS, { buyerName: "Alex <Chen>" });
    const cards = cardsOf(email.html);
    expect(cards).toHaveLength(4);
    const page = ticketPageLink(SITE, four.orderId);
    let at = -1;
    for (const [i, card] of cards.entries()) {
      const n = i + 1;
      const label = email.html.indexOf(`>Show this at the door &middot; ticket ${n} of 4</p>`, at + 1);
      expect(label, `label ${n}`).toBeGreaterThan(at);
      expect(card).toContain(`ticket ${n} of 4</p>`);
      at = label;
      expect(card.match(/<img src="cid:ticket-qr-/g)).toHaveLength(1);
      expect(card).toContain(`cid:ticket-qr-${n}@sheltuh.com.au`);
      expect(card).toContain(`>${codes[i]}</p>`);
      for (const piece of [">Paint &#38; &#60;Sip&#62;</a></h2>", ">Sat 6 Mar</div>", ">8–10 pm</div>", ">Studio 5 · Fitzroy</p>", `>${n === 4 ? "VIP" : "GA"}</div>`]) expect(card).toContain(piece);
    }
    expect(qrImages(email).map((q) => q.cid)).toEqual(codes.map((_, i) => `ticket-qr-${i + 1}@sheltuh.com.au`));
    // No rows: every ticket fits in full.
    expect(email.html).not.toContain(">Ticket 1 of 4</td>");
    const send = `${page}&send=2`;
    for (const gone of ["Not arriving together?", "Each ticket has its own QR code", esc(SCREENSHOT_NOTE), "&#38;send="]) expect(email.html).not.toContain(gone);
    // The plain text: each ticket's code, then the send link and the note.
    expect(email.text).toContain(
      [
        "Ticket 1 of 4 · Alex <Chen> · GA — Entry code: K7QM-2XPD (show this at the door; the QR code is in the full email)",
        "",
        "Ticket 2 of 4 · Alex <Chen> · GA — Entry code: R4TN-9WJC (show this at the door; the QR code is in the full email)",
        "",
        "Ticket 3 of 4 · Alex <Chen> · GA — Entry code: B8VF-3HLZ (show this at the door; the QR code is in the full email)",
        "",
        "Ticket 4 of 4 · Alex <Chen> · VIP — Entry code: M2GD-6SYA (show this at the door; the QR code is in the full email)",
        "",
        `Not arriving together? Send a friend their ticket: ${send}`,
        otherTicketsNote(4, true),
        SCREENSHOT_NOTE,
      ].join("\n"),
    );
    // Two tickets: "both", "your friend"; one live ticket (or none): no note.
    expect(otherTicketsNote(2, true)).toBe("Each ticket has its own QR code, one scan per person. Show both at the door, or send your friend theirs so you can arrive separately.");
    expect(otherTicketsNote(2, false)).toBe("Each ticket has its own QR code, one scan per person. Show both at the door.");
    expect([otherTicketsNote(1, true), otherTicketsNote(0, false)]).toEqual(["", ""]);
    // No name given (or cleared by support): the labels alone, the who lines the type alone.
    const unnamed = buildTicketEmail(four, event, SITE);
    expect(unnamed.text).toContain("Ticket 2 of 4 · GA — Entry code: R4TN-9WJC");
  });

  it("past TICKET_EMAIL_MAX_FULL_TICKETS, the rest a ruled row each: Ticket n of N, the buyer's name and type, View; no code, no QR", () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const codes = Array.from({ length: TICKET_EMAIL_MAX_FULL_TICKETS + 2 }, (_, n) => `${alphabet[n]}${alphabet[n + 1]}QM-2XP${alphabet[n + 2]}`);
    const many = { ...order, tickets: codes.map((code) => ({ ticketCode: code, ticketTypeId: "t", ticketTypeName: "GA" })) } as OrderRecord;
    const email = buildTicketEmail(many, event, SITE, BUILT, NO_WALLETS, { buyerName: "Alex Chen" });
    const total = codes.length;
    expect(cardsOf(email.html)).toHaveLength(TICKET_EMAIL_MAX_FULL_TICKETS);
    expect(qrImages(email)).toHaveLength(TICKET_EMAIL_MAX_FULL_TICKETS);
    const page = ticketPageLink(SITE, many.orderId);
    for (const n of [total - 1, total]) {
      expect(email.html).toContain(`>Ticket ${n} of ${total}</td>`);
      expect(email.html).toContain(`<a href="${page}" aria-label="View ticket ${n} of ${total}"`);
      expect(email.text).toContain(`Ticket ${n} of ${total} · Alex Chen · GA — View: ${page}`);
    }
    expect(email.html.match(/>Alex Chen · GA<div /g)).toHaveLength(2);
    for (const code of codes.slice(TICKET_EMAIL_MAX_FULL_TICKETS)) {
      expect(email.html).not.toContain(code);
      expect(email.text).not.toContain(code);
    }
  });

  it("past the cap, live tickets take the full places before sent ones: a resend whose first tickets were all sent still shows the working QR", () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const codes = Array.from({ length: TICKET_EMAIL_MAX_FULL_TICKETS + 1 }, (_, n) => `${alphabet[n]}${alphabet[n + 1]}QM-2XP${alphabet[n + 2]}`);
    const sent = { holderName: "Sam Lee", acceptedAt: "2027-03-01T00:00:00.000Z" };
    const many = {
      ...order,
      tickets: codes.map((code, n) => ({ ticketCode: code, ticketTypeId: "t", ticketTypeName: "GA", ...(n < TICKET_EMAIL_MAX_FULL_TICKETS ? { sent } : {}) })),
    } as OrderRecord;
    const email = buildTicketEmail(many, event, SITE, BUILT, NO_WALLETS, { buyerName: "Alex Chen" });
    const total = codes.length;
    const live = codes[total - 1];
    const cards = cardsOf(email.html);
    expect(cards).toHaveLength(TICKET_EMAIL_MAX_FULL_TICKETS);
    // The live ticket is shown in full, in its own place (last), with its QR and its code in both parts.
    expect(cards[cards.length - 1]).toContain(live);
    expect(qrImages(email)).toHaveLength(1);
    expect(email.text).toContain(`Ticket ${total} of ${total} · Alex Chen · GA — Entry code: ${live}`);
    // The one sent ticket left over is a row; it isn't the run to the last ticket, so the line names no range.
    expect(email.html).toContain(`>Ticket ${TICKET_EMAIL_MAX_FULL_TICKETS} of ${total}</td>`);
    expect(email.html).not.toContain(`>Ticket ${total} of ${total}</td>`);
  });

  it("a single ticket has no label, rows, send link or line about the others", () => {
    const email = buildTicketEmail(mockOrder, mockEvent, SITE, BUILT, NO_WALLETS, { buyerName: "Alex Chen" });
    expect(email.html).not.toContain(">Ticket 1 of 1<");
    for (const body of [email.html, email.text]) {
      expect(body).not.toMatch(/ticket 2/i);
      expect(body).not.toContain("Each ticket has its own QR code");
      expect(body).not.toContain("Not arriving together");
      expect(body).not.toContain("&send=");
    }
    expect(email.text).toContain("Ticket 1 of 1 · Alex Chen · Second release — Entry code: BPT7-7P6W");
  });

  it("no send link, note or screenshot line when only one ticket is still the buyer's; no send link when the event isn't listed", () => {
    vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
    const sentOn = {
      ...order,
      tickets: [order.tickets[0], { ...order.tickets[1], sent: { holderName: "Sam Lee", acceptedAt: "2027-03-01T00:00:00.000Z" } }],
    } as OrderRecord;
    const email = buildTicketEmail(sentOn, event, SITE, BUILT);
    for (const body of [email.html, email.text]) {
      expect(body).not.toContain("Not arriving together");
      expect(body).not.toContain("Each ticket has its own QR code");
      expect(body).not.toContain("screenshots");
    }
    // The sent ticket's card names who has it; it shows no code and no QR, and doesn't say Admit one.
    const [, sent] = cardsOf(email.html);
    expect(sent).not.toContain("JKLM-NPQR");
    expect(sent).not.toContain("cid:ticket-qr");
    expect(sent).toMatch(/>Sent to Sam Lee · accepted Mon 1 Mar<\/p>/);
    expect(sent).toContain("This QR code no longer works");
    expect(sent).not.toMatch(/Admit one|Show this at the door/);
    expect(qrImages(email).map((q) => q.cid)).toEqual(["ticket-qr-1@sheltuh.com.au"]);
    expect(buildTicketEmail(order, { ...event, status: "draft" }, SITE, BUILT).text).not.toContain("Not arriving together");
    // The two live tickets of the same order do get the link (so the checks above aren't vacuous).
    expect(buildTicketEmail(order, event, SITE, BUILT).text).toContain("Not arriving together");
  });

  describe("the send link only while sending is open (ticketSendingOpen)", () => {
    const startsAt = Date.parse(event.startsAt);
    const noSending = (email: { html: string; text: string }) => {
      for (const body of [email.html, email.text]) {
        expect(body).not.toContain("Not arriving together");
        expect(body).not.toContain("&send=");
        expect(body).not.toContain("send your friend theirs");
      }
      // The note stays, without the sending half; two QRs, so the screenshot line too.
      expect(email.text).toContain(`Each ticket has its own QR code, one scan per person. Show both at the door.\n${SCREENSHOT_NOTE}`);
    };

    it("not with sending switched off (NEXT_PUBLIC_TICKET_TRANSFERS)", () => {
      vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "");
      noSending(buildTicketEmail(order, event, SITE, BUILT));
      vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "0");
      noSending(buildTicketEmail(order, event, SITE, BUILT));
    });

    it("not from the cut-off (TICKET_TRANSFER_RULES.cutoffBeforeStart before the start) on", () => {
      vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
      const cutoff = startsAt - 2 * 3600 * 1000;
      expect(ticketSendingOpen(order, order.tickets[1], event, new Date(cutoff - 1000))).toBe(true);
      expect(buildTicketEmail(order, event, SITE, new Date(cutoff - 1000)).text).toContain("Not arriving together");
      for (const at of [cutoff, cutoff + 60_000, startsAt + 3600 * 1000]) {
        expect(ticketSendingOpen(order, order.tickets[1], event, new Date(at))).toBe(false);
        noSending(buildTicketEmail(order, event, SITE, new Date(at)));
      }
    });
  });

  it("group tickets: a ticket per person, each with its group position in the Ticket field", () => {
    const group = {
      ...order,
      tickets: ["A2B3-C4D5", "E6F7-G8H9", "J2K3-L4M5"].map((code, i) => ({
        ticketCode: code,
        ticketTypeId: "g",
        ticketTypeName: "Group of 3",
        group: { number: 1, position: i + 1, size: 3 },
      })),
    } as unknown as OrderRecord;
    const { html, text } = buildTicketEmail(group, event, SITE);
    const cards = cardsOf(html);
    expect(cards).toHaveLength(3);
    for (const card of cards) expect(card).toMatch(/>Group of 3 \([^)]*\)<\/div>/);
    expect(text).toMatch(/Ticket 1 of 3 · Group of 3 \([^)]*\) — Entry code: A2B3-C4D5/);
    expect(text).toMatch(/Ticket 2 of 3 · Group of 3 \([^)]*\) — Entry code: E6F7-G8H9/);
  });

  it("a seated ticket's seat is a field under the others, before the code (HTML and plain text)", () => {
    const seated = { ...order, tickets: [{ ...order.tickets[0], seat: { section: "Stalls", row: "F", seat: "12", kind: "standard" } }] } as OrderRecord;
    const { html, text } = buildTicketEmail(seated, event, SITE);
    const [card] = cardsOf(html);
    const seatAt = card.indexOf(">Stalls · Row F · Seat 12</div>");
    expect(card).toMatch(/<td colspan="3" [^>]*><div [^>]*>Seat<\/div>/);
    expect(seatAt).toBeGreaterThan(card.indexOf(">GA</div>"));
    expect(card.indexOf(">Seat</div>")).toBeLessThan(seatAt);
    expect(card.indexOf("cid:ticket-qr-1@")).toBeGreaterThan(seatAt);
    expect(card.indexOf("ABCD-EFGH")).toBeGreaterThan(seatAt);
    expect(text).toContain("Ticket 1 of 1 · GA — Entry code: ABCD-EFGH (show this at the door; the QR code is in the full email)\nSeat: Stalls, Row F, Seat 12");
  });

  it("prints the ticket type as entered, never abbreviated, and leaves it out when there's none", () => {
    const long = { ...mockOrder, tickets: [{ ...mockOrder.tickets[0], ticketTypeName: "Second release (limited)" }] } as OrderRecord;
    expect(buildTicketEmail(long, mockEvent, SITE).html).toContain(">Second release (limited)</div>");
    const untyped = buildTicketEmail({ ...order, tickets: [{ ...order.tickets[0], ticketTypeName: "" }] }, event, SITE);
    const [card] = cardsOf(untyped.html);
    // No type: no empty Ticket field; the code still under the QR.
    expect(card).not.toContain(">Ticket</div>");
    expect(card).toContain(">ABCD-EFGH</p>");
    expect(untyped.text).toContain("Ticket 1 of 1 — Entry code: ABCD-EFGH");
  });

  it("a code that isn't a real one: no QR or attachment, the code alone", () => {
    const bad = { ...order, tickets: [{ ticketCode: "abcd-efgh", ticketTypeId: "t", ticketTypeName: "GA" }] } as OrderRecord;
    const email = buildTicketEmail(bad, event, SITE);
    expect(email.inlineImages?.map((i) => i.cid)).toEqual([WORDMARK_CID]);
    expect(email.html).not.toContain("cid:ticket-qr");
    expect(email.html).toContain(">abcd-efgh</p>");
    expect(email.text).toContain("Entry code: abcd-efgh (show this at the door)");
  });

  it("each real code gets its own QR, a code that isn't real none", () => {
    const mixed = {
      ...order,
      tickets: [
        { ticketCode: "AAAA-1111", ticketTypeId: "t", ticketTypeName: "GA" }, // 1 isn't in the alphabet
        { ticketCode: "BBBB-2222", ticketTypeId: "t", ticketTypeName: "GA" },
      ],
    } as OrderRecord;
    const email = buildTicketEmail(mixed, event, SITE);
    expect(qrImages(email).map((i) => i.cid)).toEqual(["ticket-qr-2@sheltuh.com.au"]);
    const [first, second] = cardsOf(email.html);
    expect(first).not.toContain("cid:ticket-qr");
    expect(first).toContain(">AAAA-1111</p>");
    expect(second).toContain('alt="QR code for ticket BBBB-2222. If it doesn&#39;t show, use the backup code below."');
  });
});

describe("QR codes", () => {
  it("each ticket's QR inline under a numbered cid: the plain symbol on its own white ground, 176px of code (232 x 217 with its margins), with alt text pointing at the code under it", () => {
    const email = buildTicketEmail(order, event, SITE);
    const images = qrImages(email);
    expect(images.map((i) => i.cid)).toEqual(["ticket-qr-1@sheltuh.com.au", "ticket-qr-2@sheltuh.com.au"]);
    for (const [i, code] of ["ABCD-EFGH", "JKLM-NPQR"].entries()) {
      const tag = email.html.match(new RegExp(`<img src="cid:ticket-qr-${i + 1}@sheltuh\\.com\\.au"[^>]*>`))?.[0] ?? "";
      expect(tag).toContain(`alt="QR code for ticket ${code}. If it doesn&#39;t show, use the backup code below."`);
      expect(ticketQrAlt(code)).toBe(`QR code for ticket ${code}. If it doesn't show, use the backup code below.`);
      expect(tag).toContain('width="232" height="217"');
      expect(tag).toContain("width:232px;max-width:100%;height:auto");
      expect(tag).toContain("background-color:#ffffff");
      // The backup code under it.
      const card = cardsOf(email.html)[i];
      expect(card.indexOf(`>${code}</p>`)).toBeGreaterThan(card.indexOf(tag));
      expect(images[i].contentType).toBe("image/png");
      expect(images[i].filename).toBe(`ticket-${i + 1}-qr.png`);
      expect(images[i].filename).not.toContain(code);
      expect(images[i].content.equals(ticketPosterQrPng(code)!.png)).toBe(true);
    }
  });

  it("the PNG: 693 x 648 (3x), pure black and white, the plain symbol (no centre mark) with at least 17px of white shown on every side", async () => {
    const code = "7KQM-2HXD";
    const image = ticketPosterQrPng(code)!;
    expect([image.width, image.height]).toEqual([693, 648]);
    expect(ticketPosterQrPng("abcd-efgh")).toBeNull();
    const png = image.png;
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([693, 648]);
    const { default: sharp } = await import("sharp");
    const { data } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
    const matrix = ticketQrMatrix(code)!;
    const cell = POSTER_QR_PX_PER_MODULE * POSTER_QR_SCALE;
    const [left, top] = [POSTER_QR_MARGIN.side * POSTER_QR_SCALE, POSTER_QR_MARGIN.top * POSTER_QR_SCALE];
    expect(Math.min(...Object.values(POSTER_QR_MARGIN))).toBe(17);
    for (let y = 0; y < 648; y++) {
      for (let x = 0; x < 693; x++) {
        const value = data[y * 693 + x];
        const [mx, my] = [Math.floor((x - left) / cell), Math.floor((y - top) / cell)];
        const dark = x >= left && y >= top && mx < 25 && my < 25 && matrix[my][mx];
        if ((value === 0) !== dark || (value !== 0 && value !== 255)) throw new Error(`pixel ${x},${y} isn't its module's`);
      }
    }
  });

  it("builds identical images and HTML every time, so an outbox retry sends the same email", () => {
    const first = buildTicketEmail(order, event, SITE, BUILT, BOTH);
    const second = buildTicketEmail(order, event, SITE, BUILT, BOTH);
    expect(second.html).toBe(first.html);
    expect(second.text).toBe(first.text);
    expect(second.inlineImages).toEqual(first.inlineImages);
  });

  it("sends the wordmark and the QR codes as inline parts of a multipart/related message", async () => {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "\n" });
    const email = buildTicketEmail(order, event, SITE);
    const info = await transport.sendMail(mailOptions("tickets@sheltuh.com.au", email));
    const raw = (info.message as Buffer).toString("utf8");
    expect(raw).toMatch(/Content-Type: multipart\/related/);
    for (const image of email.inlineImages ?? []) {
      expect(raw).toContain(`Content-ID: <${image.cid}>`);
      expect(raw).toContain(image.content.toString("base64").slice(0, 60));
    }
    // The wordmark and each ticket's QR.
    expect(raw.match(/Content-Disposition: inline/g)?.length).toBe(3);
    expect(raw).not.toMatch(/Content-Disposition: attachment/);
  });
});

describe("the wordmark and the hosted images", () => {
  it("the wordmark: black on transparent, inline (cid), 152 x 34 at the top and 104 x 24 in the footer, alt Sheltüh", () => {
    const email = buildTicketEmail(order, event, SITE);
    const wordmark = email.inlineImages?.[0];
    expect(wordmark?.cid).toBe(WORDMARK_CID);
    expect(wordmark?.filename).toBe("sheltuh.png");
    expect(wordmark?.content.equals(Buffer.from(EMAIL_WORDMARK_BLACK_PNG_BASE64, "base64"))).toBe(true);
    // The same PNG the auth templates link to, at 2x.
    expect(wordmark?.content.equals(readFileSync(path.join(process.cwd(), "public/email/headline/wordmark.png")))).toBe(true);
    expect(wordmark?.content.readUInt32BE(16)).toBeGreaterThanOrEqual(152 * 2);
    const tags = email.html.match(new RegExp(`<img src="cid:${WORDMARK_CID}"[^>]*>`, "g")) ?? [];
    expect(tags).toHaveLength(2);
    const [header = "", footer = ""] = tags;
    expect(header).toContain('width="152" height="34" alt="Sheltüh"');
    expect(footer).toContain('width="104" height="24" alt="Sheltüh"');
    expect(email.html.indexOf(header)).toBeLessThan(email.html.indexOf("Order #ABC · Confirmed"));
  });

  it("the wordmark is the PNG shipped in public/email/ticket, at 2x", () => {
    const shipped = readFileSync(path.join(process.cwd(), "public/email/ticket/wordmark.png"));
    const png = Buffer.from(TICKET_EMAIL_WORDMARK.pngBase64, "base64");
    expect(png.equals(shipped)).toBe(true);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([212, 48]);
  });

  it("the hosted decorations exist in public/, at 2x their shown size", () => {
    const sizes: Record<string, [number, number]> = {
      stripesDesktop: [224, 28],
      stripesPhone: [144, 28],
      notchLeft: [24, 48],
      notchRight: [24, 48],
      calendar: [40, 40],
      pin: [40, 40],
      info: [40, 40],
      calendarTile: [80, 80],
      pinTile: [80, 80],
      infoTile: [80, 80],
      qrLocked: [400, 400],
      // The offer's faded QR with the lock tile (Figma 769:12323), shown at 160.
      qrLockedLock: [320, 320],
    };
    for (const [name, file] of Object.entries(TICKET_EMAIL_ASSETS)) {
      const png = readFileSync(path.join(process.cwd(), "public", file));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], name).toEqual(sizes[name]);
    }
  });
});

describe("the info rows' icon tiles (Figma's dark-mode rule 6)", () => {
  it("each tile is one small PNG: an opaque grey rounded square with the black icon on it, transparent only past the corners", async () => {
    const { default: sharp } = await import("sharp");
    for (const file of [TICKET_EMAIL_ASSETS.calendarTile, TICKET_EMAIL_ASSETS.pinTile, TICKET_EMAIL_ASSETS.infoTile]) {
      const bytes = readFileSync(path.join(process.cwd(), "public", file));
      expect(bytes.length, file).toBeLessThan(4096);
      const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      expect([info.width, info.height]).toEqual([80, 80]);
      const at = (x: number, y: number) => Array.from(data.subarray((y * 80 + x) * 4, (y * 80 + x) * 4 + 4));
      expect(at(0, 0)[3], `${file} corner`).toBe(0);
      expect(at(40, 2), `${file} edge`).toEqual([0xf2, 0xf1, 0xee, 255]);
      // Every pixel inside the tile is opaque, and the icon's strokes are dark: it reads on light and dark pages alike.
      let dark = 0;
      for (let y = 12; y < 68; y++) {
        for (let x = 12; x < 68; x++) {
          const [r, g, b, a] = at(x, y);
          expect(a).toBe(255);
          if (r + g + b < 150) dark++;
        }
      }
      expect(dark, file).toBeGreaterThan(100);
    }
  });
});

describe("wallet buttons (ticketWalletLinks; the outbox passes which wallets are on)", () => {
  const link = (provider: "apple" | "google", n: number) => `${SITE}/api/orders/by-session/ord_abc/wallet/${provider}?ticket=${n}`;
  const pattern = (s: string) => s.replace(/[.?]/g, "\\$&");

  it("none by default (no wallet on)", () => {
    const { html, text } = buildTicketEmail(order, event, SITE);
    for (const body of [html, text]) {
      expect(body).not.toContain("/wallet/");
      expect(body).not.toMatch(/Add to (Apple|Google) Wallet/);
    }
  });

  it("under the tickets, the first ticket's route (1-based), Apple's then Google's, in the vendors' wording", () => {
    const { html, text } = buildTicketEmail(order, event, SITE, BUILT, BOTH);
    const cards = cardsOf(html);
    const apple = html.indexOf(`href="${link("apple", 1)}"`);
    expect(apple).toBeGreaterThan(html.indexOf(cards[cards.length - 1]));
    expect(html.indexOf(`href="${link("google", 1)}"`)).toBeGreaterThan(apple);
    expect(html).toContain(`aria-label="Add to Apple Wallet: ticket 1 of 2"`);
    expect(html).toContain(`aria-label="Add to Google Wallet: ticket 1 of 2"`);
    // The other tickets' passes are on the ticket page.
    expect(html.match(/\/wallet\/(?:apple|google)\?ticket=(\d+)/g)).toEqual(["/wallet/apple?ticket=1", "/wallet/google?ticket=1"]);
    expect(text).toContain(
      [
        "Ticket 1 of 2 · GA — Entry code: ABCD-EFGH (show this at the door; the QR code is in the full email)",
        `Add to Apple Wallet: ${link("apple", 1)}`,
        `Add to Google Wallet: ${link("google", 1)}`,
      ].join("\n"),
    );
    expect(walletPassLink(SITE, "ord_abc", "google", 2)).toBe(link("google", 2));
  });

  it("with several tickets, a visible caption over the buttons says which ticket they add; none with one ticket", () => {
    const { html } = buildTicketEmail(order, event, SITE, BUILT, BOTH);
    expect(walletCaption(0, 2)).toBe("Adds ticket 1 of 2");
    const caption = html.indexOf(">Adds ticket 1 of 2</p>");
    expect(caption).toBeGreaterThan(html.indexOf("ticket 2 of 2</p>"));
    expect(html.indexOf(`href="${link("apple", 1)}"`)).toBeGreaterThan(caption);
    expect(visibleText(html)).toContain("Adds ticket 1 of 2");
    // The first live ticket's: with ticket 1 sent on, ticket 2's.
    const sentFirst = { ...order, tickets: [{ ...order.tickets[0], sent: { holderName: "Sam Lee", acceptedAt: "2027-03-01T00:00:00.000Z" } }, order.tickets[1]] } as OrderRecord;
    const second = buildTicketEmail(sentFirst, event, SITE, BUILT, BOTH).html;
    expect(second).toContain(">Adds ticket 2 of 2</p>");
    expect(second).toContain(`href="${link("apple", 2)}"`);
    const single = buildTicketEmail({ ...order, tickets: [order.tickets[0]] } as OrderRecord, event, SITE, BUILT, BOTH).html;
    expect(single).not.toContain("Adds ticket");
  });

  it("both are the vendors' official badges, unaltered (owner, 24 Dec 2026): hosted PNGs, drawn the same height (Apple's artwork has 3% empty at its right and bottom), Apple's first, 12px apart, their wording as alt text, the wallet's link round the whole badge", () => {
    for (const [o, label] of [
      [order, ": ticket 1 of 2"],
      [{ ...order, tickets: [order.tickets[0]] } as OrderRecord, ""],
    ] as const) {
      const { html } = buildTicketEmail(o, event, SITE, BUILT, BOTH);
      expect(html.match(/class="wb-(?:apple|google)"/g)).toHaveLength(2);
      for (const [provider, name, width, height, gap] of [["apple", "Apple Wallet", 155, 49, "8px"], ["google", "Google Wallet", 174, 48, "0"]] as const) {
        const file = `${SITE}/email/ticket/${provider}-wallet-badge`;
        const badge = html.match(new RegExp(`(<a href="${pattern(link(provider, 1))}"[^>]*>)(<img [^>]*>)</a>`));
        const [, open, img] = badge ?? ["", "", ""];
        expect(open).toContain(`display:inline-block;vertical-align:top;padding:0 ${gap} 12px 0;`);
        if (label) expect(open).toContain(`aria-label="Add to ${name}${label}"`);
        else expect(open).not.toContain("aria-label");
        // No colour behind it, no rounding, nothing over it: the artwork alone.
        expect(open + img).not.toMatch(/background|border-radius|opacity|filter/);
        expect(img).toContain(`src="${file}@2x.png" srcset="${file}@3x.png 3x" width="${width}" height="${height}" alt="Add to ${name}"`);
      }
      expect(html.indexOf("apple-wallet-badge")).toBeLessThan(html.indexOf("google-wallet-badge"));
    }
    // On a phone, a little smaller and still the artwork's own shape.
    expect(buildTicketEmail(order, event, SITE, BUILT, BOTH).html).toContain(".wb-apple{width:auto!important;height:47px!important}\n.wb-google{width:auto!important;height:46px!important}");
  });

  it("Apple's note, once under the buttons and in the plain text: how to add from a device without Wallet", () => {
    const { html, text } = buildTicketEmail(order, event, SITE, BUILT, BOTH);
    // The buttons are the first ticket's (the others' passes are on the ticket page), so "ticket".
    const note = "To add your ticket to Apple Wallet, open this email on your iPhone or Mac.";
    expect(html.split(note)).toHaveLength(2);
    expect(html).toMatch(new RegExp(`font-size:14\\.5px;line-height:1\\.55;font-weight:400;color:#55524a;[^"]*">${note.replace(".", "\\.")}</p>`));
    expect(html.indexOf(note)).toBeGreaterThan(html.indexOf(`href="${walletPassLink(SITE, "ord_abc", "google", 1)}"`));
    expect(text.split(note)).toHaveLength(2);
    // Not without Apple's button.
    const google = buildTicketEmail(order, event, SITE, BUILT, { google: true, apple: false });
    expect(google.html + google.text).not.toContain("Apple Wallet");
  });

  it("the wallet badges' PNGs are the vendors' SVGs rendered at 2x and 3x a 174px width (at least 2x and 3x the 48px-tall size each is shown at), at their own proportions, transparent outside", () => {
    for (const [svg, shown, width, height, shownHeight] of [
      ["public/wallet/badges/US-UK_Add_to_Apple_Wallet_RGB_101421.svg", TICKET_EMAIL_WALLET_BADGES.apple, 110.739, 35.016, 49],
      ["public/wallet/badges/enAU_add_to_google_wallet_add-wallet-badge.svg", TICKET_EMAIL_WALLET_BADGES.google, 199, 55, 48],
    ] as const) {
      expect(readFileSync(path.join(process.cwd(), svg), "utf8")).toContain(`viewBox="0 0 ${width} ${height}"`);
      expect(shown.height).toBe(shownHeight);
      // Shown at the artwork's proportions, to within rounding (under half a pixel).
      expect(Math.abs((shown.height * width) / height - shown.width)).toBeLessThan(0.5);
      for (const [file, scale] of [[shown.x2, 2], [shown.x3, 3]] as const) {
        const png = readFileSync(path.join(process.cwd(), "public", file));
        expect(png.readUInt32BE(16), file).toBe(174 * scale);
        expect(png.readUInt32BE(16), file).toBeGreaterThanOrEqual(shown.width * scale);
        expect(Math.abs(png.readUInt32BE(20) - (174 * scale * height) / width), file).toBeLessThanOrEqual(1);
        // Colour type 6: RGBA, so the corners outside the badge stay transparent.
        expect(png[25], file).toBe(6);
      }
    }
  });

  it("only the wallets that are on", () => {
    const google = buildTicketEmail(order, event, SITE, BUILT, { google: true, apple: false });
    expect(google.html).toContain('alt="Add to Google Wallet"');
    expect(google.html.match(/class="wb-(?:apple|google)"/g)).toHaveLength(1);
    expect(google.html).toContain(`href="${link("google", 1)}"`);
    expect(google.html).not.toContain("Apple Wallet");
    expect(google.text).not.toContain("Apple Wallet");
  });

  it("none for an event that isn't listed, or an order that isn't paid (the routes would 404)", () => {
    for (const status of ["draft", "pending_review", "rejected"] as const) {
      const { html, text } = buildTicketEmail(order, { ...event, status }, SITE, BUILT, BOTH);
      expect(html).not.toContain("/wallet/");
      expect(text).not.toContain("/wallet/");
      expect(ticketWalletLinks(order, { status }, SITE, BOTH, 0)).toEqual([]);
    }
    for (const status of ["pending", "refunded"] as const) {
      expect(ticketWalletLinks({ ...order, status }, event, SITE, BOTH, 0)).toEqual([]);
      expect(buildTicketEmail({ ...order, status }, event, SITE, BUILT, BOTH).html).not.toContain("/wallet/");
    }
    const odd = buildTicketEmail({ ...order, orderId: "ord_a/b&c" }, event, SITE, BUILT, BOTH);
    expect(odd.html).toContain(`href="${SITE}/api/orders/by-session/ord_a%2Fb%26c/wallet/apple?ticket=1"`);
  });
});

describe("no buttons but the wallets'", () => {
  it("View your ticket(s) and Manage order are plain-text lines, both the order's existing ticket page; the HTML links the same page from its own words", () => {
    for (const [tickets, label] of [
      [[order.tickets[0]], "View your ticket"],
      [order.tickets, "View your tickets"],
    ] as const) {
      const { html, text } = buildTicketEmail({ ...order, tickets: [...tickets] }, event, SITE);
      const page = ticketPageLink(SITE, "ord_abc");
      expect(page).toBe(`${SITE}/checkout/success?session_id=ord_abc`);
      expect(html).not.toMatch(/class="kb[ps]"/);
      expect(html).not.toContain(KIT_ARROW_PATH);
      // The order line, and each ticket's title (its photo too, when it has one).
      expect(html.split(`href="${page}"`)).toHaveLength(2 + tickets.length);
      expect(text).toContain(`${label}: ${page}\nManage order: ${page}\n(Button not working? Use the links above.)`);
      expect(html.replace(/href="[^"]*"/g, "")).not.toContain("ord_abc");
    }
  });
});

describe("when, where, event info and host (the plain text here; drawn in rows on a received ticket)", () => {
  it("When: the long date, the time line and Google · Apple · Outlook calendar links (underlined, Regular 15)", () => {
    const email = buildTicketEmail(mockOrder, mockEvent, SITE, BUILT);
    const links = ticketCalendarLinks(mockEvent, SITE);
    const url = `${SITE}/events/here-and-now`;
    const entry = {
      id: mockEvent.eventId,
      slug: "here-and-now",
      title: "HERE & NOW",
      description: mockEvent.description,
      venueName: "Interconnect Studio",
      venueAddress: "16 Catherine St",
      startsAt: mockEvent.startsAt,
      endsAt: mockEvent.endsAt,
    };
    expect(links).toEqual({ google: googleCalendarUrl(entry, url), apple: `${SITE}/events/here-and-now/calendar.ics`, outlook: outlookCalendarUrl(entry, url) });
    expect(links.outlook).toMatch(/^https:\/\/outlook\.live\.com\/calendar\/0\/deeplink\/compose\?path=\/calendar\/action\/compose&rru=addevent&/);
    expect(links.google).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&/);
    const anchor = (href: string, title: string, label: string) =>
      `<a href="${esc(href)}" title="${title}" style="color:#000000;text-decoration:underline">${label}</a>`;
    const html = detailsHtml(mockEvent);
    expect(html).toMatch(/<div style="[^"]*font-size:15px;line-height:1\.55;font-weight:400;[^"]*">Add to calendar: /);
    expect(html).toContain(
      `Add to calendar: ${anchor(links.google!, "Add to Google Calendar", "Google")} &middot; ${anchor(links.apple!, "Add to Apple Calendar", "Apple")} &middot; ${anchor(links.outlook!, "Add to Outlook Calendar", "Outlook")}</div>`,
    );
    expect(html).toContain(">Saturday 14 November 2026</div>");
    expect(html).toContain(">5:00 – 9:00 pm AEDT</div>");
    expect(email.text).toContain(`Saturday 14 November 2026, 5:00 – 9:00 pm AEDT\nAdd to calendar — Google: ${links.google} · Apple: ${links.apple} · Outlook: ${links.outlook}`);
  });

  it("Where: the venue, the address with suburb and state, and Get directions", () => {
    const email = buildTicketEmail(mockOrder, mockEvent, SITE);
    const directions = ticketDirectionsLink(mockEvent)!;
    const html = detailsHtml(mockEvent);
    expect(html).toContain(">Interconnect Studio</div>");
    expect(html).toContain(">16 Catherine St, Coburg North VIC</div>");
    expect(html).toContain(`<a href="${esc(directions)}" style="color:#000000;text-decoration:underline">Get directions&nbsp;&#8599;</a>`);
    expect(email.text).toContain(`Interconnect Studio, 16 Catherine St, Coburg North VIC\nGet directions: ${directions}`);
  });

  it("ruled rows: the mono label in grey, the date, venue and host Bold 16.5, body lines Regular", () => {
    const html = detailsHtml(mockEvent);
    for (const label of ["When", "Where", "Event info", "Host"]) {
      expect(html).toMatch(new RegExp(`font-family:'IBM Plex Mono'[^"]*font-size:11\\.5px;line-height:1\\.55;font-weight:400;color:#55524a;letter-spacing:\\.12em;text-transform:uppercase;[^"]*">${label}</td><td valign="top" style="[^"]*font-size:16\\.5px;line-height:1\\.4;font-weight:700;`));
    }
    expect(html).toMatch(/font-weight:400;[^"]*">Line-up, door times and what to bring<\/div>/);
    expect(html).toMatch(/font-weight:400;[^"]*">Questions about the event\? Ask the host\.<\/div>/);
  });

  it("Event info: links the event's public page; Host links the host's page; no icon tiles", () => {
    const email = buildTicketEmail(mockOrder, mockEvent, SITE);
    const html = detailsHtml(mockEvent);
    expect(html).toContain(`<a href="${SITE}/events/here-and-now" style="color:#000000;text-decoration:underline">View event page</a>`);
    expect(html).toContain(`<a href="${SITE}/organisers/org_herenow" style="color:#000000;text-decoration:underline">Contact host</a>`);
    expect(email.text).toContain(`Hosted by Here & Now Collective. Questions about the event? Ask the host: ${SITE}/organisers/org_herenow`);
    expect(email.text).toContain(`Event info (line-up, door times and what to bring): ${SITE}/events/here-and-now`);
    expect(`${email.html}${email.text}`).not.toMatch(/organiser\b(?!s\/)/i);
    for (const icon of Object.values(TICKET_EMAIL_ASSETS)) expect(html).not.toContain(`${SITE}${icon}"`);
  });

  it("an overnight or multi-day event keeps its Starts / Ends lines, each in its own zone", () => {
    const long = { ...event, startsAt: "2027-04-02T09:00:00.000Z", endsAt: "2027-04-04T06:00:00.000Z" } as EventRecord;
    const email = buildTicketEmail(order, long, SITE);
    const html = detailsHtml(long);
    expect(html).toContain(">Friday 2 April – Sunday 4 April 2027</div>");
    expect(html).toContain(">Starts Friday 2 April, 8:00 pm AEDT</div>");
    expect(html).toContain(">Ends Sunday 4 April, 4:00 pm AEST</div>");
    expect(email.text).toContain("Friday 2 April – Sunday 4 April 2027\nStarts Friday 2 April, 8:00 pm AEDT\nEnds Sunday 4 April, 4:00 pm AEST");
    // The ticket's date line shows the start alone (its days are in the plain text).
    expect(email.html).toContain(">Fri 2 Apr</div>");
  });

  it("leaves Get directions out when there's nothing to route to", () => {
    for (const where of [{ venueAddress: "", suburb: "" }, { venueName: "", venueAddress: " ", suburb: "" }]) {
      const e = { ...event, ...where } as EventRecord;
      expect(ticketDirectionsLink(e)).toBeNull();
      const { text } = buildTicketEmail(order, e, SITE);
      expect(detailsHtml(e)).not.toContain("Get directions");
      expect(text).not.toContain("Get directions");
    }
  });
});

describe("the order summary (the plain text: the design has none)", () => {
  it("the reference, each line's all-inclusive amount (lib/fees.ts), the total and Incl. booking fees", () => {
    const two = {
      ...order,
      totalCents: 2594 * 2 + 1000,
      lineItems: [
        { ticketTypeId: "a", ticketTypeName: "Second release", unitPriceCents: 2400, feePolicy: "buyer-pays", quantity: 2 },
        { ticketTypeId: "b", ticketTypeName: "Organiser pays", unitPriceCents: 1000, feePolicy: "organiser-pays", quantity: 1 },
      ],
    } as OrderRecord;
    expect(ticketEmailLineItems(two)).toEqual([
      { label: "2 × Second release", cents: 5188 },
      { label: "1 × Organiser pays", cents: 1000 },
    ]);
    const { text } = buildTicketEmail(two, event, SITE);
    expect(text).toContain("ORDER SUMMARY\nOrder reference: #ABC\n2 × Second release: A$51.88\n1 × Organiser pays: A$10.00\nTotal paid: A$61.88 (incl. booking fees)");
  });

  it("Latte's itemised summary when the order's own figures add up: the order date, each line at its ticket price, the booking fee, the total", () => {
    const { text } = buildTicketEmail(mockOrder, mockEvent, SITE, BUILT);
    expect(text).not.toContain("incl. booking fees");
    expect(text).toContain("ORDER SUMMARY\nOrder reference: #A90133C9\nOrder date: 12 Nov 2026, 9:41 pm\n1 × Second release: A$23.00\nBooking fee: A$2.94\nTotal paid: A$25.94\n");
  });

  it("never prints line amounts that don't add up to the total (less Support Sheltüh)", () => {
    const off = { ...mockOrder, totalCents: 2600 } as OrderRecord;
    expect(ticketEmailLineItems(off)).toEqual([{ label: "1 × Second release", cents: null }]);
    const { text } = buildTicketEmail(off, mockEvent, SITE);
    expect(text).toContain("1 × Second release\nTotal paid: A$26.00 (incl. booking fees)");
    const supported = {
      ...mockOrder,
      lineItems: [{ ticketTypeId: "t2", ticketTypeName: "Second release", unitPriceCents: 2400, feePolicy: "buyer-pays", quantity: 1 }],
      totalCents: 2594 + 500,
      supportCents: 500,
    } as OrderRecord;
    expect(ticketEmailLineItems(supported)[0].cents).toBe(2594);
    expect(ticketEmailLineItems({ ...mockOrder, lineItems: undefined } as unknown as OrderRecord)).toEqual([]);
  });

  it("a free order: Total A$0.00, no tax invoice, no booking-fee note, no refund paragraph", () => {
    const { html, text } = buildTicketEmail({ ...order, totalCents: 0 } as OrderRecord, event, SITE);
    expect(html).toContain(">Your tickets are confirmed.</p>");
    expect(html).toContain('alt="See you there."');
    expect(text).toContain("\nNo payment was taken, so there’s no tax invoice for this order.\n");
    expect(text).not.toContain("booking fees");
    expect(text).toContain("Total: A$0.00");
    for (const body of [html, text]) expect(body).not.toContain("Australian Consumer Law");
  });

  it("Support Sheltüh: its own line before the total, its note after the refund paragraph", () => {
    const withSupport = { ...order, totalCents: 6900, supportCents: 500 } as OrderRecord;
    const { text } = buildTicketEmail(withSupport, event, SITE, BUILT);
    expect(text).toContain("Support Sheltüh: A$5.00\nTotal paid: A$69.00 (incl. booking fees and Support Sheltüh)");
    expect(text).toContain(`${TICKET_EMAIL_ACL_STATEMENT}\n${SUPPORT_REFUND_NOTE}`);
  });
});

describe("refund policy (docs/architecture.md, Refund policy)", () => {
  it("a paid order: the event's policy then the site's shared Australian Consumer Law sentence, under the total (plain text)", () => {
    const days = { ...event, refundPolicy: "days_before", refundDays: 7 } as EventRecord;
    const { text } = buildTicketEmail(order, days, SITE, BUILT);
    const line = "Refunds available until Sat 27 Feb 2027, 8:00 pm (7 days before the event).";
    expect(REFUND_ACL_STATEMENT).toBe("You're always entitled to a refund if the event is cancelled or significantly changed, as the Australian Consumer Law requires.");
    // The ticket email words the same right as Figma's summary does (769:12104): the ACL refund, cancelled or significantly changed.
    expect(TICKET_EMAIL_ACL_STATEMENT).toBe("You can still get a refund if the event is cancelled or significantly changed, as the Australian Consumer Law requires.");
    expect(text).toContain(`${line} ${TICKET_EMAIL_ACL_STATEMENT}`);
    expect(text.indexOf(line)).toBeGreaterThan(text.indexOf("\nTotal paid: "));
  });

  it("no_change_of_mind (also an event without the field), and a closed window", () => {
    for (const e of [{ ...event, refundPolicy: "no_change_of_mind" } as EventRecord, event]) {
      expect(buildTicketEmail(order, e, SITE).text).toContain(`No refunds for change of mind. ${TICKET_EMAIL_ACL_STATEMENT}`);
    }
    const days = { ...event, refundPolicy: "days_before", refundDays: 7 } as EventRecord;
    expect(buildTicketEmail(order, days, SITE, new Date("2027-03-03T09:00:00.000Z")).text).toContain(
      "The refund window for this event has closed. No refunds for change of mind.",
    );
  });

  it("ticketEmailRefundPolicy: dated in the event's zone, against now", () => {
    const days = { ...event, refundPolicy: "days_before", refundDays: 7 } as EventRecord;
    expect(ticketEmailRefundPolicy(order, days, BUILT)).toBe("Refunds available until Sat 27 Feb 2027, 8:00 pm (7 days before the event).");
  });

  it("none for a free order, an event that isn't listed, an external event, or days_before without valid days", () => {
    const cases: [OrderRecord, EventRecord][] = [
      [{ ...order, totalCents: 0 }, event],
      [order, { ...event, status: "draft" } as EventRecord],
      [order, { ...event, ticketingMode: "external" } as EventRecord],
      [order, { ...event, refundPolicy: "days_before" } as EventRecord],
    ];
    for (const [o, e] of cases) {
      const { html, text } = buildTicketEmail(o, e, SITE);
      for (const body of [html, text]) {
        expect(body).not.toMatch(/refunds? (available|for change)/i);
        expect(body).not.toContain("Australian Consumer Law");
      }
    }
  });
});

describe("tell a friend to tell a friend.", () => {
  it("the line alone, Bold 18, in the HTML; WhatsApp · Messages (sms:) · Email (mailto:) · Share page (the event's page) in the plain text", () => {
    const email = buildTicketEmail(mockOrder, mockEvent, SITE);
    expect(email.html).toMatch(/font-size:18px;line-height:1\.55;font-weight:700;[^"]*">tell a friend to tell a friend\.<\/p><\/td>/);
    for (const gone of ["wa.me", "sms:", "mailto:?", "/events/here-and-now"]) expect(email.html).not.toContain(gone);
    const invite = `I've got tickets to HERE & NOW (Saturday 14 November 2026). Come with me? ${SITE}/events/here-and-now`;
    const mail = email.text.match(/ · Email: (mailto:\S+)/)?.[1];
    expect(mail).toMatch(/^mailto:\?subject=Come%20to%20HERE%20%26%20NOW%3F&body=/);
    expect(email.text).toContain(
      `\ntell a friend to tell a friend.\n${invite}\nWhatsApp: https://wa.me/?text=${encodeURIComponent(invite)} · Messages: sms:?&body=${encodeURIComponent(invite)} · Email: ${mail} · Share page: ${SITE}/events/here-and-now\n`,
    );
  });

  it("left out for an event that isn't listed", () => {
    const { html, text } = buildTicketEmail(order, { ...event, status: "draft" }, SITE);
    for (const part of [html, text]) expect(part).not.toContain("tell a friend to tell a friend");
  });
});

describe("the footer", () => {
  it("Need help?, then under a grey hairline the small wordmark, Sheltüh · Melbourne · Privacy policy · Terms · Help centre; no reason and no legal line", () => {
    const { html, text } = buildTicketEmail(order, event, SITE);
    const footer = html.slice(html.indexOf(">Need help? "));
    expect(footer).toContain('>Need help? <a href="mailto:support@sheltuh.com.au" style="color:#000000;text-decoration:underline">support@sheltuh.com.au</a></p>');
    expect(footer).toContain('<td style="border-top:1px solid #e4e4e4;padding:24px 0 0 0">');
    expect(footer).toContain(`<img src="cid:${WORDMARK_CID}" width="104" height="24" alt="Sheltüh"`);
    const item = (href: string, label: string) => `<a href="${SITE}${href}" style="color:#55524a;text-decoration:underline">${label}</a>`;
    expect(footer).toContain(`Sheltüh · Melbourne &nbsp;&middot;&nbsp; ${item("/privacy", "Privacy policy")} &nbsp;&middot;&nbsp; ${item("/terms", "Terms")} &nbsp;&middot;&nbsp; ${item("/help", "Help centre")}</div>`);
    expect(footer).toMatch(/font-family:'IBM Plex Mono'[^"]*font-size:11\.5px;line-height:1\.7;font-weight:400;color:#55524a/);
    expect(html).not.toMatch(/ABN|Pty Ltd|sheltuh-email-footer|Find your place, find your people|You’re getting this/);
    expect(text).toMatch(
      new RegExp(`\nNeed help\\? support@sheltuh\\.com\\.au\n\nPrivacy policy: ${SITE}/privacy · Terms: ${SITE}/terms · Help centre: ${SITE}/help\nSheltüh · Melbourne$`),
    );
    expect(text.toLowerCase()).not.toContain("reply");
  });
});

describe("an event that's no longer listed", () => {
  it("sends the tickets (title, type, QR, code) but no image, date line, address, ticket line, Before you go, links or wallet buttons", () => {
    for (const status of ["draft", "pending_review", "rejected"] as const) {
      const unlisted = {
        ...withImage,
        status,
        lastEntryAt: "2027-03-06T10:00:00.000Z",
        ticketNote: "Secret line on the ticket",
        beforeYouGo: [{ label: "Entry", value: "Secret door" }],
      } as EventRecord;
      const email = buildTicketEmail(order, unlisted, SITE, BUILT, BOTH);
      for (const body of [email.text, email.html]) {
        for (const detail of ["Saturday 6 March", "Sat 6 Mar", "8:00 pm", "AEDT", "Studio 5", "Smith St", "Fitzroy", "/events/paint-and-sip", "google.com/maps", "calendar", "/wallet/", "Last entry", "last entry", "Secret", "Before you go", "&send="]) {
          expect(body, detail).not.toContain(detail);
        }
        // Every ticket is still sent, with its code.
        expect(body).toContain("ABCD-EFGH");
        expect(body).toContain("JKLM-NPQR");
        expect(body).toContain(`${SITE}/checkout/success?session_id=ord_abc`);
      }
      const cards = cardsOf(email.html);
      expect(cards).toHaveLength(2);
      for (const card of cards) {
        expect(card).toContain(">Paint &#38; &#60;Sip&#62;</a></h2>");
        expect(card).toContain(">GA</div>");
        // No date, time or venue: the ticket type is the only field.
        expect(card.match(/<div style="[^"]*font-size:17px;/g)).toHaveLength(1);
      }
      expect(email.text).toContain(EVENT_UNLISTED_TEXT);
      expect(email.html).toContain(
        'This event is no longer listed. Contact <a href="mailto:support@sheltuh.com.au" style="color:#000000;text-decoration:underline">support@sheltuh.com.au</a> if you have questions.',
      );
      expect(qrImages(email)).toHaveLength(2);
      expect(email.html).toContain("ticket 2 of 2</p>");
    }
    // A published event never gets the line.
    expect(buildTicketEmail(order, event, SITE).text).not.toContain("no longer listed");
  });
});

describe("plain text (docs/design/ticket-email.md §9)", () => {
  it("follows the email's order, with every link and code, and no HTML", () => {
    const { text } = buildTicketEmail(mockOrder, figmaEvent, SITE, BUILT, BOTH, { buyerName: "Alex Chen" });
    const page = ticketPageLink(SITE, mockOrder.orderId);
    expect(
      text.startsWith(
        [
          "SHELTÜH",
          "",
          "Order #A90133C9 · Confirmed",
          "See you there.",
          "Your tickets are confirmed.",
          "",
          "HERE & NOW",
          "Sat 14 Nov · 5–9 pm · Last entry 8 pm",
          "Interconnect Studio, 16 Catherine St, Coburg North",
          "Be here. Be now. Phones stay in the pouch.",
          "",
          "Ticket 1 of 1 · Alex Chen · Second release — Entry code: BPT7-7P6W (show this at the door; the QR code is in the full email)",
          `Add to Apple Wallet: ${walletPassLink(SITE, mockOrder.orderId, "apple", 1)}`,
          `Add to Google Wallet: ${walletPassLink(SITE, mockOrder.orderId, "google", 1)}`,
          "",
          "To add your ticket to Apple Wallet, open this email on your iPhone or Mac.",
          "",
          `View your ticket: ${page}`,
          `Manage order: ${page}`,
          "(Button not working? Use the links above.)",
          "",
          "Saturday 14 November 2026, 5:00 – 9:00 pm AEDT",
        ].join("\n"),
      ),
    ).toBe(true);
    expect(text).toContain(
      `Hosted by Here & Now Collective. Questions about the event? Ask the host: ${SITE}/organisers/org_herenow\n\nBEFORE YOU GO\nEntry: Doors open 5:00 pm · last entry 8:00 pm\nAge: 18+ event, bring photo ID\n\nORDER SUMMARY\nOrder reference: #A90133C9\nOrder date: 12 Nov 2026, 9:41 pm\n1 × Second release: A$23.00\nBooking fee: A$2.94\nTotal paid: A$25.94\nNo refunds for change of mind. ${TICKET_EMAIL_ACL_STATEMENT}`,
    );
    expect(text).not.toMatch(/<\/?(?:td|tr|table|img|a|br|p|h1|span|div)\b|cid:|&#|&rsquo;|&middot;/i);
  });
});

describe("escaping", () => {
  it("escapes every dynamic value: title, venue, ticket type, code, image alt and links", () => {
    const { html } = buildTicketEmail(
      { ...order, tickets: [{ ticketCode: 'A<B>"1"&', ticketTypeId: "t", ticketTypeName: "<i>VIP</i>" }] } as OrderRecord,
      { ...withImage, title: '<script>alert("x")</script>', venueName: "<b>Venue</b>", venueAddress: "<u>1 St</u>" } as EventRecord,
      SITE,
    );
    for (const raw of ["<script", "<b>Venue", "<u>1 St", "<i>VIP", 'A<B>"1"&', 'alert("x")']) expect(html).not.toContain(raw);
    expect(html).toContain(">&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;</a></h2>");
    expect(html).toContain('alt="Event image for &#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;"');
    expect(html).toContain("A&#60;B&#62;&#34;1&#34;&#38;");
    expect(html).toContain(">&#60;b&#62;Venue&#60;/b&#62; · Fitzroy</p>");
    expect(html).toContain(">&#60;i&#62;VIP&#60;/i&#62;</div>");
  });

  it("escapes a seat's names; the ticket note, Before you go and the buyer's name are in the plain text alone, escaped where a received ticket draws them", () => {
    const tickets = [
      { ticketCode: "ABCD-EFGH", ticketTypeId: "ga", ticketTypeName: "GA", seat: { section: "<b>Stalls</b>", row: "F&G", seat: '"12"', kind: "standard" } },
      { ticketCode: "JKLM-NPQR", ticketTypeId: "ga", ticketTypeName: "GA" },
    ];
    const noted = {
      ...event,
      ticketNote: '<img src=x onerror="alert(1)"> & bring <ID>',
      beforeYouGo: [{ label: "<script>Entry</script>", value: "<a href=\"https://evil.example\">Doors</a> & 5pm" }],
    } as EventRecord;
    const { html, text } = buildTicketEmail(
      { ...order, tickets } as OrderRecord,
      noted,
      SITE,
      BUILT,
      NO_WALLETS,
      { buyerName: '<b onclick="x">Alex</b> & Co' },
    );
    const received = detailsHtml(noted);
    for (const raw of ["<img src=x", 'onerror="', "<ID>", "<script>", "<a href=\"https://evil", "<b onclick", "<b>Stalls", '"12"']) {
      expect(html, raw).not.toContain(raw);
      expect(received, raw).not.toContain(raw);
    }
    expect(received).toContain(">&#60;img src=x onerror=&#34;alert(1)&#34;&#62; &#38; bring &#60;ID&#62;</p>");
    // Before you go shows the values only; the label is in the plain text.
    expect(received).toContain(">&#60;a href=&#34;https://evil.example&#34;&#62;Doors&#60;/a&#62; &#38; 5pm</td>");
    expect(text).toContain('<script>Entry</script>: <a href="https://evil.example">Doors</a> & 5pm');
    for (const gone of ["bring", "Doors", "Alex"]) expect(html).not.toContain(gone);
    expect(html).toMatch(/&#60;b&#62;Stalls&#60;\/b&#62;[^<]*F&#38;G[^<]*&#34;12&#34;/);
    // The plain text carries them as typed (it isn't HTML).
    expect(text).toContain('<img src=x onerror="alert(1)"> & bring <ID>');
    expect(text).toContain('<b onclick="x">Alex</b> & Co');
  });

  it("shows no internal ids or buyer data outside links", () => {
    const shown = buildTicketEmail(order, event, SITE).html.replace(/href="[^"]*"/g, "");
    expect(shown).not.toContain("ord_abc");
    expect(shown).not.toContain("fan@example.com");
  });
});

describe("the size budget (Gmail clips HTML over 102KB)", () => {
  it("the largest order checkout allows (20 ticket types of 20 people) stays under 90KB: the first tickets in full, rows while they fit, the rest one line", () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = (n: number) => {
      const chars = [Math.floor(n / 32) % 32, n % 32, 3, 5, 7, 11, (n * 7) % 32, (n * 13) % 32].map((i) => alphabet[i]);
      return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
    };
    const tickets = Array.from({ length: 400 }, (_, n) => ({ ticketCode: code(n), ticketTypeId: `t${Math.floor(n / 20)}`, ticketTypeName: `Release ${Math.floor(n / 20) + 1}` }));
    expect(new Set(tickets.map((t) => t.ticketCode)).size).toBe(400);
    const lineItems = Array.from({ length: 20 }, (_, t) => ({ ticketTypeId: `t${t}`, ticketTypeName: `Release ${t + 1}`, unitPriceCents: 2400, feePolicy: "buyer-pays", quantity: 20 }));
    const big = { ...mockOrder, totalCents: 2594 * 400, lineItems, tickets } as OrderRecord;
    const email = buildTicketEmail(big, figmaEvent, SITE, BUILT, BOTH, { buyerName: "Alex Chen" });
    expect(Buffer.byteLength(email.html)).toBeLessThanOrEqual(TICKET_EMAIL_HTML_BUDGET);
    const full = cardsOf(email.html).length;
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThanOrEqual(TICKET_EMAIL_MAX_FULL_TICKETS);
    expect(qrImages(email)).toHaveLength(full);
    // Rows for the next tickets while they fit (with eight full tickets of this event, none do), then one line.
    const rows = email.html.match(/>Ticket \d+ of 400<\/td>/g) ?? [];
    expect(rows.length).toBeLessThan(400 - full);
    expect(rows).toEqual(Array.from({ length: rows.length }, (_, i) => `>Ticket ${full + i + 1} of 400</td>`));
    expect(email.html).toContain(`>Tickets ${full + rows.length + 1}&ndash;400 are on <a href="${ticketPageLink(SITE, big.orderId)}"`);
    // Only the full tickets' codes are in the email; the text has a line for every other ticket, pointing at the ticket page.
    for (const t of tickets.slice(0, full)) {
      expect(email.html).toContain(t.ticketCode);
      expect(email.text).toContain(`Entry code: ${t.ticketCode}`);
    }
    for (const t of tickets.slice(full)) {
      expect(email.html).not.toContain(t.ticketCode);
      expect(email.text).not.toContain(t.ticketCode);
    }
    const lines = email.text.split("\n").filter((line) => /^Ticket \d+ of 400 /.test(line));
    expect(lines).toHaveLength(400);
    for (const line of lines.slice(full)) expect(line).toMatch(new RegExp(` — View: ${ticketPageLink(SITE, big.orderId).replace(/[.?]/g, "\\$&")}$`));
    expect(email.text).toContain(`View your tickets: ${ticketPageLink(SITE, big.orderId)}`);
    // A plainer event leaves room for rows after the full tickets, until the budget: the rest one line.
    const plain = buildTicketEmail(big, event, SITE, BUILT, BOTH, { buyerName: "Alex Chen" });
    expect(Buffer.byteLength(plain.html)).toBeLessThanOrEqual(TICKET_EMAIL_HTML_BUDGET);
    expect(cardsOf(plain.html)).toHaveLength(TICKET_EMAIL_MAX_FULL_TICKETS);
    const plainRows = plain.html.match(/>Ticket \d+ of 400<\/td>/g) ?? [];
    expect(plainRows.length).toBeGreaterThan(0);
    expect(plainRows[0]).toBe(`>Ticket ${TICKET_EMAIL_MAX_FULL_TICKETS + 1} of 400</td>`);
    expect(plain.html).toContain(`>Tickets ${TICKET_EMAIL_MAX_FULL_TICKETS + plainRows.length + 1}&ndash;400 are on <a href="${ticketPageLink(SITE, big.orderId)}"`);
  });

  it("one ticket left over is \"Ticket N is on your ticket page\", never \"Tickets N–N\"; more are \"Tickets N–M\"; rows use the space a smaller order leaves", () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = (n: number) => `${alphabet[Math.floor(n / 32) % 32]}${alphabet[n % 32]}QM-2XP${alphabet[(n * 7) % 32]}`;
    const orderOf = (count: number) =>
      ({
        ...mockOrder,
        totalCents: 2594 * count,
        lineItems: [{ ...mockOrder.lineItems[0], quantity: count }],
        tickets: Array.from({ length: count }, (_, n) => ({ ticketCode: code(n), ticketTypeId: "t2", ticketTypeName: "Second release" })),
      }) as OrderRecord;
    const page = ticketPageLink(SITE, mockOrder.orderId);
    const leftOf = (count: number, html: string) => count - TICKET_EMAIL_MAX_FULL_TICKETS - (html.match(new RegExp(`>Ticket \\d+ of ${count}</td>`, "g"))?.length ?? 0);
    // The smallest order whose rows don't all fit: every full ticket, the budget's space used by rows, the rest one line.
    let count = TICKET_EMAIL_MAX_FULL_TICKETS + 1;
    let html = "";
    for (; count <= 200; count++) {
      html = buildTicketEmail(orderOf(count), event, SITE, BUILT, BOTH, { buyerName: "Alex Chen" }).html;
      expect(Buffer.byteLength(html)).toBeLessThanOrEqual(TICKET_EMAIL_HTML_BUDGET);
      if (html.includes(" on <a href=")) break;
      expect(leftOf(count, html)).toBe(0);
    }
    expect(cardsOf(html)).toHaveLength(TICKET_EMAIL_MAX_FULL_TICKETS);
    const left = leftOf(count, html);
    expect(left).toBeGreaterThan(0);
    expect(html).toContain(left === 1 ? `>Ticket ${count} is on <a href="${page}"` : `>Tickets ${count - left + 1}&ndash;${count} are on <a href="${page}"`);
    // A longer name (more bytes on every ticket) at one ticket fewer leaves exactly one over: "Ticket N", never "Tickets N–N".
    let single = "";
    for (let extra = 0; extra <= 80 && !single; extra += 1) {
      const candidate = buildTicketEmail(orderOf(count - 1), event, SITE, BUILT, BOTH, { buyerName: `Alex Chen${"n".repeat(extra)}` }).html;
      if (leftOf(count - 1, candidate) === 1) single = candidate;
    }
    expect(single).not.toBe("");
    expect(Buffer.byteLength(single)).toBeLessThanOrEqual(TICKET_EMAIL_HTML_BUDGET);
    expect(single).toContain(`>Ticket ${count - 1} is on <a href="${page}"`);
    expect(single).not.toContain(`&ndash;${count - 1} are on`);
  }, 30_000); // builds a few hundred emails

  it("a usual order (8 tickets, both wallets): every ticket in full, no rows, well under the budget", () => {
    const codes = ["K7QM-2XPD", "R4TN-9WJC", "B8VF-3HLZ", "M2GD-6SYA", "A2B3-C4D5", "E6F7-G8H9", "J2K3-L4M5", "N6P7-Q8R9"];
    const eight = {
      ...mockOrder,
      totalCents: 2594 * 8,
      lineItems: [{ ...mockOrder.lineItems[0], quantity: 8 }],
      tickets: codes.map((c) => ({ ticketCode: c, ticketTypeId: "t2", ticketTypeName: "Second release" })),
    } as OrderRecord;
    const email = buildTicketEmail(eight, figmaEvent, SITE, BUILT, BOTH, { buyerName: "Alex Chen" });
    expect(cardsOf(email.html)).toHaveLength(8);
    expect(qrImages(email)).toHaveLength(8);
    expect(email.html).not.toMatch(/>Ticket \d of 8<\/td>/);
    expect(Buffer.byteLength(email.html)).toBeLessThan(TICKET_EMAIL_HTML_BUDGET);
    expect(email.html).not.toContain("are on <a");
  });
});

describe("times, dates and places", () => {
  it("formatStubTime writes the design's short times", () => {
    const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 14, h - 11, m)).toISOString(); // AEDT is UTC+11
    expect(formatStubTime(at(17), at(21))).toBe("5–9 pm");
    expect(formatStubTime(at(19, 30), at(23))).toBe("7:30–11 pm");
    expect(formatStubTime(at(11), at(14))).toBe("11 am–2 pm");
    expect(formatStubTime(at(17))).toBe("5 pm");
    expect(formatStubTime(at(21), at(26))).toBe("9 pm–2 am");
    expect(formatStubTime(at(20), at(24))).toBe("8 pm–12 am");
  });

  it("formatInfoTime drops the first meridiem when both times share it, else formatTicketTime", () => {
    expect(formatInfoTime("2026-11-14T06:00:00.000Z", "2026-11-14T10:00:00.000Z")).toBe("5:00 – 9:00 pm AEDT");
    expect(formatInfoTime("2026-11-14T00:00:00.000Z", "2026-11-14T03:00:00.000Z")).toBe("11:00 am – 2:00 pm AEDT");
    expect(formatInfoTime("2026-11-14T06:00:00.000Z")).toBe("5:00 pm AEDT");
    expect(formatInfoTime("2027-03-06T09:00:00.000Z", "2027-03-06T11:00:00.000Z", { timeZone: "Australia/Perth", state: "WA" })).toBe(
      "5:00 – 7:00 pm Perth time (AWST)",
    );
  });

  it("formatTicketDate / formatTicketTime / ticketWhen keep their meaning", () => {
    expect(formatTicketTime("2027-07-10T09:00:00.000Z", "2027-07-10T11:00:00.000Z")).toBe("7:00 pm – 9:00 pm AEST");
    expect(formatTicketDate("2027-03-05T12:00:00.000Z", "2027-03-05T16:30:00.000Z")).toBe("Friday 5 March – Saturday 6 March 2027");
    expect(formatTicketTime("2027-03-05T12:00:00.000Z", "2027-03-05T16:30:00.000Z")).toBe("11:00 pm (Fri) – 3:30 am (Sat) AEDT");
    expect(ticketWhen("2027-03-06T09:00:00.000Z", "2027-03-06T13:00:00.000Z")).toEqual({ date: "Saturday 6 March 2027", lines: ["8:00 pm – 12:00 am AEDT"] });
    expect(orderReference("ord_9f86d081884c7d659a2feaa0c55ad015")).toBe("#9F86D081");
  });

  it("the address line", () => {
    expect(ticketAddressLine(mockEvent)).toBe("16 Catherine St, Coburg North VIC");
    expect(ticketAddressLine({ venueAddress: "5 Smith St, Fitzroy", suburb: "Fitzroy", state: "VIC" })).toBe("5 Smith St, Fitzroy VIC");
    expect(ticketAddressLine({ venueAddress: "88 Smith Street, Collingwood VIC 3066", suburb: "Collingwood", state: "VIC" })).toBe("88 Smith Street, Collingwood VIC 3066");
    // No street address: "Suburb, STATE" (owner decision D4).
    expect(ticketAddressLine({ venueAddress: "", suburb: "Fremantle", state: "WA" })).toBe("Fremantle, WA");
  });

  it("only builds an event image URL from a same-origin path on an https site", () => {
    expect(eventImageEmailUrl(SITE, IMAGE_PATH)).toBe(`${SITE}${IMAGE_PATH}`);
    for (const p of [undefined, "", "https://evil.test/x.png", "//evil.test/x.png", "/\\evil.test/x.png", "javascript:alert(1)", "api/x"]) {
      expect(eventImageEmailUrl(SITE, p)).toBeNull();
    }
    expect(eventImageEmailUrl("http://sheltuh.com.au", IMAGE_PATH)).toBeNull();
  });

  it("the subject and the preheader", () => {
    const email = buildTicketEmail(order, event, SITE);
    expect(email.to).toBe("fan@example.com");
    // Latte's "for dev" table: "Your ticket to …", "Your 2 tickets to …", "You’re in: …" (free).
    expect(email.subject).toBe("Your 2 tickets to Paint & <Sip>");
    expect(buildTicketEmail({ ...order, tickets: [order.tickets[0]] }, event, SITE).subject).toBe("Your ticket to Paint & <Sip>");
    expect(buildTicketEmail({ ...order, totalCents: 0 }, event, SITE).subject).toBe("You’re in: Paint & <Sip>");
    const preheader = email.html.match(/<body[^>]*>\n<div style="([^"]*)">([^<]*)</);
    expect(preheader?.[2]).toMatch(/^Your tickets are confirmed\.&nbsp;/);
    expect(buildTicketEmail({ ...order, totalCents: 0 }, event, SITE).html).toContain(">Your tickets are confirmed.&nbsp;");
    for (const rule of ["display:none", "mso-hide:all", "max-height:0", "overflow:hidden", "opacity:0"]) expect(preheader?.[1]).toContain(rule);
  });
});

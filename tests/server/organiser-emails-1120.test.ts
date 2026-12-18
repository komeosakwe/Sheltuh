import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeBookingFee, describeBookingFeeShort } from "@/lib/fees";
import { DELAYED_PAYOUTS_COPY } from "@/lib/payouts-copy";
import { KIT, KIT_ARROW_PATH } from "@/lib/server/email-kit";
import {
  buildMemberWelcomeEmail,
  buildOrganiserAfterEventEmail,
  buildOrganiserBeyondTicketsEmail,
  buildOrganiserMeetingEmail,
  buildOrganiserNextStepsEmail,
  buildOrganiserWelcomeEmail,
  ORGANISER_MEETING_HERO_PATH,
} from "@/lib/server/onboarding-email";

/*
 * The organiser emails as Latte's "1120 final- organiser email" page draws
 * them (A1 to A5, B1), and the member welcome on the same pieces: subjects and
 * preview text from the page's triggers table, the black hero, the orange
 * step chips, the orange call to action and the shared footer.
 */

const SITE = "https://sheltuh.test";
const WORDMARK = '<img src="cid:sheltuh-wordmark@sheltuh.com.au"';

const visible = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#38;/g, "&")
    .replace(/&#60;/g, "<")
    .replace(/&#62;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&Uuml;/g, "Ü")
    .replace(/\s+/g, " ");

/** The preheader: the hidden first div of the body. */
const preheaderOf = (html: string) => /<body[^>]*>\n<div style="[^"]*">([^&<]*)/.exec(html)?.[1];

function inOrder(text: string, pieces: string[]) {
  let at = -1;
  for (const piece of pieces) {
    const next = text.indexOf(piece, at + 1);
    expect(next, piece).toBeGreaterThan(at);
    at = next;
  }
}

const a1 = () => buildOrganiserWelcomeEmail({ to: "org@example.com", firstName: "Sam", status: "pending", siteUrl: SITE });
const a2 = () => buildOrganiserWelcomeEmail({ to: "org@example.com", firstName: "Sam", status: "approved", siteUrl: SITE });
const a3 = () => buildOrganiserNextStepsEmail({ to: "org@example.com", siteUrl: SITE });
const a4 = () => buildOrganiserBeyondTicketsEmail({ to: "org@example.com", firstName: "Sam", siteUrl: SITE });
const a5 = (conversion: number | null = 0.0871) =>
  buildOrganiserAfterEventEmail({
    to: "org@example.com",
    firstName: "Sam",
    siteUrl: SITE,
    stats: {
      eventTitle: "Here & <Now>",
      analyticsHref: `${SITE}/dashboard/events/e1/analytics`,
      pageViews: 1595,
      ticketsSold: 64,
      orderConversion: conversion,
      checkedIn: 45,
    },
  });
const b1 = () =>
  buildOrganiserMeetingEmail({ to: "sam@example.com", firstName: "Sam", eventName: "Here & Now", teamMemberName: "Kome", siteUrl: SITE });

describe("subjects and preview text (Latte's organiser triggers table)", () => {
  it.each([
    ["A1", a1, "We’ve got your application", "A person on our team will review it within 2 business days."],
    ["A2", a2, "You’re in. Let’s get your first event live", "Three steps to your first event on Sheltüh."],
    ["A3", a3, "Before you publish: a few things to know", "Listings, pricing, refunds, payouts and attendee privacy."],
    ["A4", a4, "More than tickets: what Sheltüh does for your events", "Discovery, promotion, insights and what’s coming next."],
    ["A5", () => a5(), "That’s a wrap on Here & <Now>", "Your page views, ticket sales and check-ins, plus next steps."],
    ["B1", b1, "Great to meet you, Sam: next steps for Here & Now", "How to sign up on any device, and what you get with Sheltüh."],
  ] as const)("%s", (_name, build, subject, preheader) => {
    const email = build();
    expect(email.subject).toBe(subject);
    expect(preheaderOf(email.html)).toBe(preheader);
  });
});

describe("the organiser look", () => {
  it.each([
    ["A1", a1],
    ["A2", a2],
    ["A3", a3],
    ["A4", a4],
    ["A5", () => a5()],
    ["B1", b1],
  ] as const)("%s: warm grey page, the black hero (white then orange line), orange step chips, the wordmark inline, Need help?, no company line", (_name, build) => {
    const { html, inlineImages } = build();
    expect(html).toContain(`<body bgcolor="${KIT.surface}"`);
    expect(html).toContain(`bgcolor="${KIT.black}" style="background-color:${KIT.black};border-radius:16px`);
    expect(html).toMatch(/<h1 class="khh" style="[^"]*color:#ffffff[^"]*">[^<]+<br><span style="color:#ff4800">[^<]+<\/span><\/h1>/);
    // Step chips, as the final Figma frames draw them (handoff 4.3's black badges are gone): orange, radius 8,
    // the number in IBM Plex Mono Regular 14/1.3, black.
    const chips = [
      ...html.matchAll(
        /bgcolor="#ff4800" style="width:48px;height:48px;border-radius:8px;background-color:#ff4800;font-family:'IBM Plex Mono','Courier New',monospace;font-size:14px;line-height:18px;font-weight:400;color:#000000">(\d\d)<\/td>/g,
      ),
    ];
    expect(chips.length).toBeGreaterThanOrEqual(3);
    expect(chips[0][1]).toBe("01");
    expect(html).not.toMatch(/bgcolor="#000000" style="width:48px/);
    // Each card: the title Medium 16/1.3 black, 8px under it the description Regular 14/1.3 muted (#5c5c5c).
    const sans = "font-family:'Instrument Sans',Arial,Helvetica,sans-serif";
    const cards = html.split(`style="width:48px;height:48px;`).slice(1);
    expect(cards.length).toBe(chips.length);
    for (const card of cards) {
      expect(card).toContain(
        `<td style="padding:0 0 8px 0"><p style="margin:0;${sans};font-size:16px;line-height:21px;font-weight:500;color:${KIT.black};letter-spacing:-0.12px;`,
      );
      expect(card).toMatch(
        new RegExp(
          `</p></td></tr><tr><td style="padding:0 0 (0|8)px 0"><p style="margin:0;${sans};font-size:14px;line-height:18px;font-weight:400;color:${KIT.muted};letter-spacing:-0\\.105px;`,
        ),
      );
    }
    expect(html.split(WORDMARK)).toHaveLength(3);
    expect((inlineImages ?? []).map((i) => i.cid)).toEqual(["sheltuh-wordmark@sheltuh.com.au"]);
    expect(visible(html)).toContain("Need help? support@sheltuh.com.au");
    expect(html).not.toMatch(/Pty Ltd|\bABN\s/);
    // The organiser call to action hugs its label on a desktop, full width on a phone; Medium 18, -0.135px, then
    // the 20px black arrow (hosted, decorative) 8px after the label.
    expect(html).toContain('<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="kw">');
    expect(html).toMatch(
      new RegExp(
        `font-size:18px;line-height:24px;font-weight:500;color:#000000;letter-spacing:-0\\.135px;[^"]*">[^<]+<img src="${SITE}${KIT_ARROW_PATH}" width="20" height="20" alt="" style="display:inline-block;border:0;width:20px;height:20px;margin:0 0 0 8px;vertical-align:-4px"></a>`,
      ),
    );
    expect(html).not.toContain("&rarr;");
  });
});

describe("A1 application received (the pending welcome)", () => {
  it("reads as the frame, top to bottom", () => {
    const { html, text } = a1();
    inOrder(visible(html), [
      "Application received",
      "Thanks for applying. We’ll be in touch soon.",
      "Hi Sam,",
      "Thanks for applying to organise on Sheltüh. A person on our team reviews every organiser",
      "We usually reply within 2 business days. Here’s what happens next.",
      "View your application",
      "What happens next",
      "From application to your first event.",
      "01 We review your application",
      "02 You hear back from us",
      "03 You set up your first event",
      "Here’s to bringing people together, The Sheltüh team",
      "Need help?",
      "You’re getting this email because you applied to organise on Sheltüh.",
    ]);
    expect(html).toContain(`href="${SITE}/dashboard"`);
    expect(text).toContain(`View your application: ${SITE}/dashboard`);
    expect(text).toContain("01 We review your application");
  });

  it("greets 'Hi there,' without a usable name", () => {
    const email = buildOrganiserWelcomeEmail({ to: "o@example.com", firstName: " ​ ", status: "pending", siteUrl: SITE });
    expect(email.text).toContain("Hi there,");
  });
});

describe("A2 approved + onboarding", () => {
  it("reads as the frame", () => {
    inOrder(visible(a2().html), [
      "You’re approved",
      "You make the space. Bring your people together.",
      "Hi Sam,",
      "Good news: your organiser profile is approved.",
      "Open organiser dashboard",
      "Get started",
      "Your first event in three steps.",
      "01 Introduce yourself",
      "02 Shape your first event",
      "03 Set up payouts",
      "Paid tickets need payouts set up before you publish. Free events can go live straight away.",
      "You’re getting this email because your organiser profile was approved.",
    ]);
  });
});

describe("the hero photo (the final frames: A1, A2 and B1 share one image)", () => {
  it.each([
    ["A1", a1, "Application received"],
    ["A2", a2, "You’re approved"],
    ["B1", b1, "Great to meet you"],
  ] as const)("%s: the photo on top, 16px in, then the eyebrow 24 / 24 / 32 padded", (_name, build, eyebrow) => {
    const { html, inlineImages } = build();
    expect(html).toContain(
      `<tr><td style="padding:16px 16px 0 16px"><img src="${SITE}${ORGANISER_MEETING_HERO_PATH}" width="504" alt="" style="display:block;border:0;width:100%;max-width:100%;height:auto;border-radius:16px"></td></tr>` +
        `<tr><td style="padding:24px 24px 32px 24px"><p style="margin:0;font-family:'IBM Plex Mono','Courier New',monospace;font-size:12px;line-height:16px;font-weight:400;color:#ff4800">${eyebrow}</p>`,
    );
    expect(html.split(ORGANISER_MEETING_HERO_PATH)).toHaveLength(2);
    // Hosted, not attached.
    expect((inlineImages ?? []).map((i) => i.cid)).toEqual(["sheltuh-wordmark@sheltuh.com.au"]);
  });

  it.each([
    ["A3", a3],
    ["A4", a4],
    ["A5", () => a5()],
  ] as const)("%s: no photo", (_name, build) => {
    expect(build().html).not.toContain(ORGANISER_MEETING_HERO_PATH);
  });
});

describe("A3 before your first event", () => {
  it("five essentials with their links, and the booking fee from lib/fees.ts", () => {
    const { html, text } = a3();
    inOrder(visible(html), [
      "Before your first event",
      "A few things to know. Then you’re ready to publish.",
      "Hey there,",
      "The essentials",
      "01 Your listings",
      "Terms",
      "02 Prices",
      `(${describeBookingFee()})`,
      "Purchase terms",
      "03 Refunds",
      "04 Payouts",
      "Set up payouts",
      "05 Attendee privacy",
      "Privacy",
    ]);
    expect(describeBookingFee()).toBe("6% of ticket face value + A$0.50 per paid ticket");
    expect(text).toContain(`   Set up payouts: ${SITE}/dashboard/payouts`);
  });

  it("keeps the hero without a photo (A3 to A5 have none), 40 / 32 padded (32 / 24 on a phone), its heading Bold 24/29, -0.18px, 16px under the eyebrow", () => {
    const { html } = a3();
    expect(html).not.toContain(ORGANISER_MEETING_HERO_PATH);
    // The two wordmarks and the button's arrow are its only images.
    expect(html.match(/<img /g)).toHaveLength(3);
    expect(html).toMatch(
      /<tr><td class="khp" style="padding:40px 32px"><p style="[^"]*font-size:12px;[^"]*color:#ff4800">Before your first event<\/p><h1 class="khh" style="margin:0;padding-top:16px;[^"]*font-size:24px;line-height:29px;font-weight:700;color:#ffffff;letter-spacing:-0\.18px;/,
    );
    // On a phone: the heading 20/24, -0.15px; the panel 32 / 24.
    const phone = html.match(/@media only screen and \(max-width:620px\)\{([\s\S]*?)\n\}/)![1];
    expect(phone).toContain(".khh{font-size:20px!important;line-height:24px!important;letter-spacing:-0.15px!important}");
    expect(phone).toContain(".khp{padding:32px 24px!important}");
  });

  it("the body: the greeting Medium, the paragraphs Regular, 16/21, -0.12px", () => {
    const { html } = a3();
    const body = (weight: number) =>
      `font-size:16px;line-height:21px;font-weight:${weight};color:${KIT.black};letter-spacing:-0.12px;overflow-wrap:break-word;word-wrap:break-word">`;
    expect(html).toContain(`${body(500)}Hey there,</p>`);
    expect(html).toContain(`${body(400)}Here’s how listing, pricing, refunds and attendee privacy work on Sheltüh.</p>`);
  });

  it("the step cards' links stay underlined and muted under the description, Medium 14/18, -0.105px", () => {
    const { html } = a3();
    expect(html).toContain(
      `font-size:14px;line-height:18px;font-weight:500;color:${KIT.muted};letter-spacing:-0.105px"><a href="${SITE}/terms" style="color:${KIT.muted};text-decoration:underline;text-underline-offset:2px">Terms</a></p>`,
    );
  });

  it("the sign-off 16/21, each line 8px down, the second Medium; Need help? 14/18, -0.105px, centred", () => {
    const { html } = a3();
    expect(html).toContain(
      `font-size:16px;line-height:21px;font-weight:400;color:${KIT.black};padding-top:8px">Here’s to bringing people together,</p>` +
        `<p style="margin:0;font-family:'Instrument Sans',Arial,Helvetica,sans-serif;font-size:16px;line-height:21px;font-weight:500;color:${KIT.black};padding-top:8px">The Sheltüh team</p>`,
    );
    expect(html).toContain(`font-size:14px;line-height:18px;font-weight:400;color:${KIT.black};letter-spacing:-0.105px;text-align:center">Need help? <a href="mailto:`);
  });
});

describe("A4 beyond tickets (built, not sent yet)", () => {
  it("five what's-included cards, the last coming soon", () => {
    inOrder(visible(a4().html), [
      "Beyond tickets",
      "More than a ticketing platform. Here’s what’s included.",
      "Explore your dashboard",
      "What’s included",
      "01 Curated discovery",
      "02 Marketing and promotion",
      "Talk to our team",
      "03 Event insights",
      "04 Creative connections",
      "05 Organiser plans · coming soon",
      "You’re getting this email because you organise events on Sheltüh.",
    ]);
  });
});

describe("A5 after your event (built, not sent yet)", () => {
  it("four stat tiles, View analytics, next steps; the event's title escaped", () => {
    const { html, text } = a5();
    inOrder(visible(html), [
      "After your event",
      "That’s a wrap on Here & <Now>. Here’s how it went.",
      "1,595 Page views",
      "64 Tickets sold",
      "8.7% Order conversion",
      "45 Checked in",
      "View analytics",
      "Next steps",
      "01 Your payout",
      "02 Say thanks",
      "03 Plan your next one",
      "You’re getting this email because you organised Here & <Now> on Sheltüh.",
    ]);
    expect(html).not.toContain("<Now>");
    expect(html).toContain(`href="${SITE}/dashboard/events/e1/analytics"`);
    // The tiles: padding 24, 16px apart (8px each side of the gap, 16 between the rows), the value Bold 24/29,
    // -0.15px (20/24 on a phone), 8px over its label 14/18.
    expect(html).toContain(
      `bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:16px;border-collapse:separate"><tr><td style="padding:24px">` +
        `<p class="ksv" style="margin:0;font-family:'Instrument Sans',Arial,Helvetica,sans-serif;font-size:24px;line-height:29px;font-weight:700;color:${KIT.black};letter-spacing:-0.15px">1,595</p>` +
        `<p style="margin:0;font-family:'Instrument Sans',Arial,Helvetica,sans-serif;font-size:14px;line-height:18px;font-weight:400;color:${KIT.muted};padding-top:8px">Page views</p>`,
    );
    expect(html.match(/<td width="50%" valign="top" style="width:50%;padding-right:8px">/g)).toHaveLength(2);
    expect(html.match(/<td width="50%" valign="top" style="width:50%;padding-left:8px">/g)).toHaveLength(2);
    expect(html).toMatch(/<tr><td style="padding:0 0 16px 0"><table [^>]*><tr><td width="50%" valign="top" style="width:50%;padding-right:8px">/);
    expect(html).toContain(".ksv{font-size:20px!important;line-height:24px!important}");
    expect(text).toContain("Page views: 1,595\nTickets sold: 64\nOrder conversion: 8.7%\nChecked in: 45");
    expect(text).not.toContain("View full report");
    expect(visible(a5(null).html)).toContain("– Order conversion");
  });

  it("the payout step says when the money arrives, in the dashboard's words (Latte's timing placeholder, confirmed)", () => {
    const { html, text } = a5();
    const line =
      "Ticket revenue, minus fees, is paid to your account. We send your share about 2 days after your event ends. Stripe then pays your bank, usually in 1–3 business days.";
    expect(DELAYED_PAYOUTS_COPY).toBe(line.slice(line.indexOf("We send")));
    expect(html).toContain(`;letter-spacing:-0.105px;overflow-wrap:break-word;word-wrap:break-word">${line}</p>`);
    expect(text).toContain(`01 Your payout\n   ${line}\n   Payout details: ${SITE}/dashboard/payouts`);
    expect(`${html}${text}`).not.toMatch(/to be confirmed|\[payout/i);
  });
});

describe("B1 after a meeting (a template for the team; not sent automatically)", () => {
  it("what you get, how to sign up, then Apply as an organiser; the fee from lib/fees.ts", () => {
    const { html, text } = b1();
    inOrder(visible(html), [
      "Great to meet you",
      "Let’s bring Here & Now to Sheltüh. Here’s how to get started.",
      "Hi Sam,",
      "What you get",
      "Everything we talked about.",
      `${describeBookingFeeShort()} per paid ticket, and free events are free.`,
      "How to sign up",
      "Set up on any device in about five minutes.",
      "Sign up with sam@example.com so we can match you",
      "Apply as an organiser",
      "Speak soon, Kome, Sheltüh",
      "You’re getting this email because you met with the Sheltüh team.",
    ]);
    expect(describeBookingFeeShort()).toBe("6% + A$0.50");
    expect(html).toContain(`href="${SITE}/organisers/apply"`);
    expect(text).toContain(`Apply as an organiser: ${SITE}/organisers/apply`);
  });

  it("step 01 sends people to /organisers to select Apply (the final frame's copy), in the HTML and the text", () => {
    const { html, text } = b1();
    const line = "Go to sheltuh.test/organisers and select Apply. Sign in with Google, Apple or your email.";
    expect(visible(html)).toContain(`01 On a computer ${line}`);
    expect(text).toContain(`01 On a computer\n   ${line}`);
    expect(`${html}${text}`).not.toContain("sheltuh.test/organisers/apply.");
  });

  it("the hero: the 2:1 photo on top (absolute https URL, 504 wide, decorative), then the eyebrow and the Bold 24/29 heading", () => {
    const { html, inlineImages } = b1();
    expect(html).toContain(
      `<tr><td style="padding:16px 16px 0 16px"><img src="${SITE}${ORGANISER_MEETING_HERO_PATH}" width="504" alt="" style="display:block;border:0;width:100%;max-width:100%;height:auto;border-radius:16px"></td></tr>` +
        `<tr><td style="padding:24px 24px 32px 24px"><p style="margin:0;font-family:'IBM Plex Mono','Courier New',monospace;font-size:12px;line-height:16px;font-weight:400;color:#ff4800">Great to meet you</p>` +
        `<h1 class="khh" style="margin:0;padding-top:16px;font-family:'Instrument Sans',Arial,Helvetica,sans-serif;font-size:24px;line-height:29px;font-weight:700;color:#ffffff;letter-spacing:-0.18px;`,
    );
    expect(ORGANISER_MEETING_HERO_PATH).toBe("/email/organiser/meeting-hero.jpg");
    // Hosted, not attached: the attachments are still only the wordmark.
    expect((inlineImages ?? []).map((i) => i.cid)).toEqual(["sheltuh-wordmark@sheltuh.com.au"]);
    // A local http dev server's preview shows it too, off its own origin, as the other hosted images.
    const dev = buildOrganiserMeetingEmail({ to: "sam@example.com", firstName: "Sam", eventName: "X", teamMemberName: "Kome", siteUrl: "http://localhost:3000" });
    expect(dev.html).toContain(`<img src="http://localhost:3000${ORGANISER_MEETING_HERO_PATH}" width="504" alt=""`);
  });

  it("the photo ships in public/ as a 1008 x 504 JPEG (2x the 504 x 252 it's shown at)", () => {
    const file = readFileSync(path.join(process.cwd(), "public", ORGANISER_MEETING_HERO_PATH));
    expect([file[0], file[1]]).toEqual([0xff, 0xd8]);
    // The baseline frame (SOF0) holds height then width.
    const sof = file.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof).toBeGreaterThan(0);
    expect([file.readUInt16BE(sof + 5), file.readUInt16BE(sof + 7)]).toEqual([504, 1008]);
  });

  it("the step lists: a mono 12 muted eyebrow, the Bold 20/1.2 heading, then the cards, 16px apart", () => {
    const { html } = b1();
    expect(html).toContain(
      `<tr><td style="padding:0 0 16px 0"><p style="margin:0;font-family:'IBM Plex Mono','Courier New',monospace;font-size:12px;line-height:16px;font-weight:400;color:${KIT.muted}">What you get</p></td></tr>` +
        `<tr><td style="padding:0 0 16px 0"><p style="margin:0;font-family:'Instrument Sans',Arial,Helvetica,sans-serif;font-size:20px;line-height:24px;font-weight:700;color:${KIT.black};letter-spacing:-0.15px;overflow-wrap:break-word;word-wrap:break-word">Everything we talked about.</p></td></tr>` +
        `<tr><td style="padding:0 0 16px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${KIT.cream}"`,
    );
  });
});

describe("the member welcome (Figma 578:12753 / 578:12811, 1125)", () => {
  it("cream page, the eyebrow and heading, the lead, three numbered steps, the two buttons, the footer", () => {
    const { html, subject } = buildMemberWelcomeEmail({ to: "fan@example.com", siteUrl: SITE });
    expect(subject).toBe("Welcome to Sheltüh — find your people");
    expect(html).toContain(`<body bgcolor="${KIT.cream}"`);
    inOrder(visible(html), [
      "Welcome",
      "Welcome to Sheltüh.",
      "You’re in. Here’s how to make the most of it.",
      "01 Find events near you",
      "02 Follow organisers",
      "03 Bring friends",
      "Discover events",
      "View order",
      "Need a hand?",
      "You’re getting this email because you created a Sheltüh account.",
    ]);
  });
});

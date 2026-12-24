import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeBookingFee, describeBookingFeeShort } from "@/lib/fees";
import { DELAYED_PAYOUTS_COPY } from "@/lib/payouts-copy";
import { EMAIL_DISPLAY } from "@/lib/server/email-display";
import { KIT } from "@/lib/server/email-kit";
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
 * The organiser emails (A1 to A5, B1) and the member welcome on the Front page
 * system: subjects and preview text from Latte's triggers table, the label, one
 * Bootzy headline (a hosted PNG) over the bold summary, d1's numbered rows, the
 * one big orange call to action and the quiet footer.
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
const a5 = (conversion: number | null = 0.0871, checkedIn = 45) =>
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
      checkedIn,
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
  ] as const)("%s: the white page, one Bootzy headline (a PNG) over the summary, d1's numbered rows, the wordmark inline, the one big orange button", (_name, build) => {
    const { html, inlineImages } = build();
    expect(html).toContain(`<body bgcolor="${KIT.white}"`);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`<h1 style="margin:0"><img class="kdi kd\\d+" src="${SITE}/email/display/[a-z-]+\\.png"`));
    // The rows (d1's welcome): a 1.5px black rule over each, the number in IBM Plex Mono Medium 28/32 orange
    // (large text), the title Bold 19/26, the description 17/26 grey-600.
    const numbers = [...html.matchAll(/border-top:1\.5px solid #000000;font-family:'IBM Plex Mono','Courier New',monospace;font-size:28px;line-height:32px;font-weight:500;color:#ff4800">(\d\d)<\/td>/g)];
    expect(numbers.length).toBeGreaterThanOrEqual(3);
    expect(numbers[0][1]).toBe("01");
    expect(html).toContain("font-size:19px;line-height:26px;font-weight:700;color:#000000");
    expect(html).toContain(`font-size:17px;line-height:26px;font-weight:400;color:${KIT.muted}`);
    expect(html.split(WORDMARK)).toHaveLength(3);
    expect((inlineImages ?? []).map((i) => i.cid)).toEqual(["sheltuh-wordmark@sheltuh.com.au"]);
    expect(html).toContain('href="mailto:support@sheltuh.com.au"');
    expect(html).not.toMatch(/Pty Ltd|\bABN\s/);
    // One orange call to action: 56px (18px label, 14.5px padding, a 1.5px border), black label, radius 8, no arrow.
    expect(html.match(/<a class="kbp"/g)).toHaveLength(1);
    expect(html).toMatch(/bgcolor="#ff4800" style="background-color:#ff4800;border:1\.5px solid #ff4800;border-radius:8px;[^"]*"><a class="kbp" href="[^"]+" style="display:block;padding:14\.5px 32px;[^"]*font-size:18px;line-height:24px;font-weight:600;color:#000000/);
    expect(html).not.toContain("/email/icons/arrow-right-black.png");
    expect(html).not.toContain("&rarr;");
  });
});

describe("A1 application received (the pending welcome)", () => {
  it("reads as the frame, top to bottom", () => {
    const { html, text } = a1();
    inOrder(visible(html), [
      "Application received",
      "We’ll be in touch soon.",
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
      "You’re getting this email because you applied to organise on Sheltüh.",
    ]);
    expect(html).toContain(`alt="${EMAIL_DISPLAY.thanksForApplying.alt}"`);
    expect(text).toContain("Thanks for applying.\nWe’ll be in touch soon.");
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
      "Bring your people together.",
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
  ] as const)("%s: the photo full bleed under the header (600 wide, decorative, hosted), then the label", (_name, build, eyebrow) => {
    const { html, inlineImages } = build();
    inOrder(html, [
      `<img class="kim" src="${SITE}${ORGANISER_MEETING_HERO_PATH}" width="600" alt="" style="display:block;border:0;width:100%;max-width:600px;height:auto;`,
      `>${eyebrow}</p>`,
    ]);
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
      "Then you’re ready to publish.",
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

  it("has no photo (A3 to A5 have none): the label, the headline PNG (40/38 on a phone) and the summary", () => {
    const { html } = a3();
    expect(html).not.toContain(ORGANISER_MEETING_HERO_PATH);
    // The two wordmarks and the headline are its only images.
    expect(html.match(/<img /g)).toHaveLength(3);
    const d = EMAIL_DISPLAY.fewThings;
    expect(html).toContain(`<h1 style="margin:0"><img class="kdi kd${d.width}" src="${SITE}${d.path}" width="${d.width}" height="${d.height}" alt="A few things to know."`);
    const phone = html.match(/@media only screen and \(max-width:620px\)\{([\s\S]*?)\n\}/)![1];
    expect(phone).toContain(`.kd${d.width}{width:${Math.round((d.width * 40) / 52)}px!important;height:auto!important}`);
  });

  it("the body: the greeting and the paragraphs 17/26, -0.085px", () => {
    const { html } = a3();
    const body = `font-size:17px;line-height:26px;font-weight:400;color:${KIT.black};letter-spacing:-0.085px;overflow-wrap:break-word;word-wrap:break-word">`;
    expect(html).toContain(`${body}Hey there,</p>`);
    expect(html).toContain(`${body}Here’s how listing, pricing, refunds and attendee privacy work on Sheltüh.</p>`);
  });

  it("the step rows' links stay underlined under the description, Medium 15/22, black", () => {
    const { html } = a3();
    expect(html).toContain(
      `font-size:15px;line-height:22px;font-weight:500;color:${KIT.black};padding-top:8px"><a href="${SITE}/terms" style="color:${KIT.black};text-decoration:underline;text-underline-offset:3px">Terms</a></p>`,
    );
  });

  it("the sign-off 17/26, two lines; support's address is in the footer (and Need help? in the plain text)", () => {
    const { html, text } = a3();
    expect(html).toContain(`font-size:17px;line-height:26px;font-weight:400;color:${KIT.black};letter-spacing:-0.085px;overflow-wrap:break-word;word-wrap:break-word">Here’s to bringing people together,<br>The Sheltüh team</p>`);
    expect(html).toContain('href="mailto:support@sheltuh.com.au"');
    expect(text).toContain("Need help? support@sheltuh.com.au");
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
    // The tiles (d1's cream panel): radius 12, padding 24, two to a line (stacked on a phone), the value Bold 26/32
    // over its mono label (12, capitals, grey-600).
    expect(html).toContain(`bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:12px;border-collapse:separate"><tr><td class="kt" style="padding:24px">`);
    expect(html).toContain(
      `font-size:26px;line-height:32px;font-weight:700;color:${KIT.black};letter-spacing:-0.39px">1,595</p><p style="margin:0;font-family:'IBM Plex Mono','Courier New',monospace;font-size:12px;`,
    );
    expect(html.match(/<td class="ks" width="50%" valign="top" style="width:50%;padding:0 12px 0 0">/g)).toHaveLength(2);
    expect(html.match(/<td class="ks ksg" width="50%" valign="top" style="width:50%;padding:0 0 0 12px">/g)).toHaveLength(2);
    expect(text).toContain("Page views: 1,595\nTickets sold: 64\nOrder conversion: 8.7%\nChecked in: 45");
    expect(text).not.toContain("View full report");
    expect(visible(a5(null).html)).toContain("– Order conversion");
  });

  it("nothing scanned at the door is Not scanned, never 0 checked in", () => {
    const { html, text } = a5(0.0871, 0);
    expect(visible(html)).toContain("– Not scanned");
    expect(text).not.toContain("Checked in");
  });

  it("the payout step says when the money arrives, in the dashboard's words (Latte's timing placeholder, confirmed)", () => {
    const { html, text } = a5();
    const line =
      "Ticket revenue, minus fees, is paid to your account. We send your share about 2 days after your event ends. Stripe then pays your bank, usually in 1–3 business days.";
    expect(DELAYED_PAYOUTS_COPY).toBe(line.slice(line.indexOf("We send")));
    expect(html).toContain(`;letter-spacing:-0.085px;overflow-wrap:break-word;word-wrap:break-word">${line}</p>`);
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

  it("the hero: the photo full bleed (absolute URL, 600 wide, decorative), then the label, the Bootzy headline and the summary", () => {
    const { html, inlineImages } = b1();
    inOrder(html, [
      `<img class="kim" src="${SITE}${ORGANISER_MEETING_HERO_PATH}" width="600" alt=""`,
      ">Great to meet you</p>",
      `alt="${EMAIL_DISPLAY.greatToMeetYou.alt}"`,
      ">Let’s bring Here &#38; Now to Sheltüh. Here’s how to get started.</p>",
    ]);
    expect(ORGANISER_MEETING_HERO_PATH).toBe("/email/organiser/meeting-hero.jpg");
    // Hosted, not attached: the attachments are still only the wordmark.
    expect((inlineImages ?? []).map((i) => i.cid)).toEqual(["sheltuh-wordmark@sheltuh.com.au"]);
    // A local http dev server's preview shows it too, off its own origin, as the other hosted images.
    const dev = buildOrganiserMeetingEmail({ to: "sam@example.com", firstName: "Sam", eventName: "X", teamMemberName: "Kome", siteUrl: "http://localhost:3000" });
    expect(dev.html).toContain(`<img class="kim" src="http://localhost:3000${ORGANISER_MEETING_HERO_PATH}" width="600" alt=""`);
  });

  it("the photo ships in public/ as a 1008 x 504 JPEG (2x the 504 x 252 it's shown at)", () => {
    const file = readFileSync(path.join(process.cwd(), "public", ORGANISER_MEETING_HERO_PATH));
    expect([file[0], file[1]]).toEqual([0xff, 0xd8]);
    // The baseline frame (SOF0) holds height then width.
    const sof = file.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof).toBeGreaterThan(0);
    expect([file.readUInt16BE(sof + 5), file.readUInt16BE(sof + 7)]).toEqual([504, 1008]);
  });

  it("the step lists: the mono label, the Bold 22/30 heading, then d1's rows", () => {
    const { html } = b1();
    inOrder(html, [
      `font-size:13px;line-height:20px;font-weight:500;color:${KIT.black};letter-spacing:0.08em;text-transform:uppercase;overflow-wrap:break-word;word-wrap:break-word;padding-bottom:12px">What you get</p>`,
      `font-size:22px;line-height:30px;font-weight:700;color:${KIT.black};letter-spacing:-0.22px;padding-bottom:16px;overflow-wrap:break-word;word-wrap:break-word">Everything we talked about.</p>`,
      `border-top:1.5px solid #000000;font-family:'IBM Plex Mono'`,
    ]);
  });
});

describe("the member welcome (d1's welcome, with Pass it on's band)", () => {
  it("the band, the label, Find your place. Find your people., the heading, the lead, three rows, one button, the footer", () => {
    const { html, text, subject } = buildMemberWelcomeEmail({ to: "fan@example.com", siteUrl: SITE });
    expect(subject).toBe("Welcome to Sheltüh — find your people");
    expect(html).toContain(`<body bgcolor="${KIT.white}"`);
    inOrder(html, [
      `src="${SITE}/email/display/band-come-as-u-are.png" width="600" height="${EMAIL_DISPLAY.bandComeAsUAre.height}" alt="Come as you are."`,
      ">Welcome</p>",
      'alt="Find your place. Find your people."',
    ]);
    inOrder(visible(html), [
      "Welcome to Sheltüh.",
      "You’re in. Here’s how to make the most of it.",
      "01 Find events near you",
      "02 Follow hosts",
      "03 Bring friends",
      "Discover events",
      "You’re getting this email because you created a Sheltüh account.",
    ]);
    // A new member has no order: no "View order", and hosts, not organisers.
    expect(`${html}${text}`).not.toContain("View order");
    expect(`${html}${text}`).not.toContain("Follow organisers");
    expect(text).toContain(`Discover events: ${SITE}/events`);
  });
});

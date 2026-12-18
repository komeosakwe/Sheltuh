import { describe, expect, it } from "vitest";
import { buildTicketEmail } from "@/lib/server/ticket-email";
import { KIT } from "@/lib/server/email-kit";
import { eventPublicLink, inviteText, tellAFriendHtml, tellAFriendLinks } from "@/lib/server/share-email";
import type { EventRecord, OrderRecord } from "@/lib/server/types";

const LINK = "https://sheltuh.com.au/events/neon-static";

describe("Tell a friend (lib/server/share-email.ts)", () => {
  it("links the event's public page and writes a short invite", () => {
    expect(eventPublicLink("https://sheltuh.com.au/", "neon static")).toBe("https://sheltuh.com.au/events/neon%20static");
    expect(inviteText("Neon Static", "Saturday 7 November", LINK)).toBe(
      `I've got tickets to Neon Static (Saturday 7 November). Come with me? ${LINK}`,
    );
  });

  it("opens WhatsApp, Messages and email with the invite filled in, and names no address", () => {
    const links = tellAFriendLinks("Paint & <Sip>", "Sat 6 Mar", LINK);
    expect(links.map((l) => l.label)).toEqual(["WhatsApp", "Messages", "Email"]);
    const invite = encodeURIComponent(inviteText("Paint & <Sip>", "Sat 6 Mar", LINK));
    expect(links[0].href).toBe(`https://wa.me/?text=${invite}`);
    expect(links[1].href).toBe(`sms:?&body=${invite}`);
    expect(links[2].href).toBe(`mailto:?subject=${encodeURIComponent("Come to Paint & <Sip>?")}&body=${invite}`);
    for (const l of links) expect(l.href).not.toContain("@");
  });

  it("escapes the HTML block, the Front page \"Going with friends?\" section (under a black rule) with an underlined link each", () => {
    const links = tellAFriendLinks("<b>x</b>", "Sat", LINK);
    const html = tellAFriendHtml(links);
    expect(html).toContain("Going with friends?</h2>");
    expect(html).toContain(`border-top:1.5px solid ${KIT.black}`);
    expect(html).not.toContain("<b>x</b>");
    for (const l of links) expect(html).toContain(`style="color:${KIT.black};text-decoration:underline;text-underline-offset:3px">${l.label}</a>`);
  });
});

describe("the ticket email's Tell a friend", () => {
  const order = {
    orderId: "ord_abc",
    buyerEmail: "fan@example.com",
    totalCents: 0,
    tickets: [{ ticketCode: "ABCD-EFGH", ticketTypeId: "ga", ticketTypeName: "GA" }],
  } as OrderRecord;
  const event = {
    slug: "paint-and-sip",
    title: "Paint & Sip",
    venueName: "Studio 5",
    suburb: "Fitzroy",
    startsAt: "2027-03-06T09:00:00.000Z",
    endsAt: "2027-03-06T11:00:00.000Z",
    status: "published",
  } as EventRecord;

  // The ticket email shows the same links under "Going with friends?", plus "Share page" (the event's public page).
  it("is in a published event's email, html and text, linking its page", () => {
    const email = buildTicketEmail(order, event, "https://sheltuh.com.au");
    expect(email.html).toContain("Going with friends?");
    expect(email.html).toContain(encodeURIComponent("https://sheltuh.com.au/events/paint-and-sip"));
    expect(email.html).toContain('<a href="https://sheltuh.com.au/events/paint-and-sip" style="color:#000000;text-decoration:underline;text-underline-offset:3px">Share page</a>');
    expect(email.text).toContain("GOING WITH FRIENDS?");
    expect(email.text).toContain("Share page: https://sheltuh.com.au/events/paint-and-sip");
  });

  it("isn't in an unlisted event's email (no public page to share)", () => {
    const email = buildTicketEmail(order, { ...event, status: "draft" } as EventRecord, "https://sheltuh.com.au");
    expect(email.html).not.toContain("Going with friends?");
    expect(email.text).not.toContain("GOING WITH FRIENDS?");
  });
});

describe("the reminder and sharing", () => {
  it("the day-before reminder: no Tell a friend (sharing lives in the ticket email), but the calendar links", async () => {
    const { buildEventReminderEmail } = await import("@/lib/server/event-reminder-email");
    const email = buildEventReminderEmail({
      to: "fan@example.com",
      orderId: "22222222-2222-4222-8222-222222222222",
      siteUrl: "https://sheltuh.com.au",
      now: new Date("2027-03-05T21:00:00.000Z"),
      event: {
        slug: "paint-and-sip",
        title: "Paint & Sip",
        organiserName: "Studio Co",
        venueName: "Studio 5",
        suburb: "Fitzroy",
        startsAt: "2027-03-06T09:00:00.000Z",
        endsAt: "2027-03-06T11:00:00.000Z",
        timeZone: "Australia/Melbourne",
        status: "published",
      } as EventRecord,
    });
    expect(email.html).not.toContain("Tell a friend");
    expect(email.text).not.toContain("TELL A FRIEND");
    expect(email.text).toContain("https://sheltuh.com.au/events/paint-and-sip/calendar.ics");
  });
});

describe("reminderDaysAway (the event's own calendar)", () => {
  it("counts calendar days in the event's zone, not 24-hour blocks", async () => {
    const { reminderDaysAway, reminderDay } = await import("@/lib/server/event-reminder-email");
    const now = new Date("2026-11-05T21:00:00.000Z"); // 8 am Fri 6 Nov in Melbourne
    expect(reminderDaysAway("2026-11-06T08:00:00.000Z", now, "Australia/Melbourne")).toBe(0); // 7 pm Fri
    expect(reminderDaysAway("2026-11-06T14:00:00.000Z", now, "Australia/Melbourne")).toBe(1); // 1 am Sat
    expect(reminderDaysAway("2026-11-07T23:00:00.000Z", now, "Australia/Melbourne")).toBe(2); // 10 am Sun
    expect(reminderDay("2026-11-06T14:00:00.000Z", now, "Australia/Melbourne")).toBe("tomorrow");
    // Perth: 5 am Fri there now, and the 4 pm Fri start is the same day.
    expect(reminderDaysAway("2026-11-06T08:00:00.000Z", now, "Australia/Perth")).toBe(0);
  });
});

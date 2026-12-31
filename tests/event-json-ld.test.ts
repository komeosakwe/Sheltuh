import { describe, expect, it } from "vitest";
import { eventJsonLd, isoInZone, JSON_LD_DESCRIPTION_MAX, serialiseJsonLd, type JsonLdObject } from "@/lib/event-json-ld";
import { calculateBookingFeeCents } from "@/lib/fees";
import { formatTicketHeadline } from "@/lib/pricing";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The event page's structured data (schema.org Event as JSON-LD): what it
 * says, that its prices are the page's all-inclusive ones, and that event
 * text can't break out of the script element it's written into.
 */

const ORIGIN = "https://sheltuh.test";
/** Before the event below: tickets are still on offer. */
const BEFORE = Date.parse("2027-01-01T00:00:00Z");

function event(overrides: Partial<SheltuhEvent> = {}): SheltuhEvent {
  return {
    id: "evt-1",
    organiserId: "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11",
    slug: "neon-static",
    title: "Neon Static",
    description: "Four bands,\n\none warehouse.",
    category: "live-music",
    suburb: "Collingwood",
    venueName: "The Tote",
    venueAddress: "71 Johnston St",
    state: "VIC",
    timeZone: "Australia/Melbourne",
    // Sat 6 Mar 2027, 8:00 pm to 11:30 pm in Melbourne (AEDT, UTC+11).
    startsAt: "2027-03-06T09:00:00.000Z",
    endsAt: "2027-03-06T12:30:00.000Z",
    organiserName: "Static Collective",
    poster: { background: "#000000", foreground: "#ffffff", pattern: "grid" } as unknown as SheltuhEvent["poster"],
    imageUrl: "/api/events/evt-1/image?v=5",
    ticketTypes: [
      { id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
      { id: "vip", name: "VIP", priceCents: 5500, feePolicy: "organiser-absorbs", quantityAvailable: 20 },
      { id: "comp", name: "Community", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 },
    ],
    ticketingMode: "sheltuh",
    ...overrides,
  };
}

const build = (overrides: Partial<SheltuhEvent> = {}, now = BEFORE) => eventJsonLd(event(overrides), { origin: ORIGIN, now });

/** The text as a parser reads it back out of the page: the script element's content, parsed as JSON. */
const reparse = (data: JsonLdObject) => JSON.parse(serialiseJsonLd(data)) as JsonLdObject;

describe("eventJsonLd", () => {
  it("describes a published event: name, times with the zone's offset, place, image, organiser, offers", () => {
    expect(build()).toEqual({
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Neon Static",
      description: "Four bands, one warehouse.",
      url: "https://sheltuh.test/events/neon-static",
      startDate: "2027-03-06T20:00:00+11:00",
      endDate: "2027-03-06T23:30:00+11:00",
      eventStatus: "https://schema.org/EventScheduled",
      eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
      location: {
        "@type": "Place",
        name: "The Tote",
        address: {
          "@type": "PostalAddress",
          streetAddress: "71 Johnston St",
          addressLocality: "Collingwood",
          addressRegion: "VIC",
          addressCountry: "AU",
        },
      },
      image: ["https://sheltuh.test/api/events/evt-1/image?v=5"],
      organizer: {
        "@type": "Organization",
        name: "Static Collective",
        url: "https://sheltuh.test/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11",
      },
      offers: [
        { "@type": "Offer", name: "General admission", price: "32.30", priceCurrency: "AUD", availability: "https://schema.org/InStock", url: "https://sheltuh.test/events/neon-static" },
        { "@type": "Offer", name: "VIP", price: "55.00", priceCurrency: "AUD", availability: "https://schema.org/InStock", url: "https://sheltuh.test/events/neon-static" },
        { "@type": "Offer", name: "Community", price: "0.00", priceCurrency: "AUD", availability: "https://schema.org/InStock", url: "https://sheltuh.test/events/neon-static" },
      ],
    });
  });

  it("the organiser's url is their page's address (slug) when the event carries it", () => {
    expect(build({ organiserSlug: "static-collective" }).organizer).toMatchObject({ url: "https://sheltuh.test/organisers/static-collective" });
  });

  it("prices are what a buyer pays, booking fee included, exactly as the page's ticket rows say them", () => {
    const offers = build().offers as JsonLdObject[];
    const tickets = event().ticketTypes;
    // Buyer pays the fee: the face value plus lib/fees.ts's fee. Organiser absorbs it: the face value. Free: nothing.
    expect(offers[0].price).toBe(((3000 + calculateBookingFeeCents(3000)) / 100).toFixed(2));
    expect(offers[1].price).toBe("55.00");
    expect(offers[2].price).toBe("0.00");
    // The same amounts the page prints ("A$32.30 incl. booking fee", "A$55 incl. booking fee", "Free").
    expect(formatTicketHeadline(tickets[0])).toBe(`A$${offers[0].price} incl. booking fee`);
    expect(formatTicketHeadline(tickets[1])).toBe("A$55 incl. booking fee");
    expect(formatTicketHeadline(tickets[2])).toBe("Free");
  });

  it("sold out: a sold-out ticket type, or the whole event, says SoldOut and keeps its price", () => {
    const [ga, vip, comp] = event().ticketTypes;
    const some = build({ ticketTypes: [{ ...ga, soldOut: true, remaining: 0 }, vip, comp] }).offers as JsonLdObject[];
    expect(some.map((offer) => offer.availability)).toEqual([
      "https://schema.org/SoldOut",
      "https://schema.org/InStock",
      "https://schema.org/InStock",
    ]);
    const all = build({ soldOut: true, ticketTypes: [{ ...ga, soldOut: true }] }).offers as JsonLdObject[];
    expect(all).toEqual([expect.objectContaining({ price: "32.30", availability: "https://schema.org/SoldOut" })]);
  });

  it("a ticket type that isn't open yet isn't offered, and a group ticket's price is named as the group's", () => {
    const [ga] = event().ticketTypes;
    const offers = build({
      ticketTypes: [
        ga,
        { id: "late", name: "Final release", priceCents: 4000, feePolicy: "buyer-pays", quantityAvailable: 50, opensAfter: { ticketTypeId: "ga", name: "General admission" } },
        { id: "four", name: "Table", priceCents: 20000, feePolicy: "organiser-absorbs", quantityAvailable: 40, admits: 4 },
      ],
    }).offers as JsonLdObject[];
    expect(offers.map((offer) => offer.name)).toEqual(["General admission", "Table (for 4)"]);
    expect(offers[1].price).toBe("200.00");
  });

  it("no offers once the event has ended, or before it has ticket types", () => {
    expect(build({}, Date.parse("2027-03-06T12:30:00.000Z"))).not.toHaveProperty("offers");
    expect(build({}, Date.parse("2027-03-06T12:29:59.000Z"))).toHaveProperty("offers");
    expect(build({ ticketTypes: [] })).not.toHaveProperty("offers");
  });

  it("an outside ticket link: the organiser's own price or free entry, linked to the event page, never the other site", () => {
    const external = { ticketingMode: "external" as const, ticketTypes: [], externalTicketUrl: "https://tickets.example/neon" };
    expect(build({ ...external, externalPriceFromCents: 8900 }).offers).toEqual({
      "@type": "AggregateOffer",
      lowPrice: "89.00",
      priceCurrency: "AUD",
      availability: "https://schema.org/InStock",
      url: "https://sheltuh.test/events/neon-static",
    });
    expect(build({ ...external, externalFree: true }).offers).toEqual({
      "@type": "Offer",
      price: "0.00",
      priceCurrency: "AUD",
      availability: "https://schema.org/InStock",
      url: "https://sheltuh.test/events/neon-static",
    });
    expect(build(external).offers).toEqual({
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      url: "https://sheltuh.test/events/neon-static",
    });
    expect(JSON.stringify(build({ ...external, externalPriceFromCents: 8900 }))).not.toContain("tickets.example");
    // A link that can't be shown on the page isn't offered here either.
    expect(build({ ...external, externalTicketUrl: "http://tickets.example/neon" })).not.toHaveProperty("offers");
  });

  it("leaves out what the event doesn't have: an image, a venue name, a street address, an end, an organiser page", () => {
    const data = build({ imageUrl: undefined, venueName: " ", venueAddress: "", endsAt: undefined, organiserId: undefined });
    expect(data).not.toHaveProperty("image");
    expect(data).not.toHaveProperty("endDate");
    expect(data.location).toEqual({
      "@type": "Place",
      address: { "@type": "PostalAddress", addressLocality: "Collingwood", addressRegion: "VIC", addressCountry: "AU" },
    });
    expect((data.organizer as JsonLdObject).name).toBe("Static Collective");
  });

  it("lists the extra photos after the main one, and reads the place's state from the suburb when it names it", () => {
    const data = build({
      extraPhotos: [{ photoId: "p1", url: "/api/events/evt-1/photos/p1?v=2" }],
      suburb: "Richmond NSW",
      state: "NSW",
    });
    expect(data.image).toEqual([
      "https://sheltuh.test/api/events/evt-1/image?v=5",
      "https://sheltuh.test/api/events/evt-1/photos/p1?v=2",
    ]);
    expect((data.location as JsonLdObject).address).toMatchObject({ addressLocality: "Richmond", addressRegion: "NSW" });
  });

  it("a stored photo is its 1280 px copy (the original can be small), then the link-preview card when given", () => {
    const photo = "/api/events/96534f92-1b2c-4d5e-8f90-123456789abc/image?v=1798107770";
    const data = eventJsonLd(event({ imageUrl: photo }), { origin: ORIGIN, now: BEFORE, cardImage: "/events/neon-static/opengraph-image/abc123" });
    expect(data.image).toEqual([`${ORIGIN}${photo}&w=1280`, `${ORIGIN}/events/neon-static/opengraph-image/abc123`]);
    // No photo: the card alone.
    expect(eventJsonLd(event({ imageUrl: undefined }), { origin: ORIGIN, now: BEFORE, cardImage: "/events/neon-static/opengraph-image/abc123" }).image).toEqual([
      `${ORIGIN}/events/neon-static/opengraph-image/abc123`,
    ]);
  });

  it("performers are the line-up's names, each once; none without a line-up (never the organiser)", () => {
    const data = build({
      sections: [
        { type: "lineup", items: [{ name: "Mia Rose", detail: "Headliner" }, { name: "DJ Static" }] },
        { type: "custom", title: "Doors", body: "8 pm" },
        { type: "lineup", items: [{ name: "Mia Rose" }] },
      ],
    });
    expect(data.performer).toEqual([
      { "@type": "PerformingGroup", name: "Mia Rose" },
      { "@type": "PerformingGroup", name: "DJ Static" },
    ]);
    expect(build()).not.toHaveProperty("performer");
  });

  it("times are in the event's own zone, daylight saving included", () => {
    // Perth has no daylight saving (UTC+8); Adelaide in winter is UTC+9:30.
    expect(build({ timeZone: "Australia/Perth", state: "WA" }).startDate).toBe("2027-03-06T17:00:00+08:00");
    expect(build({ timeZone: "Australia/Adelaide", state: "SA", startsAt: "2027-07-01T10:00:00.000Z", endsAt: undefined }).startDate).toBe(
      "2027-07-01T19:30:00+09:30",
    );
    // No zone on the event: Melbourne's, in winter UTC+10.
    expect(build({ timeZone: undefined, startsAt: "2027-07-01T10:00:00.000Z", endsAt: undefined }).startDate).toBe("2027-07-01T20:00:00+10:00");
    expect(isoInZone("not a date", "Australia/Melbourne")).toBeNull();
  });

  it("without a configured origin its links stay paths, as the page's canonical does", () => {
    const data = eventJsonLd(event(), { origin: undefined, now: BEFORE });
    expect(data.url).toBe("/events/neon-static");
    expect(data.image).toEqual(["/api/events/evt-1/image?v=5"]);
  });

  it("the description is plain text: formatting markers gone, whitespace collapsed, a long one cut", () => {
    expect(build({ description: "**Doors** at *eight*, __sharp__.\r\n\r\nBring   ID." }).description).toBe("Doors at eight, sharp. Bring ID.");
    const long = build({ description: "word ".repeat(3000) }).description as string;
    expect(long.length).toBeLessThanOrEqual(JSON_LD_DESCRIPTION_MAX);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("serialiseJsonLd", () => {
  const hostile = build({
    title: '</script><script>alert("x")</script>',
    description: "<!-- <script> & </SCRIPT > \u2028 line \u2029 para",
    venueName: "A&B <img src=x onerror=alert(1)>",
    organiserName: "]]> </style>",
  });

  it("never writes a character that could end the script element or start markup", () => {
    const text = serialiseJsonLd(hostile);
    expect(text).not.toMatch(/[<>&\u2028\u2029]/);
    expect(text.toLowerCase()).not.toContain("</script");
    expect(text).not.toContain("<!--");
    expect(text).toContain("\\u003c/script\\u003e");
  });

  it("still parses to exactly the same data", () => {
    expect(reparse(hostile)).toEqual(hostile);
    expect(reparse(hostile).name).toBe('</script><script>alert("x")</script>');
    expect(reparse(build())).toEqual(build());
  });

  it("an HTML parser sees one script element holding all of it", () => {
    const html = `<script type="application/ld+json">${serialiseJsonLd(hostile)}</script>`;
    // What ends a script element's text is the first "</script" (any case) in it.
    expect(html.toLowerCase().indexOf("</script")).toBe(html.length - "</script>".length);
  });
});

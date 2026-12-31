import type { Metadata, ResolvingMetadata } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as artRoute from "@/app/art/page";
import * as eventsRoute from "@/app/events/page";
import * as freeRoute from "@/app/free/page";
import sitemap from "@/app/sitemap";
import { LISTING_PAGE_PATHS, LISTING_PAGES, listingPage } from "@/lib/listing-pages";
import { indexableListingPaths, listingHasEvents } from "@/lib/server/listing-pages";
import { SITEMAP_STATIC_PATHS } from "@/lib/sitemap";

/**
 * Live mode: an Australia page (lib/server/listing-pages.ts) is noindex, and out of the sitemap, while the read it
 * shows (the cached /events first page, upcoming only) has no events; indexed and listed once it has one. A read
 * that fails keeps it indexed. /events is always indexed. Demo mode: tests/ListingPage.test.tsx and
 * tests/seo-routes.test.ts.
 */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const readLiveEventsPage = vi.fn();
vi.mock("@/lib/server/events-page", () => ({
  readLiveEventsPage: (...args: unknown[]) => readLiveEventsPage(...args),
}));
// The sitemap's own database read (tests/server/event-page-render.test.ts covers it): no events or organisers here.
vi.mock("@/lib/server/sitemap", () => ({
  readSitemapEntries: async () => ({ events: [], organisers: [] }),
}));
vi.mock("@/lib/server/deps", () => ({ getDeps: () => ({ db: {} }) }));

const ORIGIN = "https://sheltuh.test";
const parent = Promise.resolve({}) as ResolvingMetadata;
const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) } as never;
type MetadataRoute = { generateMetadata: (props: never, parent: ResolvingMetadata) => Promise<Metadata> };

function item(eventId: string, category = "art") {
  return {
    organiserId: "org",
    eventId,
    slug: eventId,
    title: eventId,
    description: "d",
    category,
    venueName: "v",
    venueAddress: "a",
    suburb: "s",
    startsAt: "2099-12-01T09:00:00.000Z",
    endsAt: "2099-12-01T12:00:00.000Z",
    organiserName: "Org",
    ticketTypes: [],
  };
}
const page = (items: ReturnType<typeof item>[], nextCursor?: string) => ({ mode: "live", items, nextCursor, readAt: Date.now() });

beforeEach(() => {
  readLiveEventsPage.mockReset();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", ORIGIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("an Australia page's metadata (live)", () => {
  it("with upcoming events: indexed, on the page's own read (its filters, upcoming only)", async () => {
    readLiveEventsPage.mockResolvedValue(page([item("e1")]));
    const metadata = await (artRoute as MetadataRoute).generateMetadata(props, parent);
    expect(readLiveEventsPage).toHaveBeenCalledWith("art", "all", true);
    expect(metadata.robots).toBeUndefined();
    expect(metadata.title).toBe(listingPage("art").title);
    expect(metadata.alternates?.canonical).toBe(`${ORIGIN}/art`);
  });

  it("with no upcoming events ('No events yet'): noindex, its links still followed, its words and canonical kept", async () => {
    readLiveEventsPage.mockResolvedValue(page([]));
    const metadata = await (freeRoute as MetadataRoute).generateMetadata(props, parent);
    expect(readLiveEventsPage).toHaveBeenCalledWith("all", "free", true);
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.title).toBe(listingPage("free").title);
    expect(metadata.description).toBe(listingPage("free").description);
    expect(metadata.alternates?.canonical).toBe(`${ORIGIN}/free`);
  });

  it("a read that failed (no events shown yet, the browser loads them): still indexed", async () => {
    readLiveEventsPage.mockResolvedValue(null);
    expect((await (artRoute as MetadataRoute).generateMetadata(props, parent)).robots).toBeUndefined();
  });

  it("an empty first page with a further page counts as having events", () => {
    const art = listingPage("art");
    expect(listingHasEvents(art, { mode: "live", items: [], nextCursor: "c2", readAt: 0 })).toBe(true);
    expect(listingHasEvents(art, { mode: "live", items: [], readAt: 0 })).toBe(false);
    expect(listingHasEvents(art, undefined)).toBeUndefined();
  });

  it("/events is never noindex, even with no events", async () => {
    readLiveEventsPage.mockResolvedValue(page([]));
    const metadata = await (eventsRoute as MetadataRoute).generateMetadata(props, parent);
    expect(metadata.robots).toBeUndefined();
    expect(readLiveEventsPage).not.toHaveBeenCalled();
  });
});

describe("the sitemap's Australia pages (live)", () => {
  // Art and Free have upcoming events, Music's read failed, the rest are empty. Of the city pages (a city's read:
  // lib/server/city-pages.ts), only /sydney has the three events it needs to be listed.
  beforeEach(() => {
    readLiveEventsPage.mockImplementation(async (category: string, pricing: string, _upcoming: boolean, city?: string) => {
      if (city) return city === "sydney" && category === "all" && pricing === "all" ? page([item("s1"), item("s2"), item("s3")]) : page([]);
      if (category === "art") return page([item("e1")]);
      if (pricing === "free") return page([item("e2", "pop-up")]);
      if (category === "live-music") return null;
      return page([]);
    });
  });

  it("lists the pages with upcoming events (or an unreadable one), in their order, on the pages' own reads", async () => {
    expect(await indexableListingPaths()).toEqual(["/art", "/live-music", "/free"]);
    for (const p of LISTING_PAGES) expect(readLiveEventsPage).toHaveBeenCalledWith(p.category, p.pricing, true);
    expect(readLiveEventsPage).toHaveBeenCalledTimes(LISTING_PAGES.length);
  });

  it("/sitemap.xml leaves the empty ones out, and keeps /events", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toEqual([
      ...SITEMAP_STATIC_PATHS.map((path) => `${ORIGIN}${path}`),
      `${ORIGIN}/art`,
      `${ORIGIN}/live-music`,
      `${ORIGIN}/free`,
      `${ORIGIN}/sydney`,
    ]);
    expect(urls).toContain(`${ORIGIN}/events`);
    for (const empty of ["/fashion", "/pop-ups", "/third-spaces"]) expect(urls).not.toContain(`${ORIGIN}${empty}`);
    expect(LISTING_PAGE_PATHS).toHaveLength(6);
  });
});

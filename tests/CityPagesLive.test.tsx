// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ResolvingMetadata } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ListingPage from "@/components/events/ListingPage";
import sitemap from "@/app/sitemap";
import { cityBySlug, type City } from "@/lib/cities";
import { cityListings, cityPage } from "@/lib/city-pages";
import { LISTING_PAGE_PATHS, listingPage } from "@/lib/listing-pages";
import { cityPageMetadata, indexableCityPaths } from "@/lib/server/city-pages";
import { SITEMAP_STATIC_PATHS } from "@/lib/sitemap";

/**
 * A city page in live mode: its first screen is /events' server read for its filters and city, upcoming only
 * (lib/server/events-page.ts), the browser's own requests ("Load more", a filter change) ask for that city too,
 * and its indexing and sitemap listing are decided on that same read (lib/server/city-pages.ts).
 */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const listPublicEvents = vi.fn();
vi.mock("@/lib/api/public-events", () => ({
  listPublicEvents: (...args: unknown[]) => listPublicEvents(...args),
}));
const readLiveEventsPage = vi.fn();
vi.mock("@/lib/server/events-page", () => ({
  readLiveEventsPage: (...args: unknown[]) => readLiveEventsPage(...args),
}));
// The sitemap's own database read (tests/server/event-page-render.test.ts covers it): one event and one organiser.
vi.mock("@/lib/server/sitemap", () => ({
  readSitemapEntries: async () => ({ events: [{ key: "e1" }], organisers: [{ key: "org-page" }] }),
}));
vi.mock("@/lib/server/deps", () => ({ getDeps: () => ({ db: {} }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function item(eventId: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    organiserId: "org",
    eventId,
    slug: eventId,
    title,
    description: "d",
    category: "art",
    venueName: "v",
    venueAddress: "a",
    suburb: "s",
    startsAt: "2099-12-01T09:00:00.000Z",
    endsAt: "2099-12-01T12:00:00.000Z",
    organiserName: "Org",
    ticketTypes: [],
    city: "melbourne",
    ...extra,
  };
}
const firstPage = (items: ReturnType<typeof item>[], nextCursor?: string) => ({ mode: "live", items, nextCursor, readAt: Date.now() });

beforeEach(() => {
  listPublicEvents.mockReset();
  listPublicEvents.mockResolvedValue({ items: [], nextCursor: undefined });
  readLiveEventsPage.mockReset();
  readLiveEventsPage.mockResolvedValue(null);
});

const melbourne = cityBySlug("melbourne") as City;
const parent = Promise.resolve({}) as ResolvingMetadata;

describe("a city page (live)", () => {
  it("reads its category's first page in the city on the server, and the browser doesn't ask again", async () => {
    readLiveEventsPage.mockResolvedValue(firstPage([item("e1", "Brunswick Opening")]));
    render(await ListingPage({ page: listingPage("art"), city: melbourne }));
    expect(readLiveEventsPage).toHaveBeenCalledWith("art", "all", true, "melbourne");
    expect(screen.getByText("Brunswick Opening")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(listPublicEvents).not.toHaveBeenCalled();
  });

  it("without the server's copy, the browser asks the API for that city, upcoming only", async () => {
    render(await ListingPage({ page: listingPage("free"), city: melbourne }));
    expect(readLiveEventsPage).toHaveBeenCalledWith("all", "free", true, "melbourne");
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalled());
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ pricing: "free", upcoming: true, recent: false, city: "melbourne" });
  });

  it("Load more asks for the next page in the same city", async () => {
    readLiveEventsPage.mockResolvedValue(firstPage([item("e1", "First In Town")], "c2"));
    listPublicEvents.mockResolvedValue({ items: [item("e2", "Second In Town")], nextCursor: undefined });
    render(await ListingPage({ city: melbourne }));
    expect(readLiveEventsPage).toHaveBeenCalledWith("all", "all", true, "melbourne");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Second In Town")).toBeInTheDocument();
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ cursor: "c2", upcoming: true, recent: false, city: "melbourne" });
  });

  it("an Australia page never sends a city", async () => {
    render(await ListingPage({ page: listingPage("art") }));
    expect(readLiveEventsPage).toHaveBeenCalledWith("art", "all", true);
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalled());
    expect(listPublicEvents.mock.calls[0][0]).not.toHaveProperty("city");
  });
});

describe("a city page's indexing (live)", () => {
  const page = cityPage(melbourne, listingPage("art"));

  it("three upcoming events or more: indexed", async () => {
    readLiveEventsPage.mockResolvedValue(firstPage([item("e1", "A"), item("e2", "B"), item("e3", "C")]));
    expect((await cityPageMetadata(page, parent)).robots).toBeUndefined();
  });

  it("fewer (the dates of one event count once, and none before the city column exists): noindex, follow", async () => {
    const group = { id: "g1", title: "Run", dates: 3 };
    readLiveEventsPage.mockResolvedValue(
      firstPage([item("e1", "A", { group }), item("e2", "A", { group }), item("e3", "A", { group }), item("e4", "B")]),
    );
    expect((await cityPageMetadata(page, parent)).robots).toEqual({ index: false, follow: true });
    readLiveEventsPage.mockResolvedValue(firstPage([]));
    expect((await cityPageMetadata(page, parent)).robots).toEqual({ index: false, follow: true });
  });

  it("fewer cards on its first screen but a further page (a city's many recurring dates): indexed, and in the sitemap", async () => {
    const group = { id: "g1", title: "Run", dates: 30 };
    const dates = Array.from({ length: 20 }, (_, i) => item(`d${i}`, "Weekly", { group }));
    readLiveEventsPage.mockResolvedValue(firstPage(dates, "c2"));
    expect((await cityPageMetadata(page, parent)).robots).toBeUndefined();
    expect(await indexableCityPaths()).toEqual(cityListings().map((p) => p.path));
    // The same first screen with nothing after it: one event, noindex.
    readLiveEventsPage.mockResolvedValue(firstPage(dates));
    expect((await cityPageMetadata(page, parent)).robots).toEqual({ index: false, follow: true });
  });

  it("a read that fails keeps the page indexable, but out of the sitemap", async () => {
    readLiveEventsPage.mockResolvedValue(null);
    expect((await cityPageMetadata(page, parent)).robots).toBeUndefined();
    expect(await indexableCityPaths()).toEqual([]);
  });

  it("the sitemap's city pages: those whose read has three or more", async () => {
    readLiveEventsPage.mockImplementation(async (_category: string, _pricing: string, _upcoming: boolean, city: string) =>
      city === "melbourne" ? firstPage([item("e1", "A"), item("e2", "B"), item("e3", "C")]) : firstPage([item("e9", "Z")]),
    );
    expect(await indexableCityPaths()).toEqual(cityListings().filter((p) => p.city.slug === "melbourne").map((p) => p.path));
    expect(readLiveEventsPage).toHaveBeenCalledTimes(cityListings().length);
    for (const p of cityListings()) expect(readLiveEventsPage).toHaveBeenCalledWith(p.category, p.pricing, true, p.city.slug);
  });

  it("/sitemap.xml: the static pages, the Australia pages, the city pages with enough events, then events and organisers", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    // Australia's reads (no city) have one event each; Melbourne's every-event page and Perth's Free three; the
    // other city pages one.
    readLiveEventsPage.mockImplementation(async (category: string, pricing: string, _upcoming: boolean, city?: string) => {
      if (!city) return firstPage([item("a1", "A")]);
      const three = firstPage([item("e1", "A"), item("e2", "B"), item("e3", "C")]);
      if (city === "melbourne" && category === "all" && pricing === "all") return three;
      if (city === "perth" && pricing === "free") return three;
      return firstPage([item("e9", "Z")]);
    });
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toEqual(
      [...SITEMAP_STATIC_PATHS, ...LISTING_PAGE_PATHS, "/melbourne", "/perth/free", "/events/e1", "/organisers/org-page"].map(
        (path) => `https://sheltuh.test${path}`,
      ),
    );
  });
});

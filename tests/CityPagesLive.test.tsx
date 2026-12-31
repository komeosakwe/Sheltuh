// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ResolvingMetadata } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ListingPage from "@/components/events/ListingPage";
import { cityBySlug, type City } from "@/lib/cities";
import { CITY_PAGES, cityPage } from "@/lib/city-pages";
import { listingPage } from "@/lib/listing-pages";
import { cityPageMetadata, indexableCityPaths } from "@/lib/server/city-pages";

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

afterEach(cleanup);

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

  it("a read that fails keeps the page indexable, but out of the sitemap", async () => {
    readLiveEventsPage.mockResolvedValue(null);
    expect((await cityPageMetadata(page, parent)).robots).toBeUndefined();
    expect(await indexableCityPaths()).toEqual([]);
  });

  it("the sitemap's city pages: those whose read has three or more", async () => {
    readLiveEventsPage.mockImplementation(async (_category: string, _pricing: string, _upcoming: boolean, city: string) =>
      city === "melbourne" ? firstPage([item("e1", "A"), item("e2", "B"), item("e3", "C")]) : firstPage([item("e9", "Z")]),
    );
    expect(await indexableCityPaths()).toEqual(CITY_PAGES.filter((p) => p.city.slug === "melbourne").map((p) => p.path));
    expect(readLiveEventsPage).toHaveBeenCalledTimes(CITY_PAGES.length);
  });
});

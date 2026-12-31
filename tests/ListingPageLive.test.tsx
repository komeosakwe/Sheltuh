// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ListingPage from "@/components/events/ListingPage";
import { listingPage, type ListingSlug } from "@/lib/listing-pages";

/**
 * An Australia page in live mode: its first screen is /events' server read for its filters, upcoming only
 * (lib/server/events-page.ts), and the browser's own requests ("Load more", a filter change) ask for upcoming only too.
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

/** A published event as GET /api/events lists it. */
function item(eventId: string, title: string, category = "art") {
  return {
    organiserId: "org",
    eventId,
    slug: eventId,
    title,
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
beforeEach(() => {
  listPublicEvents.mockReset();
  listPublicEvents.mockResolvedValue({ items: [], nextCursor: undefined });
  readLiveEventsPage.mockReset();
  readLiveEventsPage.mockResolvedValue(null);
});

const renderPage = async (slug: ListingSlug) => render(await ListingPage({ page: listingPage(slug) }));

describe("an Australia page (live)", () => {
  it("reads the stored category's first page on the server, and the browser doesn't ask again", async () => {
    readLiveEventsPage.mockResolvedValue({
      mode: "live",
      items: [
        {
          organiserId: "org",
          eventId: "e1",
          slug: "e1",
          title: "Loud On The Server",
          description: "d",
          category: "live-music",
          venueName: "v",
          venueAddress: "a",
          suburb: "s",
          startsAt: "2099-12-01T09:00:00.000Z",
          endsAt: "2099-12-01T12:00:00.000Z",
          organiserName: "Org",
          ticketTypes: [],
        },
      ],
      readAt: Date.now(),
    });
    await renderPage("live-music");
    expect(readLiveEventsPage).toHaveBeenCalledWith("live-music", "all", true);
    expect(screen.getByText("Loud On The Server")).toBeInTheDocument();
    expect(screen.queryByLabelText("Category")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(listPublicEvents).not.toHaveBeenCalled();
  });

  it("without the server's copy, the browser asks the API for that category, upcoming only", async () => {
    await renderPage("third-spaces");
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalled());
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: "third-space", pricing: undefined, upcoming: true, recent: false });
  });

  it("/free reads the free events on the server, upcoming only, with no Price field", async () => {
    await renderPage("free");
    expect(readLiveEventsPage).toHaveBeenCalledWith("all", "free", true);
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalled());
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: undefined, pricing: "free", upcoming: true, recent: false });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByLabelText("Category")).toBeInTheDocument();
  });

  it("Load more asks for the next page upcoming only, as the server's first page was", async () => {
    readLiveEventsPage.mockResolvedValue({ mode: "live", items: [item("e1", "First Upcoming")], nextCursor: "c2", readAt: Date.now() });
    listPublicEvents.mockResolvedValue({ items: [item("e2", "Second Upcoming")], nextCursor: undefined });
    await renderPage("art");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Second Upcoming")).toBeInTheDocument();
    expect(listPublicEvents).toHaveBeenCalledTimes(1);
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: "art", cursor: "c2", upcoming: true, recent: false });
  });
});

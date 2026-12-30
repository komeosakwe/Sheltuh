// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventsPage from "@/app/events/page";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const listPublicEvents = vi.fn();
vi.mock("@/lib/api/public-events", () => ({
  listPublicEvents: (...args: unknown[]) => listPublicEvents(...args),
}));
// The page's server read (tests/server/events-page-render.test.ts covers it against a database): here, none
// (as when it fails), so the feed loads in the browser, unless a test gives it a page.
const readLiveEventsPage = vi.fn();
vi.mock("@/lib/server/events-page", () => ({
  readLiveEventsPage: (...args: unknown[]) => readLiveEventsPage(...args),
}));

afterEach(cleanup);
beforeEach(() => {
  listPublicEvents.mockReset();
  listPublicEvents.mockResolvedValue({ items: [], nextCursor: undefined });
  readLiveEventsPage.mockReset();
  readLiveEventsPage.mockResolvedValue(null);
});

async function renderPage(searchParams: Record<string, string | string[] | undefined>) {
  render(await EventsPage({ params: Promise.resolve({}), searchParams: Promise.resolve(searchParams) }));
  await waitFor(() => expect(listPublicEvents).toHaveBeenCalled());
}

describe("/events query params (live)", () => {
  it("sends the starting category and pricing to the API", async () => {
    await renderPage({ category: "third-space", pricing: "free" });
    expect(listPublicEvents).toHaveBeenCalledTimes(1);
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: "third-space", pricing: "free" });
    expect(screen.getByLabelText("Category")).toHaveValue("third-space");
  });

  it("sends no filters for unknown values or a plain /events", async () => {
    await renderPage({ category: "nightlife", pricing: "cheap" });
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: undefined, pricing: undefined });
    cleanup();
    listPublicEvents.mockClear();
    await renderPage({});
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: undefined, pricing: undefined });
  });

  it("reads its first page on the server with the starting filters, and the browser doesn't ask again", async () => {
    readLiveEventsPage.mockResolvedValue({
      mode: "live",
      items: [
        {
          organiserId: "org",
          eventId: "e1",
          slug: "e1",
          title: "From The Server",
          description: "d",
          category: "workshop",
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
    render(await EventsPage({ params: Promise.resolve({}), searchParams: Promise.resolve({ category: "third-space", pricing: "free" }) }));
    expect(readLiveEventsPage).toHaveBeenCalledWith("third-space", "free");
    expect(screen.getByText("From The Server")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listPublicEvents).not.toHaveBeenCalled();
  });
});

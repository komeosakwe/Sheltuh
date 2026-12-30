// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CategoryPage from "@/app/whats-on/[category]/page";

/** A category's page in live mode: its first screen is /events' server read for that category (lib/server/events-page.ts). */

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
beforeEach(() => {
  listPublicEvents.mockReset();
  listPublicEvents.mockResolvedValue({ items: [], nextCursor: undefined });
  readLiveEventsPage.mockReset();
  readLiveEventsPage.mockResolvedValue(null);
});

const props = (category: string) => ({ params: Promise.resolve({ category }), searchParams: Promise.resolve({}) });

describe("/whats-on/[category] (live)", () => {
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
    render(await CategoryPage(props("music")));
    expect(readLiveEventsPage).toHaveBeenCalledWith("live-music", "all");
    expect(screen.getByText("Loud On The Server")).toBeInTheDocument();
    expect(screen.queryByLabelText("Category")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(listPublicEvents).not.toHaveBeenCalled();
  });

  it("without the server's copy, the browser asks the API for that category", async () => {
    render(await CategoryPage(props("third-spaces")));
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalled());
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: "third-space", pricing: undefined });
  });
});

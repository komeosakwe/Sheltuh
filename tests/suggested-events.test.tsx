// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useOfferSuggestedEvents, useSuggestedEvents, type SuggestedEvents } from "@/lib/suggested-events";
import type { SheltuhEvent } from "@/lib/types";

/** The header's search reads the events the page offers (the home's), and nothing once the page has gone. */

afterEach(cleanup);

const NOW = new Date("2026-10-21T01:00:00.000Z");
const EVENT: SheltuhEvent = {
  id: "e1",
  slug: "e1",
  title: "Event one",
  description: "d",
  category: "art",
  suburb: "Fitzroy",
  venueName: "Venue",
  venueAddress: "1 St",
  startsAt: "2026-11-01T08:00:00.000Z",
  endsAt: "2026-11-01T11:00:00.000Z",
  organiserName: "Org",
  poster: { pattern: "rings", background: "#000000", primary: "#ffffff", secondary: "#ff4800" },
  ticketTypes: [],
};

function Reader() {
  const offered = useSuggestedEvents();
  return <output data-testid="offered">{offered ? offered.events.map((e) => e.title).join(",") : "none"}</output>;
}

function Offer({ events }: { events: SuggestedEvents | undefined }) {
  useOfferSuggestedEvents(events);
  return null;
}

describe("suggested events (the header search's, offered by the page)", () => {
  it("is nothing until a page offers some, then those, then nothing again once it unmounts", () => {
    const offered: SuggestedEvents = { events: [EVENT], now: NOW };
    const { rerender } = render(<Reader />);
    expect(screen.getByTestId("offered")).toHaveTextContent("none");
    rerender(
      <>
        <Reader />
        <Offer events={offered} />
      </>,
    );
    expect(screen.getByTestId("offered")).toHaveTextContent("Event one");
    rerender(<Reader />);
    expect(screen.getByTestId("offered")).toHaveTextContent("none");
  });

  it("withdraws the offer while the page has nothing ready (undefined)", () => {
    const { rerender } = render(
      <>
        <Reader />
        <Offer events={{ events: [EVENT], now: NOW }} />
      </>,
    );
    expect(screen.getByTestId("offered")).toHaveTextContent("Event one");
    rerender(
      <>
        <Reader />
        <Offer events={undefined} />
      </>,
    );
    expect(screen.getByTestId("offered")).toHaveTextContent("none");
  });
});

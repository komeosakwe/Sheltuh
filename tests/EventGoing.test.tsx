// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FeaturedCarousel from "@/components/home/FeaturedCarousel";
import SceneMapEventCard from "@/components/map/SceneMapEventCard";
import SceneEventRow from "@/components/SceneEventRow";
import SwipeScreen from "@/components/swipe/SwipeScreen";
import { getSampleGoing } from "@/lib/sample-going";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The going row on the surfaces that don't use the shared card (owner, 26 Dec 2026: every card): the home's banner,
 * /swipe, and Nearby's list rows and map card (both shapes), all by the cards' rules.
 */

let apiConfigured = true;
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return apiConfigured;
  },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = new Date("2026-10-21T01:00:00.000Z");

function event(overrides: Partial<SheltuhEvent> = {}): SheltuhEvent {
  return {
    id: "e",
    slug: "e",
    title: "Neon Static",
    description: "d",
    category: "live-music",
    suburb: "Northcote",
    venueName: "Northcote Theatre",
    venueAddress: "1 St",
    startsAt: "2026-11-15T08:00:00.000Z",
    endsAt: "2026-11-15T11:00:00.000Z",
    organiserName: "Org",
    poster: { pattern: "rings", background: "#000000", primary: "#ffffff", secondary: "#ff4800" },
    ticketTypes: [{ id: "t", name: "GA", priceCents: 6000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
    ...overrides,
  };
}

const card = (variant: "overlay" | "sheet") =>
  function MapCard(e: SheltuhEvent) {
    return <SceneMapEventCard event={e} detailsHref="/events/e" onDismiss={() => {}} variant={variant} className="relative" />;
  };
const SURFACES: [string, (e: SheltuhEvent) => ReactElement, boolean][] = [
  ["the home's banner", (e) => <FeaturedCarousel id="home-featured" title="Popular right now" events={[e]} now={NOW} />, true],
  ["/swipe", (e) => <SwipeScreen event={e} section="Coming up" position={1} total={1} now={NOW} />, true],
  ["a Nearby list row", (e) => <SceneEventRow event={e} selected={false} hasLocation onLocate={() => {}} detailsHref="/events/e" />, false],
  ["the map's card", card("overlay"), false],
  ["the map's phone sheet", card("sheet"), false],
];

beforeEach(() => {
  apiConfigured = true;
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each(SURFACES)("who's going on %s", (_name, show, onPhoto) => {
  const rows = (e: SheltuhEvent) => {
    const { container } = render(show(e));
    return Array.from(container.querySelectorAll<HTMLElement>("[data-card-going], [data-card-going-empty]"));
  };

  it("live: the server's count, read out, with a comma in a big one", () => {
    const [row, ...more] = rows(event({ goingCount: 1204 }));
    expect(more).toEqual([]);
    expect(row).toHaveTextContent(/^1,204 going$/);
    expect(row).not.toHaveAttribute("aria-hidden");
    expect(row.closest("a")).toBeNull();
  });

  it("live, no count: the squares and “Who’s going?”, hidden from screen readers; never muted over a photo", () => {
    const [row] = rows(event());
    expect(row).toHaveTextContent(/^Who’s going\?$/);
    expect(row).toHaveAttribute("aria-hidden", "true");
    expect(row.lastElementChild?.classList.contains("text-muted")).toBe(!onPhoto);
  });

  it("an event ticketed elsewhere shows its own count too", () => {
    const [row] = rows(event({ ticketingMode: "external", externalTicketUrl: "https://events.humanitix.com/x", ticketTypes: [], goingCount: 12 }));
    expect(row).toHaveTextContent(/^12 going$/);
  });

  it("no row when the host switched it off, or once it's over", () => {
    expect(rows(event({ goingCount: 12, whosGoingShown: false }))).toEqual([]);
    cleanup();
    expect(rows(event({ startsAt: "2026-10-19T08:00:00.000Z", endsAt: "2026-10-19T11:00:00.000Z" }))).toEqual([]);
  });

  it("demo: the sample's count", () => {
    apiConfigured = false;
    expect(rows(event())[0]).toHaveTextContent(`${getSampleGoing("e").count.toLocaleString("en-AU")} going`);
  });
});

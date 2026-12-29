// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventAnalytics from "@/components/analytics/EventAnalytics";
import type { EventAnalytics as Report, EventAttendance } from "@/lib/api/types";
import { eventReport, stubMatchMedia } from "./test-utils/analyticsFixtures";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/** The event report's door and waitlist: what they say when little or nothing was scanned (lib/door-scans.ts). */

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/events/evt-1/analytics",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: { organiserId: "org-1", status: "approved" }, error: null, refetch: vi.fn() }),
}));
const getEventAnalytics = vi.fn();
vi.mock("@/lib/api/analytics", () => ({
  getEventAnalytics: (...a: unknown[]) => getEventAnalytics(...a),
  getAdminEventAnalytics: vi.fn(),
  downloadAdminEventAnalyticsCsv: vi.fn(),
  downloadEventAnalyticsCsv: vi.fn(),
  listTrackingLinks: () => Promise.resolve({ items: [] }),
  createTrackingLink: vi.fn(),
  deleteTrackingLink: vi.fn(),
}));

const DAY = 24 * 60 * 60_000;
/** The fixture event ends at 2026-10-23T12:00Z. */
const ENDED = Date.parse("2026-10-23T12:00:00.000Z");

beforeEach(() => {
  stubMatchMedia();
  getEventAnalytics.mockReset();
  vi.spyOn(Date, "now").mockReturnValue(ENDED + DAY);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "matchMedia");
});

const at = (now: number) => vi.spyOn(Date, "now").mockReturnValue(now);

async function show(overrides: Partial<Report>) {
  getEventAnalytics.mockResolvedValue(eventReport(overrides));
  render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <Suspense fallback={null}>
        <EventAnalytics eventId="evt-1" />
      </Suspense>
    </FakeAuthProvider>,
  );
  await screen.findByRole("region", { name: "Over time" });
}

function attendance(...types: [name: string, checkedIn: number, ticketsSold: number][]): EventAttendance {
  return {
    checkedIn: types.reduce((n, t) => n + t[1], 0),
    ticketsSold: types.reduce((n, t) => n + t[2], 0),
    byTicketType: types.map(([name, checkedIn, ticketsSold]) => ({ ticketTypeId: name, name, checkedIn, ticketsSold })),
  };
}

const door = () => screen.getByRole("region", { name: "At the door" });
const waitlist = () => screen.getByRole("region", { name: "Waitlist" });

describe("At the door", () => {
  it("nothing scanned, event over: Not scanned, no 0 and no percentage", async () => {
    await show({ attendance: attendance(["General", 0, 120], ["VIP", 0, 20]) });
    expect(within(door()).getByText("Not scanned")).toBeInTheDocument();
    expect(
      within(door()).getByText("None of the 140 tickets sold were scanned at the door, so we can’t say how many people came."),
    ).toBeInTheDocument();
    expect(door()).not.toHaveTextContent("%");
    expect(within(door()).queryByRole("table")).toBeNull();
  });

  it("nothing scanned, more than a day before the event: not shown", async () => {
    at(Date.parse("2026-10-23T09:00:00.000Z") - DAY - 60_000);
    await show({ attendance: attendance(["General", 0, 48]), waitlistCount: 0 });
    expect(screen.queryByRole("region", { name: "At the door" })).toBeNull();
    // With the waitlist empty too, not even their empty row (it would leave a gap in the page).
    expect(document.querySelector("[data-attendance-waitlist]")).toBeNull();
  });

  it("nothing scanned days before, but someone on the waitlist: the row holds the waitlist alone", async () => {
    at(Date.parse("2026-10-23T09:00:00.000Z") - 3 * DAY);
    await show({ attendance: attendance(["General", 0, 48]), waitlistCount: 3 });
    expect(screen.queryByRole("region", { name: "At the door" })).toBeNull();
    expect(waitlist().closest("[data-attendance-waitlist]")).not.toBeNull();
  });

  it("nothing scanned, event still to come: Not scanned yet", async () => {
    at(ENDED - DAY);
    await show({ attendance: attendance(["General", 0, 140]) });
    expect(within(door()).getByText("Not scanned yet")).toBeInTheDocument();
    expect(within(door()).getByText("None of the 140 tickets sold have been scanned.")).toBeInTheDocument();
  });

  it("two years on, 0 may mean deleted: No record", async () => {
    at(ENDED + 800 * DAY);
    await show({ attendance: attendance(["General", 0, 140]) });
    expect(within(door()).getByText("No record")).toBeInTheDocument();
    expect(door()).not.toHaveTextContent("Not scanned");
  });

  it("one ticket sold and not scanned reads naturally", async () => {
    await show({ attendance: attendance(["General", 0, 1]) });
    expect(door()).toHaveTextContent("The 1 ticket sold wasn’t scanned at the door, so we can’t say how many people came.");
  });

  it("few scanned: the plain count, and that it may not be the turnout", async () => {
    await show({ attendance: attendance(["General", 2, 140]) });
    expect(within(door()).getByText("2 of 140 scanned")).toBeInTheDocument();
    expect(within(door()).getByText("Most tickets weren’t scanned, so this may not be the turnout.")).toBeInTheDocument();
    expect(door()).not.toHaveTextContent("%");
  });

  it("few scanned while it's on: the count so far", async () => {
    at(ENDED - 60_000);
    await show({ attendance: attendance(["General", 2, 140]) });
    expect(within(door()).getByText("2 of 140 scanned")).toBeInTheDocument();
    expect(within(door()).getByText("Anyone let in without a scan isn’t counted.")).toBeInTheDocument();
    expect(door()).not.toHaveTextContent("Most tickets weren’t scanned");
  });

  it("all scanned: 100%, with nothing left to explain", async () => {
    await show({ attendance: attendance(["General", 140, 140]) });
    expect(door()).toHaveTextContent("140of 140 tickets sold (100%)");
    expect(door()).not.toHaveTextContent("without a scan");
  });

  it("several ticket types, free ones too: scanned and sold for each", async () => {
    await show({ attendance: attendance(["General", 60, 100], ["Free list", 0, 40], ["VIP", 0, 0]) });
    expect(door()).toHaveTextContent("Anyone let in without a scan isn’t counted.");
    const table = within(door()).getByRole("table", { name: "Check-ins by ticket type, all time" });
    expect(within(table).getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual(["General10060", "Free list400", "VIP00"]);
  });

  it("one ticket type: no table repeating the count", async () => {
    await show({ attendance: attendance(["General", 60, 100]) });
    expect(within(door()).queryByRole("table")).toBeNull();
  });
});

describe("Waitlist", () => {
  it("says how many people are on it", async () => {
    await show({ waitlistCount: 12 });
    expect(within(waitlist()).getByText("12")).toBeInTheDocument();
    expect(waitlist()).toHaveTextContent("People who asked to hear if tickets free up. Counted now, whatever the dates above.");
  });

  it("empty: not shown, before or after the event", async () => {
    for (const now of [ENDED - DAY, ENDED + DAY, ENDED + 30 * DAY]) {
      at(now);
      await show({ waitlistCount: 0 });
      expect(screen.queryByRole("region", { name: "Waitlist" })).toBeNull();
      cleanup();
    }
  });

  it("isn't shown for an older response", async () => {
    await show({});
    expect(screen.queryByRole("region", { name: "Waitlist" })).toBeNull();
  });
});

describe("a partial refund", () => {
  it("is said in the open, not only under How these are worked out", async () => {
    await show({ partialRefunds: { orders: 1, refundedCents: 3230 } });
    const line = screen.getByText(/^Includes 1 partly refunded order/);
    expect(line).toHaveTextContent(
      "Includes 1 partly refunded order (A$32.30 returned to buyers). We share refunds between gross and fees, so net is an estimate. Partial refunds aren’t taken off on Payouts or in its yearly statement.",
    );
    expect(line.closest("details")).toBeNull();
  });

  it("says nothing with none, or from an older response", async () => {
    await show({ partialRefunds: { orders: 0, refundedCents: 0 } });
    expect(screen.queryByText(/partly refunded order/)).toBeNull();
    cleanup();
    await show({});
    expect(screen.queryByText(/partly refunded order/)).toBeNull();
  });
});

it("an external event has no door or waitlist here", async () => {
  await show({ event: { ...eventReport().event, ticketingMode: "external" }, attendance: null, waitlistCount: 0 });
  expect(screen.queryByRole("region", { name: "At the door" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Waitlist" })).toBeNull();
});

it("doesn't promise a breakdown by suburb", async () => {
  await show({});
  expect(document.body).not.toHaveTextContent(/coming later|suburb/i);
});

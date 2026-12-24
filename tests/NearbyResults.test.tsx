// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NearbyResults from "@/components/search/NearbyResults";
import * as location from "@/lib/location";
import type { LocationModule } from "@/lib/location-loader";
import { sampleEvents } from "@/lib/sample-events";

// The suburb table is loaded on demand: here the load is under the test's control.
const loadLocation = vi.fn<() => Promise<LocationModule>>();
vi.mock("@/lib/location-loader", () => ({
  loadLocation: () => loadLocation(),
  loadedLocation: () => null,
}));

const FITZROY = location.findLocality("Fitzroy");
if (!FITZROY) throw new Error("Fitzroy is not in the suburb table");
const events = sampleEvents.slice(0, 4);

beforeEach(() => loadLocation.mockReset());
afterEach(cleanup);

describe("NearbyResults — the suburb table loads on demand", () => {
  it("says it's sorting while the table loads, then shows the bands", async () => {
    let resolve: (module: LocationModule) => void = () => {};
    loadLocation.mockReturnValue(new Promise((done) => (resolve = done)));
    render(<NearbyResults events={events} origin={FITZROY} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sorting by distance from Fitzroy, VIC…");
    expect(screen.queryAllByRole("list")).toHaveLength(0);
    resolve(location);
    await screen.findByText(/Closest to Fitzroy, VIC first/);
    expect(document.querySelectorAll("[data-near-band]").length).toBeGreaterThan(0);
  });

  it("if it can't load: says so, still lists every event (soonest first), and Try again retries", async () => {
    loadLocation.mockRejectedValueOnce(new Error("chunk failed")).mockResolvedValueOnce(location);
    render(<NearbyResults events={events} origin={FITZROY} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t sort these by distance from Fitzroy, VIC, so they’re soonest first.");
    const list = screen.getByRole("list", { name: "Events" });
    expect(within(list).getAllByRole("heading", { level: 3 })).toHaveLength(events.length);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/Closest to Fitzroy, VIC first/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loadLocation).toHaveBeenCalledTimes(2);
  });
});

describe("NearbyResults — one card for the dates of the same event", () => {
  const date = (id: string, suburb: string, startsAt: string, soldOut = false) => ({
    ...events[0],
    id,
    slug: id,
    title: id,
    suburb,
    state: undefined,
    startsAt,
    endsAt: undefined,
    soldOut,
    group: { id: "g", moreDates: 2 },
  });
  const bands = () =>
    [...document.querySelectorAll("[data-near-band]")].map((band) => [
      band.getAttribute("data-near-band"),
      [...band.querySelectorAll("h3")].map((heading) => heading.textContent),
    ]);

  it("shows the nearest date, the soonest one in its band, and drops a band left empty", async () => {
    loadLocation.mockResolvedValue(location);
    const far = date("far", "Geelong", "2099-01-01T08:00:00.000Z");
    const nearLater = date("near-later", "Fitzroy", "2099-01-03T08:00:00.000Z");
    const near = date("near", "Fitzroy", "2099-01-02T08:00:00.000Z");
    render(<NearbyResults events={[far, near, nearLater]} origin={FITZROY} />);
    await screen.findByText(/Closest to Fitzroy, VIC first/);
    expect(bands()).toEqual([["here", ["near"]]]);
  });

  it("a sold-out date near here keeps the card rather than give way to one further off", async () => {
    loadLocation.mockResolvedValue(location);
    const near = date("near", "Fitzroy", "2099-01-02T08:00:00.000Z", true);
    const far = date("far", "Geelong", "2099-01-03T08:00:00.000Z");
    render(<NearbyResults events={[near, far]} origin={FITZROY} />);
    await screen.findByText(/Closest to Fitzroy, VIC first/);
    expect(bands()).toEqual([["here", ["near"]]]);
  });

  it("a sold-out date gives way to a later one in the same band", async () => {
    loadLocation.mockResolvedValue(location);
    const out = date("out", "Fitzroy", "2099-01-02T08:00:00.000Z", true);
    const open = date("open", "Fitzroy", "2099-01-03T08:00:00.000Z");
    render(<NearbyResults events={[out, open]} origin={FITZROY} />);
    await screen.findByText(/Closest to Fitzroy, VIC first/);
    expect(bands()).toEqual([["here", ["open"]]]);
  });
});

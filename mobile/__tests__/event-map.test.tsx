import { act, render, screen } from "@testing-library/react-native";
import { clusterEvents, START_REGION } from "~/fan/map/clusters";
import { EventMap, PIN_SETTLE_MS } from "~/fan/map/EventMap";
import { adaptPublicEvent } from "~/shared";
import { publicEvent } from "./fan-fixtures";

const pinned = (n: number, title: string, lat: number) => adaptPublicEvent(publicEvent(n, { title, location: { source: "manual_pin", pin: { lat, lng: 144.96 } } }));
const FIRST = clusterEvents([pinned(1, "Here & Now", -37.73)], START_REGION);
const MORE = clusterEvents([pinned(1, "Here & Now", -37.73), pinned(2, "Gallery Night", -37.8)], START_REGION);

describe("EventMap's pins on Android", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const map = (clusters: typeof FIRST, selectedId: string | null = null) => (
    <EventMap clusters={clusters} selectedId={selectedId} focus={null} reducedMotion showsUser={false} onRegion={jest.fn()} onPressCluster={jest.fn()} onPressMap={jest.fn()} assetUrl={() => undefined} />
  );
  const redrawing = () => screen.getAllByRole("button").map((pin) => pin.props.tracksViewChanges as boolean);
  const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

  it("are redrawn while their posters load, then stop; again when pins come or one's tapped", async () => {
    const view = await render(map(FIRST));
    expect(redrawing()).toEqual([true]);
    await wait(PIN_SETTLE_MS);
    expect(redrawing()).toEqual([false]);
    // The map moved, or the feed's next page came: the new pin's poster is still loading.
    await view.rerender(map(MORE));
    expect(redrawing()).toEqual([true, true]);
    await wait(PIN_SETTLE_MS);
    expect(redrawing()).toEqual([false, false]);
    // Tapped: that pin is a new marker, larger and edged in orange.
    await view.rerender(map(MORE, MORE[0]?.events[0]?.id ?? null));
    expect(redrawing()).toEqual([true, true]);
    await wait(PIN_SETTLE_MS);
    expect(redrawing()).toEqual([false, false]);
  });

  it("a change before they've settled starts the wait again", async () => {
    const view = await render(map(FIRST));
    await wait(PIN_SETTLE_MS - 500);
    await view.rerender(map(MORE));
    await wait(PIN_SETTLE_MS - 500);
    expect(redrawing()).toEqual([true, true]);
    await wait(500);
    expect(redrawing()).toEqual([false, false]);
  });
});

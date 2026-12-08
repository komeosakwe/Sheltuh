import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, OFFLINE_MESSAGE, type ApiClient } from "~/api/client";
import EventScreen from "~/app/(fan)/events/[slug]";
import { OPEN_FAILED_MESSAGE } from "~/fan/BuyBar";
import { eventCache } from "~/fan/event-cache";
import { adaptPublicEvent, type PublicEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { siteUrl } from "~/ui/legal";
import { eventId, fakeApi, publicEvent, ticket } from "./fan-fixtures";

const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

let mockApi: ApiClient & { calls: { path: string }[] };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);

/** Wed 11 Nov 2026, noon in Melbourne: before the fixture's Sat 14 Nov. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

/** The event page for `event`, opened with `params` (a tracking link's ?ref=, say). */
async function openEvent(event: PublicEvent | (() => unknown), params: Record<string, string> = {}) {
  mockParams = { slug: typeof event === "function" ? "here-and-now" : event.slug, ...params };
  mockApi = fakeApi(() => (typeof event === "function" ? event() : event));
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={dark}>
        <EventScreen />
      </PaletteScope>
    </SafeAreaProvider>,
  );
}

const buyButton = (name: RegExp | string = /^(Buy tickets|Choose seats|Free tickets)/) => screen.findByRole("button", { name });

describe("the event page (lite)", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    mockReplace.mockClear();
    openBrowser.mockClear();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("shows the event with its all-inclusive price, read with no token", async () => {
    await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }));
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    expect(screen.getByText("A$24.88")).toBeTruthy();
    expect(screen.getByText("Interconnect Studio")).toBeTruthy();
    expect(mockApi.calls[0]?.path).toBe("/events/slug/here-and-now");
  });

  it("Get tickets opens the web's ticket section in the in-app browser, then reads the event again", async () => {
    await openEvent(publicEvent(1, { slug: "here-and-now" }));
    await fireEvent.press(await buyButton("Buy tickets · From A$24.88"));
    expect(openBrowser).toHaveBeenCalledWith(siteUrl("/events/here-and-now#tickets"));
    expect(mockApi.calls.map((call) => call.path)).toEqual(["/events/slug/here-and-now", "/events/slug/here-and-now"]);
  });

  it("on Android (the browser's promise settles as it opens) reads again only when the app is back in front", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    await openEvent(publicEvent(1, { slug: "here-and-now" }));
    await fireEvent.press(await buyButton());
    expect(openBrowser).toHaveBeenCalledTimes(1);
    expect(mockApi.calls).toHaveLength(1);
  });

  it("passes on a well-formed tracking code, and drops one that isn't", async () => {
    await openEvent(publicEvent(1, { slug: "here-and-now" }), { ref: "ABC234" });
    await fireEvent.press(await buyButton());
    expect(openBrowser).toHaveBeenLastCalledWith(siteUrl("/events/here-and-now?ref=abc234#tickets"));

    eventCache.clear();
    await openEvent(publicEvent(1, { slug: "here-and-now" }), { ref: "../door" });
    await fireEvent.press(await buyButton());
    expect(openBrowser).toHaveBeenLastCalledWith(siteUrl("/events/here-and-now#tickets"));
  });

  it("opens the seat page for a seated event on sale", async () => {
    await openEvent(publicEvent(1, { slug: "here-and-now", seating: { version: 1 }, ticketTypes: [ticket({ seated: true })] }));
    await fireEvent.press(await buyButton(/^Choose seats/));
    expect(openBrowser).toHaveBeenCalledWith(siteUrl("/events/here-and-now/seats"));
  });

  it("passes a tracking code on to a seated event's seat page", async () => {
    await openEvent(publicEvent(1, { slug: "here-and-now", seating: { version: 1 }, ticketTypes: [ticket({ seated: true })] }), { ref: "abc234" });
    await fireEvent.press(await buyButton(/^Choose seats/));
    expect(openBrowser).toHaveBeenCalledWith(siteUrl("/events/here-and-now/seats?ref=abc234"));
  });

  it("opens a cached event offline with no refresh notice: the first read behind the copy is quiet", async () => {
    eventCache.seedFromList([adaptPublicEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }))], NOW - 60_000);
    await openEvent(() => {
      throw new ApiError(0, OFFLINE_MESSAGE);
    });
    expect(screen.getByRole("header", { name: "Here & Now" })).toBeTruthy();
    await act(async () => undefined);
    expect(mockApi.calls).toHaveLength(1);
    expect(screen.queryByLabelText("Couldn’t refresh. Pull down to try again.")).toBeNull();
    expect(screen.getByRole("header", { name: "Here & Now" })).toBeTruthy();
  });

  it("says Free tickets for a free event", async () => {
    await openEvent(publicEvent(1, { ticketTypes: [ticket({ priceCents: 0 })] }));
    expect(await buyButton("Free tickets")).toBeTruthy();
  });

  it("has no Get tickets and no price once the event has ended", async () => {
    jest.setSystemTime(Date.parse("2026-11-15T00:00:00.000Z"));
    await openEvent(publicEvent(1, { title: "Last week" }));
    expect(await screen.findByRole("header", { name: "Last week" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /tickets|seats/i })).toBeNull();
    expect(screen.queryByText(/A\$/)).toBeNull();
  });

  it("says tickets aren't on sale yet without ticket types", async () => {
    await openEvent(publicEvent(1, { title: "Soon", ticketTypes: [] }));
    expect(await screen.findByText("Tickets aren’t on sale yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /tickets/i })).toBeNull();
  });

  it("counts an external event's tap before opening its host's ticket site", async () => {
    const order: string[] = [];
    openBrowser.mockImplementationOnce(async () => {
      order.push("browser");
      return { type: WebBrowser.WebBrowserResultType.DISMISS };
    });
    const external = publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" });
    mockParams = { slug: external.slug };
    await openEvent(external);
    const request = mockApi.request;
    mockApi.request = async (path, options) => {
      if (path.endsWith("/outbound")) order.push("outbound");
      return request(path, options);
    };
    expect(await screen.findByText("Tickets are sold on the host’s site.")).toBeTruthy();
    await fireEvent.press(await buyButton("Buy tickets"));
    expect(openBrowser).toHaveBeenCalledWith("https://tickets.example/x");
    expect(order).toEqual(["outbound", "browser"]);
    expect(mockApi.calls.some((call) => call.path === `/events/${eventId(1)}/outbound`)).toBe(true);
  });

  it("has no Get tickets for an external event whose ticket link isn't https", async () => {
    await openEvent(publicEvent(1, { title: "Elsewhere", ticketingMode: "external", ticketTypes: [], externalTicketUrl: "http://tickets.example/x" }));
    expect(await screen.findByRole("header", { name: "Elsewhere" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /tickets/i })).toBeNull();
  });

  it("says so when checkout can't open", async () => {
    openBrowser.mockRejectedValueOnce(new Error("no browser"));
    await openEvent(publicEvent(1));
    await fireEvent.press(await buyButton());
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(OPEN_FAILED_MESSAGE)).toBeTruthy();
  });

  it("says when the event isn't available, and goes back to Scene", async () => {
    await openEvent(() => {
      throw new ApiError(404, "Event not found.");
    });
    expect(await screen.findByRole("header", { name: "This event isn’t available" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Back to Scene" }));
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("says why it couldn't load, and Try again reads it", async () => {
    let fail = true;
    await openEvent(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return publicEvent(1, { slug: "here-and-now", title: "Here & Now" });
    });
    expect(await screen.findByRole("header", { name: "Couldn’t load this event" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
  });

  it("shows placeholders while it loads", async () => {
    await openEvent(() => new Promise(() => undefined));
    expect(screen.getByLabelText("Loading event").props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => undefined);
  });
});

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { isValidElement } from "react";
import { AccessibilityInfo, Alert, Animated, AppState, Platform, Share, StyleSheet, type AppStateStatus, type RefreshControlProps } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type ApiClient, type RequestOptions } from "~/api/client";
import { joinWhosGoing } from "~/api/going";
import { ownGoing } from "~/api/own-going";
import EventScreen from "~/app/(fan)/events/[slug]";
import HostScreen from "~/app/(fan)/organisers/[organiserId]";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { FollowTick } from "~/fan/FollowTick";
import { viewBeacons } from "~/fan/beacons";
import { OPEN_FAILED_MESSAGE } from "~/fan/BuyBar";
import { checkoutSelections } from "~/fan/checkout/checkout-store";
import { checkoutDraft, checkoutOpened } from "~/fan/checkout/checkout-draft";
import { SHEET_GONE_MS } from "~/fan/EventActionBar";
import { eventCache } from "~/fan/event-cache";
import { SHARE_FAILED_MESSAGE } from "~/fan/share";
import { LINK_FAILED_MESSAGE } from "~/fan/open-link";
import { WAITLIST_NOTE } from "~/fan/checkout/WaitlistAction";
import { CHOOSE_AT_CHECKOUT } from "~/fan/ticket-panel";
import { whenLine } from "~/fan/figma-labels";
import { trackingRefs } from "~/fan/tracking-refs";
import { FRESH_FOR_MS, saleChanged } from "~/fan/sale-changed";
import { TICKETS_IN_BASKETS } from "~/fan/tickets-held";
import { adaptPublicEvent, formatAud, FREE_TICKETS_LIMIT_TEXT, getTicketBuyerTotalCents, REFUND_ACL_STATEMENT, type GoingSummary, type PublicEvent, type PublicOrganiserProfile } from "~/shared";
import { brand, dark, fanLook, figma, motion, radius, type FanLook } from "~/theme/tokens";
import { siteUrl } from "~/ui/legal";
import { calendarUrl } from "~/fan/checkout/done-share";
import { peopleStore } from "~/fan/people/people-store";
import { eventId, fakeApi, HOST_ID, publicEvent, ticket, type Call } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
/** The page's focus callback (useFocusEffect): run as the page mounts, and again by a test, as a return to it. */
const mockFocus: { current: (() => void) | null } = { current: null };
/** Every screen part listening for focus (the page, and the Who's going sheet). */
const mockFocusEffects = new Set<() => void>();
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: mockReplace, canGoBack: () => true }),
    useLocalSearchParams: () => mockParams,
    useNavigation: () => ({ getState: () => undefined }),
    useFocusEffect: (effect: () => void) => {
      mockFocusEffects.add(effect);
      mockFocus.current = () => mockFocusEffects.forEach((run) => run());
      useEffect(() => effect(), [effect]);
    },
  };
});
jest.mock("expo-crypto", () => ({ ...jest.requireActual("expo-crypto"), randomUUID: () => "a-new-id" }));
jest.mock("expo-web-browser", () => ({
  openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })),
  WebBrowserResultType: { DISMISS: "dismiss" },
}));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));

let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));
let mockApi: ApiClient & { calls: Call[] };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);

/** Wed 11 Nov 2026, noon in Melbourne: before the fixture's Sat 14 Nov. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

const OPEN_GOING: GoingSummary = { count: 113, closed: false, countHidden: false };

interface Answers {
  /** The event, or a function (throw to fail; never resolve to stay loading). */
  event: PublicEvent | (() => unknown);
  going?: GoingSummary | ((path: string) => unknown);
  /** The account's own going (GET, PUT, DELETE …/going/me): the answer for a method. */
  mine?: (method: string) => unknown;
  /** The ticketless "I'm going" (GET, PUT, DELETE …/interested/me); none: the route isn't there (an older server). */
  interest?: (method: string) => unknown;
  /** Making the account's profile (PUT /profiles/me): its answer, or throw to refuse. */
  profile?: () => unknown;
  /** The host's upcoming events (GET /organisers/{id}/profile), or a function that throws. */
  hostEvents?: PublicEvent[] | (() => never);
  /** A page of the category's upcoming events (GET /events, for Similar nearby), or a function (throw to fail). */
  similar?: PublicEvent[] | ((path: string) => { items: PublicEvent[]; nextCursor?: string });
}

function route({ event, going = OPEN_GOING, mine, interest, profile, hostEvents = [], similar = [] }: Answers) {
  return (path: string, options: RequestOptions = {}) => {
    if (path === "/profiles/me" && options.method === "PUT") return profile ? profile() : {};
    if (path.endsWith("/interested/me")) {
      if (!interest) throw new ApiError(404, "Not found.");
      return interest(options.method ?? "GET");
    }
    if (path.endsWith("/going/me") || path.endsWith("/external-going/me")) {
      if (!mine) throw new ApiError(404, "Not found.");
      return mine(options.method ?? "GET");
    }
    // A signed-in account's own reads and its Save.
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path === `/organisers/${HOST_ID}/profile`) {
      return { organiserId: HOST_ID, displayName: "Here & Now Collective", description: "", categories: [], socialLinks: {}, memberSince: "2026-03", upcomingEvents: typeof hostEvents === "function" ? hostEvents() : hostEvents, recentEvents: [] };
    }
    if (path === `/organisers/${HOST_ID}/follow`) return { following: options.method === "POST" };
    if (path.endsWith("/favourite")) return { favourited: options.method === "PUT" };
    if (path.startsWith("/events?")) return typeof similar === "function" ? similar(path) : { items: similar };
    if (path.startsWith("/events/slug/")) return typeof event === "function" ? event() : event;
    // A minute after the account's own change, the count is read past the CDN's copy (?changed=).
    if (/\/(external-)?going(\?changed=\d+)?$/.test(path)) return typeof going === "function" ? going(path) : going;
    if (path.endsWith("/view") || path.endsWith("/outbound")) return undefined;
    throw new Error(`unexpected ${path}`);
  };
}

/** The account the page is shown to (signed out unless a test signs in). */
let auth: AuthContextValue = fakeAuth(SIGNED_OUT);

/** `screenElement` as the app shows it: safe areas, the dark palette and the account's Save and Follow. */
function shown(screenElement: React.ReactElement) {
  return <FanProviders auth={auth}>{screenElement}</FanProviders>;
}

/** The event page for `event`, opened with `params` (a tracking link's ?ref=, say). */
async function openEvent(event: Answers["event"], params: Record<string, string> = {}, answers: Omit<Answers, "event"> = {}) {
  mockParams = { slug: typeof event === "function" ? "here-and-now" : event.slug, ...params };
  mockApi = fakeApi(route({ event, ...answers }));
  await render(shown(<EventScreen />));
}

/** The host's page, listing `events` as upcoming. */
async function openHostWith(events: PublicEvent[]) {
  const profile: PublicOrganiserProfile = {
    organiserId: HOST_ID,
    displayName: "Here & Now Collective",
    description: "",
    categories: [],
    socialLinks: {},
    memberSince: "2026-03",
    followerCount: null,
    eventCount: events.length,
    upcomingEvents: events,
    recentEvents: [],
  };
  mockParams = { organiserId: HOST_ID };
  mockApi = fakeApi((path) => {
    if (path === `/organisers/${HOST_ID}/profile`) return profile;
    throw new Error(`unexpected ${path}`);
  });
  await render(shown(<HostScreen />));
}

const paths = () => mockApi.calls.map((call) => call.path);

/** The event page's when line for `event` (App v8 E1: "Sat 14 Nov · 5pm – 9pm"). */
function pageWhen(event: PublicEvent): string {
  return whenLine(adaptPublicEvent(event), new Date(NOW));
}

/** The looks as shipped: a test that flips one (fanLook) gets them back after it. */
const LOOK: FanLook = { ...fanLook };
const buyButton = (name: RegExp | string) => screen.findByRole("button", { name });
/** The action bar's button (App v8 E1): it opens the Tickets sheet, or an external event's site. */
const ACTION = /^(Buy tickets|Free tickets|Join waitlist|Choose seats)/;
/** The Tickets sheet's buy panel (E3), opened from the action bar when it isn't open already. */
async function buyPanel() {
  if (!screen.queryByTestId("buy-panel")) await fireEvent.press(await screen.findByRole("button", { name: ACTION }));
  return within(await screen.findByTestId("buy-panel"));
}
/** Opens the Tickets sheet and presses its button: Checkout, or Choose seats. */
async function pressInSheet(name: RegExp | string = /^(Checkout|Choose seats)/) {
  const panel = await buyPanel();
  await fireEvent.press(panel.getByRole("button", { name }));
  // The next screen opens once the sheet has gone (iOS's onDismiss, which Jest's Modal never calls: the fallback).
  await act(async () => void jest.advanceTimersByTime(SHEET_GONE_MS));
}
/** The total line above Checkout is hidden from screen readers (the button's hint says it): seen, not read. */
const HIDDEN = { includeHiddenElements: true };

describe("the event page", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    viewBeacons.clear();
    trackingRefs.clear();
    checkoutSelections.clearAll();
    ownGoing.clearAll();
    auth = fakeAuth(SIGNED_OUT);
    mockReplace.mockClear();
    mockPush.mockClear();
    openBrowser.mockClear();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    Object.assign(fanLook, LOOK);
  });

  it("shows the event, read with no token", async () => {
    await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }));
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    expect(screen.getAllByText("Interconnect Studio").length).toBeGreaterThan(0);
    expect(mockApi.calls[0]?.path).toBe("/events/slug/here-and-now");
    expect(mockApi.calls.every((call) => call.options.auth === false)).toBe(true);
  });

  it("shows the type as a tag over the title, then when and where in mono, muted (App v8 E1)", async () => {
    await openEvent(publicEvent(1, { title: "Here & Now" }));
    await screen.findByRole("header", { name: "Here & Now" });
    expect(screen.getByText(`${pageWhen(publicEvent(1))} · Interconnect Studio`)).toHaveStyle({ color: dark.muted });
    expect(screen.getByText("Live music", { includeHiddenElements: true })).toBeTruthy();
  });

  describe("Hosted by", () => {
    it("names the host and opens their page", async () => {
      await openEvent(publicEvent(1, { organiserName: "Here & Now Collective" }));
      await fireEvent.press(await screen.findByRole("link", { name: "Hosted by Here & Now Collective" }));
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/organisers/[organiserId]", params: { organiserId: HOST_ID } });
    });

    it("draws the host's 32pt logo radius 8 (App v8), with only the name beside it, and the S Follow", async () => {
      await openEvent(publicEvent(1, { organiserName: "Here & Now Collective" }));
      const host = await screen.findByRole("link", { name: "Hosted by Here & Now Collective" });
      expect(screen.getByTestId("host-logo", { includeHiddenElements: true })).toHaveStyle({ width: 32, height: 32, borderRadius: radius.control });
      expect(within(host).getByText("Here & Now Collective")).toBeTruthy();
      expect(within(host).queryByText(/Coburg North/)).toBeNull();
      expect(screen.getByRole("button", { name: "Follow Here & Now Collective" })).toHaveStyle({ minHeight: 32 });
    });

    /**
     * What the phone lays out, told as it tells it: the words' own width (41.5) wherever nothing narrows them; inside the
     * box closing over them, no wider than the box is by then.
     */
    async function laidOut() {
      const box = StyleSheet.flatten(screen.getByTestId("follow-words", HIDDEN).props.style) as { width?: number };
      for (const text of screen.getAllByText(/^Follow$/, HIDDEN)) {
        let clipped = false;
        for (let node = text.parent; node; node = node.parent) if (node.props.testID === "follow-words") clipped = true;
        const width = clipped ? Math.min(41.5, box.width ?? 41.5) : 41.5;
        await fireEvent(text.parent!, "layout", { nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } });
      }
    }

    it("closes Follow down to a tick once it's pressed: named in full, 48 across, and pressing it again unfollows", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { organiserName: "Here & Now Collective" }));
      const words = () => StyleSheet.flatten(screen.getByTestId("follow-words", HIDDEN).props.style);
      const tick = () => StyleSheet.flatten(screen.getByTestId("follow-tick", HIDDEN).props.style);
      const follow = await screen.findByRole("button", { name: "Follow Here & Now Collective" });
      await laidOut();
      expect(words()).toMatchObject({ width: 42, opacity: 1 });
      expect(tick()).toMatchObject({ width: 0, opacity: 0 });

      await fireEvent.press(follow);
      const following = await screen.findByRole("button", { name: "Following Here & Now Collective" });
      expect(following).toHaveProp("accessibilityHint", "Unfollows");
      expect(screen.queryByText("Following")).toBeNull();
      await waitFor(() => expect(words()).toMatchObject({ width: 0, opacity: 0 }));
      expect(tick()).toMatchObject({ width: 16, opacity: 1 });
      // The box has closed over the shown words, which narrows them to nothing.
      await laidOut();
      expect(StyleSheet.flatten(screen.getByTestId("follow-box").props.style)).toMatchObject({ minWidth: 48, minHeight: 32 });
      expect(following).toHaveProp("hitSlop", { top: 8, bottom: 8 });

      await fireEvent.press(following);
      expect(await screen.findByRole("button", { name: "Follow Here & Now Collective" })).toBeTruthy();
      await waitFor(() => expect(words()).toMatchObject({ width: 42, opacity: 1 }));
      expect(mockApi.calls.filter((call) => call.path.endsWith("/follow")).map((call) => call.options.method)).toEqual(["POST", "DELETE"]);
      // And again.
      await fireEvent.press(screen.getByRole("button", { name: "Follow Here & Now Collective" }));
      await waitFor(() => expect(words()).toMatchObject({ width: 0, opacity: 0 }));
      await laidOut();
      await fireEvent.press(await screen.findByRole("button", { name: "Following Here & Now Collective" }));
      await waitFor(() => expect(words()).toMatchObject({ width: 42, opacity: 1 }));
    });

    it("opened already following, unfollowing brings the words back at their full width", async () => {
      const pressed = jest.fn();
      const tickButton = (following: boolean) => (
        <FollowTick following={following} words="Follow" size="s" accessibilityLabel="Follow button" pending={false} onPress={pressed} />
      );
      await render(tickButton(true));
      const words = () => StyleSheet.flatten(screen.getByTestId("follow-words", HIDDEN).props.style);
      expect(words()).toMatchObject({ width: 0, opacity: 0 });
      await laidOut();
      await screen.rerender(tickButton(false));
      // Reanimated's Jest mock reads its shared values as it renders, so one more shows where they ended.
      await screen.rerender(tickButton(false));
      expect(words()).toMatchObject({ width: 42, opacity: 1 });
    });

    it("draws it round the earlier Figma's way (thumbShape round)", async () => {
      fanLook.thumbShape = "round";
      await openEvent(publicEvent(1, { organiserName: "Here & Now Collective" }));
      await screen.findByRole("link", { name: "Hosted by Here & Now Collective" });
      expect(screen.getByTestId("host-logo", { includeHiddenElements: true })).toHaveStyle({ borderRadius: 16 });
    });

    it("isn't there without a host id", async () => {
      await openEvent(publicEvent(1, { title: "No host", organiserId: "" }));
      await screen.findByRole("header", { name: "No host" });
      expect(screen.queryByRole("link", { name: /^Hosted by/ })).toBeNull();
    });
  });

  describe("the going count", () => {
    it("shows the public count for a Sheltüh-ticketed event", async () => {
      await openEvent(publicEvent(1));
      expect(await screen.findByText("113 going")).toBeTruthy();
      expect(paths()).toContain(`/events/${eventId(1)}/going`);
    });

    it("reads the external count for an event sold elsewhere", async () => {
      await openEvent(
        publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }),
        {},
        { going: { count: 12, closed: false, countHidden: false } },
      );
      expect(await screen.findByText("12 going")).toBeTruthy();
      expect(paths()).toContain(`/events/${eventId(1)}/external-going`);
      expect(paths()).not.toContain(`/events/${eventId(1)}/going`);
    });

    it("shows the count beside the brand tiles (no faces: the public count has none), in white, and still asks", async () => {
      await openEvent(publicEvent(1, { title: "Busy" }));
      const row = await screen.findByTestId("going-count");
      expect(within(row).getByText("113 going", { includeHiddenElements: true })).toHaveStyle({ color: dark.foreground });
      expect(within(row).getByTestId("going-tiles", { includeHiddenElements: true })).toBeTruthy();
      expect(screen.getByRole("button", { name: "113 going. Are you going too?" })).toBe(row);
    });

    it.each([
      ["withheld below 3 (none, one and two look the same)", { count: 0, closed: false, countHidden: true }],
      ["closed (the host switched Who’s going off)", { count: 0, closed: true, countHidden: false }],
    ])("no count when %s: the brand tiles and “Who’s going?”, never a number or “first”, and the row still asks", async (_, going) => {
      await openEvent(publicEvent(1, { title: "Quiet" }), {}, { going });
      await screen.findByRole("header", { name: "Quiet" });
      await act(async () => undefined);
      expect(paths()).toContain(`/events/${eventId(1)}/going`);
      expect(screen.queryByText(/ going$/, { includeHiddenElements: true })).toBeNull();
      expect(screen.queryByText(/first/i, { includeHiddenElements: true })).toBeNull();
      const empty = screen.getByTestId("going-empty", { includeHiddenElements: true });
      expect(within(empty).getByText("Who’s going?", { includeHiddenElements: true })).toHaveStyle({ color: dark.muted });
      // Three brand tiles: the Ü on signal orange, cream, the two dots on white. Never a face.
      const tiles = within(empty).getByTestId("going-tiles", { includeHiddenElements: true });
      expect(tiles.children).toHaveLength(3);
      expect(within(empty).getByTestId("going-tile-u", { includeHiddenElements: true })).toHaveStyle({ backgroundColor: brand.signal });
      expect(within(empty).getByTestId("going-tile-cream", { includeHiddenElements: true })).toHaveStyle({ backgroundColor: "#fffae7" });
      expect(within(empty).getByTestId("going-tile-dots", { includeHiddenElements: true })).toHaveStyle({ backgroundColor: "#ffffff" });
      // A button: a tap asks "Are you going too?" (signed out, sign-in first), and that's what a screen reader says.
      expect(screen.getByRole("button", { name: "Who’s going? Are you going too?" })).toBe(empty);
    });

    it("withheld below 3 with this account going: “You’re going” beside the tiles", async () => {
      auth = fakeAuth(SIGNED_IN);
      const EXTERNAL = { ticketingMode: "external" as const, ticketTypes: [], externalTicketUrl: "https://tickets.example/x" };
      await openEvent(publicEvent(1, { title: "Here & Now", ...EXTERNAL }), {}, { going: { count: 0, closed: false, countHidden: true }, mine: () => ({ going: true, open: true }) });
      await screen.findByRole("button", { name: "Going to Here & Now" });
      const row = screen.getByRole("button", { name: "You’re going. Are you going too?" });
      expect(within(row).getByText("You’re going", { includeHiddenElements: true })).toHaveStyle({ color: dark.foreground });
      expect(within(row).getByTestId("going-tiles", { includeHiddenElements: true })).toBeTruthy();
    });

    it("shows nothing when the count can't be read", async () => {
      const going = () => {
        throw new ApiError(0, OFFLINE_MESSAGE);
      };
      await openEvent(publicEvent(1, { title: "Quiet" }), {}, { going });
      await screen.findByRole("header", { name: "Quiet" });
      await act(async () => undefined);
      expect(screen.queryByText(/ going$/)).toBeNull();
      expect(screen.queryByText(OFFLINE_MESSAGE)).toBeNull();
    });
  });

  /** About's More: the rest of the text, and Good to know. */
  const openMore = async () => fireEvent.press(await screen.findByRole("button", { name: "More about this event" }));

  describe("About", () => {
    it("shows the host's formatting, with only https links, opening in the in-app browser", async () => {
      await openEvent(publicEvent(1, { description: "A **phone-free** night.\n\nMore at https://example.com/more. Old: http://example.com/old" }));
      expect(await screen.findByRole("header", { name: "About" })).toBeTruthy();
      // Four lines, and the rest behind More.
      expect(screen.queryByRole("link", { name: "https://example.com/more" })).toBeNull();
      await openMore();
      expect(screen.getByText("phone-free").props.style).toEqual(expect.objectContaining({ fontFamily: "InstrumentSans-Bold" }));
      await fireEvent.press(screen.getByRole("link", { name: "https://example.com/more" }));
      expect(openBrowser).toHaveBeenCalledWith("https://example.com/more");
      expect(screen.queryByRole("link", { name: /^http:/ })).toBeNull();
      expect(screen.getByText(/Old: http:\/\/example\.com\/old$/)).toBeTruthy();
    });

    it("says so at once when a link won't open, every time", async () => {
      openBrowser.mockRejectedValueOnce(new Error("no browser")).mockRejectedValueOnce(new Error("no browser"));
      await openEvent(publicEvent(1, { description: "More at https://example.com/more." }));
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      await fireEvent.press(await screen.findByRole("link", { name: "https://example.com/more" }));
      expect(await screen.findByText(LINK_FAILED_MESSAGE)).toBeTruthy();
      expect(announce).toHaveBeenCalledWith(LINK_FAILED_MESSAGE);
      await fireEvent.press(screen.getByRole("link", { name: "https://example.com/more" }));
      await act(async () => undefined);
      expect(announce.mock.calls.filter(([message]) => message === LINK_FAILED_MESSAGE)).toHaveLength(2);
    });

    it("isn't there without a description", async () => {
      await openEvent(publicEvent(1, { title: "Quiet", description: "  " }));
      await screen.findByRole("header", { name: "Quiet" });
      expect(screen.queryByRole("header", { name: "About" })).toBeNull();
    });
  });

  describe("Good to know", () => {
    it("shows the host's rows, the refund line and the consumer law statement", async () => {
      await openEvent(publicEvent(1, { beforeYouGo: [{ label: "Age", value: "18+ · bring photo ID" }], refundPolicy: "days_before", refundDays: 2 }));
      await openMore();
      expect(await screen.findByRole("header", { name: "Good to know" })).toBeTruthy();
      expect(screen.getByLabelText("Age: 18+ · bring photo ID")).toBeTruthy();
      expect(screen.getByLabelText(/^Refunds: Refunds available until .* \(2 days before the event\)\.$/)).toBeTruthy();
      expect(screen.getByText(REFUND_ACL_STATEMENT)).toBeTruthy();
    });

    it("says no refunds for change of mind by default", async () => {
      await openEvent(publicEvent(1));
      await openMore();
      expect(await screen.findByLabelText("Refunds: No refunds for change of mind.")).toBeTruthy();
    });

    it("has no refund row for a free event, and no section without rows", async () => {
      await openEvent(publicEvent(1, { title: "Free night", ticketTypes: [ticket({ priceCents: 0 })] }));
      await screen.findByRole("header", { name: "Free night" });
      expect(screen.queryByRole("button", { name: "More about this event" })).toBeNull();
      expect(screen.queryByRole("header", { name: "Good to know" })).toBeNull();
      expect(screen.queryByText(REFUND_ACL_STATEMENT)).toBeNull();
    });
  });

  describe("Tickets", () => {
    it("has no tickets list on the page: the action bar shows the all-inclusive price and opens the Tickets sheet", async () => {
      await openEvent(
        publicEvent(1, {
          title: "Here & Now",
          ticketTypes: [
            ticket({ id: "a", name: "Early", priceCents: 2300, remaining: 3 }),
            ticket({ id: "b", name: "Door", priceCents: 3000, soldOut: true }),
            ticket({ id: "c", name: "Second release", priceCents: 2800, opensAfter: { ticketTypeId: "a", name: "Early" } }),
          ],
        }),
      );
      await screen.findByRole("header", { name: "Here & Now" });
      expect(screen.queryByTestId("buy-panel")).toBeNull();
      // From the cheapest, all in (ACL), and said to include the fee.
      expect(screen.getByText("A$24.88")).toBeTruthy();
      expect(screen.getByText("incl. booking fee")).toBeTruthy();
      expect(screen.queryByText(/\+ A\$/)).toBeNull();
      const open = screen.getByRole("button", { name: ACTION });
      expect(open).toHaveProp("accessibilityHint", "Opens the ticket options");

      const panel = await buyPanel();
      expect(screen.getByRole("header", { name: "Tickets" })).toBeTruthy();
      expect(screen.getByText(`Here & Now · ${pageWhen(publicEvent(1))}`)).toBeTruthy();
      expect(panel.getByLabelText("Early, A$24.88, Only 3 left.")).toBeTruthy();
      expect(panel.getByLabelText("Door, A$32.30, Sold out")).toBeTruthy();
      expect(panel.getByLabelText("Second release, A$30.18, Opens after Early")).toBeTruthy();
    });

    it("says what a group tier's price buys, as the web does", async () => {
      const group = ticket({ id: "g", name: "Group of 4", priceCents: 8000, admits: 4, quantityAvailable: 40 });
      await openEvent(publicEvent(1, { ticketTypes: [group] }));
      const [adapted] = adaptPublicEvent(publicEvent(1, { ticketTypes: [group] })).ticketTypes;
      if (!adapted) throw new Error("expected a ticket type");
      const total = formatAud(getTicketBuyerTotalCents(adapted));
      const panel = await buyPanel();
      expect(panel.getByLabelText(`Group of 4, ${total} for 4, Admits 4`)).toBeTruthy();
    });

    it("says how few are left and the per-booking limit when both bite", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Early", priceCents: 2300, remaining: 9 })] }));
      expect((await buyPanel()).getByLabelText("Early, A$24.88, Only 9 left. Up to 8 per booking.")).toBeTruthy();
    });

    it("says a free event is free in the action bar, with no booking fee line", async () => {
      await openEvent(publicEvent(1, { title: "Free night", ticketTypes: [ticket({ priceCents: 0 })] }));
      await screen.findByRole("header", { name: "Free night" });
      expect(screen.getByText("Free")).toBeTruthy();
      expect(screen.queryByText("incl. booking fee")).toBeNull();
    });

    it("says tickets aren't on sale yet without ticket types, with no button", async () => {
      await openEvent(publicEvent(1, { title: "Soon", ticketTypes: [] }));
      expect(await screen.findByText("Tickets aren’t on sale yet.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /tickets/i })).toBeNull();
    });
  });

  describe("Location", () => {
    it("opens the location sheet from its card's map", async () => {
      await openEvent(publicEvent(1));
      await fireEvent.press(await screen.findByRole("button", { name: /^Map, Interconnect Studio/ }));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByRole("button", { name: "Copy address" })).toBeTruthy();
      expect(sheet.getByRole("button", { name: "Get directions" })).toBeTruthy();
    });

    it("isn't there when there's nothing to route to", async () => {
      await openEvent(publicEvent(1, { title: "Nowhere", venueName: "", venueAddress: "", suburb: "" }));
      await screen.findByRole("header", { name: "Nowhere" });
      expect(screen.queryByRole("header", { name: "Location" })).toBeNull();
    });
  });

  describe("Who’s going → “Are you going too?”", () => {
    const EXTERNAL = { ticketingMode: "external" as const, ticketTypes: [], externalTicketUrl: "https://tickets.example/x" };
    const prompt = async () => within(await screen.findByTestId("going-prompt"));

    it("signed in on an event sold elsewhere: the row asks, and I’m going says it", async () => {
      auth = fakeAuth(SIGNED_IN);
      let going = false;
      const mine = (method: string) => {
        if (method === "PUT") going = true;
        return { going, open: true };
      };
      await openEvent(publicEvent(1, { title: "Here & Now", ...EXTERNAL }), {}, { mine });
      await screen.findByRole("button", { name: "I’m going to Here & Now" });
      await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
      expect(await screen.findByRole("header", { name: "Are you going too?" })).toBeTruthy();
      const sheet = await prompt();
      expect(sheet.getByText("Say you’re going and you’ll add to the count.")).toBeTruthy();
      await fireEvent.press(sheet.getByRole("button", { name: "I’m going to Here & Now" }));
      expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
      expect(mockApi.calls.filter((call) => call.path === `/events/${eventId(1)}/external-going/me` && call.options.method === "PUT")).toHaveLength(1);
      expect(screen.queryByTestId("going-prompt")).toBeNull();
      // Going already: the row says so.
      await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
      expect(await screen.findByRole("header", { name: "You’re going" })).toBeTruthy();
    });

    it("your square arrives at the front of the row on the tap that makes you going (03 C), never as the page reads it", async () => {
      auth = fakeAuth(SIGNED_IN);
      let going = false;
      const mine = (method: string) => {
        if (method === "PUT") going = true;
        if (method === "DELETE") going = false;
        return { going, open: true };
      };
      const slides = jest.spyOn(Animated, "timing");
      try {
        await openEvent(publicEvent(1, { title: "Here & Now", ...EXTERNAL }), {}, { mine });
        await screen.findByRole("button", { name: "I’m going to Here & Now" });
        expect(screen.queryByTestId("going-tile-you", { includeHiddenElements: true })).toBeNull();
        const arrivals = () => slides.mock.calls.filter((call) => (call[1] as Animated.TimingAnimationConfig).duration === motion.base);
        await fireEvent.press(screen.getByRole("button", { name: "I’m going to Here & Now" }));
        expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
        expect(screen.getByTestId("going-tile-you", { includeHiddenElements: true })).toBeTruthy();
        // Your square in, and the tiles and words shifting back: the two values, once.
        expect(arrivals()).toHaveLength(2);
        // Undone: your square goes at once, nothing moves.
        await fireEvent.press(screen.getByRole("button", { name: "Going to Here & Now" }));
        expect(await screen.findByRole("button", { name: "I’m going to Here & Now" })).toBeTruthy();
        expect(screen.queryByTestId("going-tile-you", { includeHiddenElements: true })).toBeNull();
        expect(arrivals()).toHaveLength(2);
        // Opened again already going: the square is there, still.
        await screen.unmount();
        slides.mockClear();
        going = true;
        await openEvent(publicEvent(1, { title: "Here & Now", ...EXTERNAL }), {}, { mine });
        expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
        expect(screen.getByTestId("going-tile-you", { includeHiddenElements: true })).toBeTruthy();
        expect(arrivals()).toHaveLength(0);
      } finally {
        slides.mockRestore();
      }
    });

    it("on a Sheltüh-ticketed event without a ticket: leads to the tickets, never a ticketless going", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, { mine: () => ({ going: false, eligible: false, hasProfile: false }) });
      await screen.findByRole("header", { name: "Here & Now" });
      await act(async () => undefined);
      await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
      const sheet = await prompt();
      expect(sheet.getByText("Who’s going is for ticket holders. Get a ticket to join them.")).toBeTruthy();
      expect(sheet.queryByRole("button", { name: /I’m going/ })).toBeNull();
      await fireEvent.press(sheet.getByRole("button", { name: "Get tickets" }));
      expect(await screen.findByTestId("buy-panel")).toBeTruthy();
      expect(mockApi.calls.some((call) => call.path.endsWith("/going/me") && call.options.method === "PUT")).toBe(false);
    });

    describe("Add yourself, for a ticket holder with no Who’s going profile", () => {
      const made = () => mockApi.calls.filter((call) => call.path === "/profiles/me" && call.options.method === "PUT");
      const joined = () => mockApi.calls.filter((call) => call.path.endsWith("/going/me") && call.options.method === "PUT");
      async function openForm({ ticketName, profile, join }: { ticketName?: string; profile?: () => unknown; join?: () => unknown } = {}) {
        auth = fakeAuth(SIGNED_IN);
        let going = false;
        const mine = (method: string) => {
          if (method === "PUT") {
            join?.();
            going = true;
          }
          return { going, eligible: true, hasProfile: going, ...(going || !ticketName ? {} : { ticketName }) };
        };
        await openEvent(publicEvent(1, { title: "Here & Now" }), {}, { mine, profile });
        await screen.findByRole("header", { name: "Here & Now" });
        await act(async () => undefined);
        await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
        return prompt();
      }

      it("starts from the ticket's name, never ticks 18 or older, and adds them there and then", async () => {
        const sheet = await openForm({ ticketName: "Sam Lee" });
        expect(sheet.getByText("You’ve got a ticket. Add yourself so people can see you’ll be there.")).toBeTruthy();
        expect(sheet.getByLabelText("Display name").props.value).toBe("Sam Lee");
        expect(sheet.getByRole("checkbox", { name: "I’m 18 or older" }).props.accessibilityState).toMatchObject({ checked: false });
        expect(sheet.getByText(/We never show your email or ticket details\./)).toBeTruthy();
        await fireEvent.press(sheet.getByRole("button", { name: "Show me as going" }));
        expect(sheet.getByText("Confirm you’re 18 or older to be shown.")).toBeTruthy();
        expect(made()).toHaveLength(0);
        await fireEvent.press(sheet.getByRole("checkbox", { name: "I’m 18 or older" }));
        await fireEvent.changeText(sheet.getByLabelText("Display name"), "  Sam L.  ");
        await fireEvent.press(sheet.getByRole("button", { name: "Show me as going" }));
        await waitFor(() => expect(screen.queryByTestId("going-prompt")).toBeNull());
        expect(made().map((call) => call.options.body)).toEqual([{ displayName: "Sam L.", adultConfirmed: true }]);
        expect(joined()).toHaveLength(1);
        expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
      });

      it.each([
        ["no name on the ticket", undefined],
        ["a name too long to be a display name", "A".repeat(41)],
      ])("%s: left for them to type", async (_, ticketName) => {
        const sheet = await openForm({ ticketName });
        expect(sheet.getByLabelText("Display name").props.value).toBe("");
        await fireEvent.press(sheet.getByRole("button", { name: "Show me as going" }));
        expect(sheet.getByLabelText("Display name. Enter a display name.")).toBeTruthy();
        expect(made()).toHaveLength(0);
      });

      it("a refused name is said on the field, and a refusal of the join under it, with the form still there", async () => {
        let refuse = true;
        const sheet = await openForm({
          ticketName: "Sam Lee",
          profile: () => {
            if (refuse) throw new ApiError(400, "Check the form.", { displayName: "That name isn't allowed." });
            return {};
          },
          join: () => {
            throw new ApiError(403, "Your profile can't be shown on events right now.");
          },
        });
        await fireEvent.press(sheet.getByRole("checkbox", { name: "I’m 18 or older" }));
        await fireEvent.press(sheet.getByRole("button", { name: "Show me as going" }));
        expect(await sheet.findByLabelText("Display name. That name isn't allowed.")).toBeTruthy();
        expect(joined()).toHaveLength(0);
        refuse = false;
        await fireEvent.press(sheet.getByRole("button", { name: "Show me as going" }));
        expect(await sheet.findByText("Your profile can't be shown on events right now.")).toBeTruthy();
        expect(screen.getByTestId("add-yourself")).toBeTruthy();
      });
    });

    it("signed out (a session that ended here): the row asks to sign in first", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
      expect(await screen.findByRole("header", { name: "Sign in to say you’re going" })).toBeTruthy();
    });
  });

  describe("I’m going without a ticket (the ticketless interest, on a Sheltüh-ticketed event)", () => {
    const prompt = async () => within(await screen.findByTestId("going-prompt"));
    const calls = (suffix: string, method: string) => mockApi.calls.filter((call) => call.path === `/events/${eventId(1)}${suffix}` && call.options.method === method);
    const NO_TICKET = () => ({ going: false, eligible: false, hasProfile: false });
    /** The interest, held here: PUT says it, DELETE undoes it, or `fail` refuses the PUT. */
    function interest(fail?: () => never) {
      let interested = false;
      return (method: string) => {
        if (method === "PUT") {
          if (fail) fail();
          interested = true;
        }
        if (method === "DELETE") interested = false;
        return { interested, open: true };
      };
    }

    it("anyone signed in says I’m going from the sheet (PUT …/interested/me, never Who’s Going), and Undo takes it back", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, { going: { count: 0, closed: false, countHidden: true, interestedCount: null }, mine: NO_TICKET, interest: interest() });
      await screen.findByRole("button", { name: "I’m going to Here & Now" });
      await fireEvent.press(screen.getByRole("button", { name: "Who’s going? Are you going too?" }));
      const sheet = await prompt();
      expect(sheet.getByText("Say you’re going and you’ll add to the count. Only the number shows, never your name.")).toBeTruthy();
      expect(sheet.queryByRole("button", { name: "Get tickets" })).toBeNull();
      await fireEvent.press(sheet.getByRole("button", { name: "I’m going to Here & Now" }));
      expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
      expect(calls("/interested/me", "PUT")).toHaveLength(1);
      expect(calls("/going/me", "PUT")).toHaveLength(0);
      // Interested is going: the row says so while the count is withheld.
      const row = screen.getByRole("button", { name: "You’re going. Are you going too?" });
      await fireEvent.press(row);
      const going = await prompt();
      expect(screen.getByRole("header", { name: "You’re going" })).toBeTruthy();
      expect(going.getByText("You’re in the count for this one.")).toBeTruthy();
      await fireEvent.press(going.getByRole("button", { name: "Not going to Here & Now" }));
      expect(await screen.findByRole("button", { name: "I’m going to Here & Now" })).toBeTruthy();
      expect(calls("/interested/me", "DELETE")).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Who’s going? Are you going too?" })).toBeTruthy();
    });

    it("a ticket holder with a profile joins Who’s Going instead (PUT …/going/me)", async () => {
      auth = fakeAuth(SIGNED_IN);
      let going = false;
      const mine = (method: string) => {
        if (method === "PUT") going = true;
        return { going, eligible: true, hasProfile: true };
      };
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, { mine, interest: interest() });
      await screen.findByRole("button", { name: "I’m going to Here & Now" });
      await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
      const sheet = await prompt();
      expect(sheet.getByText("Show Sheltüh members you’re going.")).toBeTruthy();
      await fireEvent.press(sheet.getByRole("button", { name: "I’m going to Here & Now" }));
      expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
      expect(calls("/going/me", "PUT")).toHaveLength(1);
      expect(calls("/interested/me", "PUT")).toHaveLength(0);
    });

    it("a ticket holder without a profile can add themselves, or just add to the count; then still add their name", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, { mine: () => ({ going: false, eligible: true, hasProfile: false, ticketName: "Sam Lee" }), interest: interest() });
      await screen.findByRole("button", { name: "I’m going to Here & Now" });
      await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
      const sheet = await prompt();
      expect(sheet.getByTestId("add-yourself")).toBeTruthy();
      await fireEvent.press(sheet.getByRole("button", { name: "Just add me to the count" }));
      expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
      expect(calls("/interested/me", "PUT")).toHaveLength(1);
      expect(mockApi.calls.some((call) => call.path === "/profiles/me")).toBe(false);
      // In the count: Undo or Done, and the form when they ask for it.
      await fireEvent.press(screen.getByRole("button", { name: /Are you going too\?$/ }));
      const going = await prompt();
      expect(going.queryByTestId("add-yourself")).toBeNull();
      await fireEvent.press(going.getByRole("button", { name: "Add yourself to who’s going" }));
      expect((await prompt()).getByLabelText("Display name").props.value).toBe("Sam Lee");
    });

    it("the going row shows Who’s going and the ticketless count as two numbers, never their sum", async () => {
      await openEvent(publicEvent(1, { title: "Counted" }), {}, { going: { count: 113, closed: false, countHidden: false, interestedCount: 5 } });
      expect(await screen.findByText("113 ticket holders going", { includeHiddenElements: true })).toBeTruthy();
      expect(screen.getByText("5 say they’re going", { includeHiddenElements: true })).toBeTruthy();
      expect(screen.queryByText(/118|108/, { includeHiddenElements: true })).toBeNull();
      expect(screen.getByRole("button", { name: "113 ticket holders going. 5 say they’re going. Are you going too?" })).toBeTruthy();
    });

    it.each([
      ["the ticketless count alone, Who’s going withheld below 3", { count: 0, closed: false, countHidden: true, interestedCount: 4 }, "4 say they’re going"],
      ["the ticketless count alone, Who’s going switched off", { count: 0, closed: true, countHidden: false, interestedCount: 7 }, "7 say they’re going"],
      ["Who’s going alone, the ticketless count withheld", { count: 12, closed: false, countHidden: false, interestedCount: null }, "12 going"],
    ])("the going row counts %s", async (_, going, text) => {
      await openEvent(publicEvent(1, { title: "Counted" }), {}, { going });
      expect(await screen.findByText(text, { includeHiddenElements: true })).toBeTruthy();
      expect(screen.getByRole("button", { name: `${text}. Are you going too?` })).toBeTruthy();
    });

    it("both withheld: “Who’s going?”, never a number", async () => {
      await openEvent(publicEvent(1, { title: "Quiet" }), {}, { going: { count: 0, closed: false, countHidden: true, interestedCount: null } });
      await screen.findByRole("header", { name: "Quiet" });
      await act(async () => undefined);
      expect(screen.queryByText(/ going$/, { includeHiddenElements: true })).toBeNull();
      expect(screen.getByRole("button", { name: "Who’s going? Are you going too?" })).toBeTruthy();
    });

    it("an unconfirmed email (403) gets the confirm-email prompt, and the button goes back", async () => {
      auth = fakeAuth(SIGNED_IN);
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, {
        mine: NO_TICKET,
        interest: interest(() => {
          throw new ApiError(403, "Verify your email first.");
        }),
      });
      await fireEvent.press(await screen.findByRole("button", { name: "I’m going to Here & Now" }));
      await waitFor(() => expect(alert).toHaveBeenCalledWith("Confirm your email to say you’re going", expect.any(String), expect.any(Array), expect.anything()));
      expect(screen.getByRole("button", { name: "I’m going to Here & Now" })).toBeTruthy();
      alert.mockRestore();
    });

    it.each([
      ["429 (30 an hour)", new ApiError(429, "Too many requests.", undefined, undefined, 3_600_000), "That’s a lot of taps. Try again in a few minutes."],
      ["409 ended", new ApiError(409, "This event has ended.", undefined, { code: "ended" }), "This event’s over, so going’s closed."],
      ["409 external", new ApiError(409, "This event's tickets are sold elsewhere.", undefined, { code: "external" }), "Tickets for this one are sold elsewhere now. Pull down to refresh."],
      ["401", new ApiError(401, "Sign in again."), "Sign in again to say you’re going."],
    ])("a %s refusal says so in a line, and the button goes back", async (_, failure, text) => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, {
        mine: NO_TICKET,
        interest: interest(() => {
          throw failure;
        }),
      });
      await fireEvent.press(await screen.findByRole("button", { name: "I’m going to Here & Now" }));
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.getByRole("button", { name: "I’m going to Here & Now" })).toBeTruthy();
    });
  });

  describe("More photos (the extra photos an admin added)", () => {
    const PHOTOS = [
      { photoId: "p1", url: "/api/event-photos/p1", description: "The room before doors" },
      { photoId: "p2", url: "/api/event-photos/p2" },
      { photoId: "p3", url: "https://elsewhere.example/p3.jpg" },
    ];
    const hidden = { includeHiddenElements: true };

    it("shows each as a square, and opens the whole photo in the app", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now", extraPhotos: PHOTOS }));
      expect(await screen.findByRole("header", { name: "More photos" })).toBeTruthy();
      // The site's own photos only: anything else is dropped.
      expect(screen.getAllByTestId("extra-photo", hidden)).toHaveLength(2);
      expect(screen.getByRole("imagebutton", { name: "Here & Now, extra photo 2" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("imagebutton", { name: "The room before doors" }));
      const viewer = within(await screen.findByTestId("photo-viewer"));
      expect(viewer.getByRole("image", { name: "The room before doors" })).toBeTruthy();
      await fireEvent.press(viewer.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByTestId("photo-viewer")).toBeNull());
    });

    it("leaves out one that doesn't load, and the heading once none do", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now", extraPhotos: PHOTOS.slice(0, 2) }));
      await screen.findByRole("header", { name: "More photos" });
      await fireEvent(screen.getAllByTestId("extra-photo", hidden)[0], "error", { nativeEvent: { error: "404" } });
      expect(screen.queryByRole("imagebutton", { name: "The room before doors" })).toBeNull();
      expect(screen.getByRole("imagebutton", { name: "Here & Now, extra photo 2" })).toBeTruthy();
      await fireEvent(screen.getAllByTestId("extra-photo", hidden)[0], "error", { nativeEvent: { error: "404" } });
      expect(screen.queryByRole("header", { name: "More photos" })).toBeNull();
    });

    it("isn't there without any", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      expect(screen.queryByRole("header", { name: "More photos" })).toBeNull();
    });
  });

  describe("general admission holds: none left right now, but not sold out", () => {
    it("a tier with remaining 0 and not sold out says the rest are in other people’s baskets, with no stepper and no Sold out", async () => {
      await openEvent(
        publicEvent(1, {
          title: "Held",
          ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 2300, remaining: 0, soldOut: false }), ticket({ id: "t2", name: "Door", priceCents: 3000 })],
        }),
      );
      const panel = await buyPanel();
      const row = panel.getByTestId("ticket-row-t1");
      expect(within(row).getByText(TICKETS_IN_BASKETS)).toBeTruthy();
      expect(within(row).queryByText("Sold out")).toBeNull();
      expect(within(row).queryByRole("button", { name: "Add one Early" })).toBeNull();
      expect(within(panel.getByTestId("ticket-row-t2")).getByRole("button", { name: "Add one Door" })).toBeTruthy();
      // Said with the row's name, as one element.
      const [early] = adaptPublicEvent(publicEvent(1, { ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 2300 })] })).ticketTypes;
      if (!early) throw new Error("expected a ticket type");
      expect(within(row).getByLabelText(`Early, ${formatAud(getTicketBuyerTotalCents(early))}, ${TICKETS_IN_BASKETS}`)).toBeTruthy();
    });
  });

  describe("I’m going (App v8's Going button)", () => {
    const EXTERNAL = { ticketingMode: "external" as const, ticketTypes: [], externalTicketUrl: "https://tickets.example/x" };

    it("signed in on an event sold elsewhere: I’m going, then Going, and the count is read again", async () => {
      auth = fakeAuth(SIGNED_IN);
      let going = false;
      const mine = (method: string) => {
        if (method === "PUT") going = true;
        if (method === "DELETE") going = false;
        return { going, open: true };
      };
      await openEvent(publicEvent(1, { title: "Here & Now", ...EXTERNAL }), {}, { mine });
      const button = await screen.findByRole("button", { name: "I’m going to Here & Now" });
      // App v8's `App / Going button` off: 32 tall, 16 each side, a 1pt white edge, radius 8.
      expect(StyleSheet.flatten(button.props.style)).toMatchObject({ minHeight: 32, paddingHorizontal: 16, borderWidth: 1, borderRadius: 8 });
      const counts = () => mockApi.calls.filter((call) => call.path.split("?")[0] === `/events/${eventId(1)}/external-going`).length;
      const before = counts();
      await fireEvent.press(button);
      expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
      expect(mockApi.calls.some((call) => call.path === `/events/${eventId(1)}/external-going/me` && call.options.method === "PUT")).toBe(true);
      expect(counts()).toBeGreaterThan(before);
      // Tap again to undo.
      await fireEvent.press(screen.getByRole("button", { name: "Going to Here & Now" }));
      expect(await screen.findByRole("button", { name: "I’m going to Here & Now" })).toBeTruthy();
      expect(mockApi.calls.some((call) => call.path === `/events/${eventId(1)}/external-going/me` && call.options.method === "DELETE")).toBe(true);
    });

    it("signed out on an event sold elsewhere: the button opens the sign-in prompt", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now", ...EXTERNAL }));
      await fireEvent.press(await screen.findByRole("button", { name: "I’m going to Here & Now" }));
      expect(await screen.findByRole("header", { name: "Sign in to say you’re going" })).toBeTruthy();
    });

    it("on a Sheltüh-ticketed event, only for a ticket holder who can join Who’s Going", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, { mine: () => ({ going: false, eligible: false, hasProfile: true }) });
      await screen.findByRole("header", { name: "Here & Now" });
      await act(async () => undefined);
      expect(screen.queryByRole("button", { name: "I’m going to Here & Now" })).toBeNull();
    });

    it("a ticket holder with a profile joins Who’s Going with it", async () => {
      auth = fakeAuth(SIGNED_IN);
      let going = false;
      const mine = (method: string) => {
        if (method === "PUT") going = true;
        return { going, eligible: true, hasProfile: true };
      };
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, { mine });
      await fireEvent.press(await screen.findByRole("button", { name: "I’m going to Here & Now" }));
      expect(await screen.findByRole("button", { name: "Going to Here & Now" })).toBeTruthy();
      expect(mockApi.calls.some((call) => call.path === `/events/${eventId(1)}/going/me` && call.options.method === "PUT")).toBe(true);
    });

    it("signed out on a Sheltüh-ticketed event: no button", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      expect(screen.queryByRole("button", { name: /^I’m going/ })).toBeNull();
    });

    it("says a failed change and puts it back", async () => {
      auth = fakeAuth(SIGNED_IN);
      const mine = (method: string) => {
        if (method === "PUT") throw new ApiError(500, "Server error");
        return { going: false, open: true };
      };
      await openEvent(publicEvent(1, { title: "Here & Now", ...EXTERNAL }), {}, { mine });
      await fireEvent.press(await screen.findByRole("button", { name: "I’m going to Here & Now" }));
      expect(await screen.findByText("Couldn’t update going. Try again.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "I’m going to Here & Now" })).toBeTruthy();
    });
  });

  describe("Share", () => {
    it("shares the page's public address, never the tracking code", async () => {
      const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
      await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }), { ref: "abc234" });
      await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now" }));
      const content = JSON.stringify(share.mock.calls[0]?.[0]);
      expect(content).toContain(siteUrl("/events/here-and-now"));
      expect(content).not.toContain("abc234");
      share.mockRestore();
    });

    it("says so when the share sheet won't open", async () => {
      const share = jest.spyOn(Share, "share").mockRejectedValue(new Error("no sheet"));
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now" }));
      const notice = await screen.findByLabelText(SHARE_FAILED_MESSAGE);
      // Said at once, as the page's other failures are: iOS has no live regions.
      expect(notice.props.accessibilityRole).toBe("alert");
      expect(announce).toHaveBeenCalledWith(SHARE_FAILED_MESSAGE);
      share.mockRestore();
    });

    it("drops the share notice when the page moves to another event", async () => {
      const share = jest.spyOn(Share, "share").mockRejectedValue(new Error("no sheet"));
      await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now" }));
      expect(await screen.findByLabelText(SHARE_FAILED_MESSAGE)).toBeTruthy();

      mockParams = { slug: "over-there" };
      mockApi = fakeApi(route({ event: publicEvent(2, { slug: "over-there", title: "Over There" }) }));
      await screen.rerender(shown(<EventScreen />));
      expect(await screen.findByRole("header", { name: "Over There" })).toBeTruthy();
      expect(screen.queryByLabelText(SHARE_FAILED_MESSAGE)).toBeNull();
      share.mockRestore();
    });
  });

  describe("Save, beside the event's type and time", () => {
    it("reads Back, the menu, Save, then Share", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      const buttons = screen.getAllByRole("button").map((button) => button.props.accessibilityLabel as string);
      expect(buttons.slice(0, 4)).toEqual(["Back", "More about Here & Now", "Save Here & Now", "Share Here & Now"]);
    });

    it("signed out, opens the sign-in prompt", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Save Here & Now" }));
      expect(await screen.findByRole("header", { name: "Sign in to save events" })).toBeTruthy();
    });

    it("signed in, saves at once (said selected) and sends the save", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      const save = await screen.findByRole("button", { name: "Save Here & Now" });
      expect(save.props.accessibilityState).toMatchObject({ selected: false });
      await fireEvent.press(save);
      expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: true });
      expect(mockApi.calls.some((call) => call.path === `/events/${eventId(1)}/favourite` && call.options.method === "PUT")).toBe(true);
    });

    it("clears the share notice on the next tap", async () => {
      const share = jest.spyOn(Share, "share").mockRejectedValue(new Error("no sheet"));
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now" }));
      expect(await screen.findByLabelText(SHARE_FAILED_MESSAGE)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
      expect(screen.queryByLabelText(SHARE_FAILED_MESSAGE)).toBeNull();
      share.mockRestore();
    });
  });

  describe("the Who's going list", () => {
    const mine = () => ({ going: false, eligible: false, hasProfile: false });
    const interest = () => ({ interested: false, open: true });

    it("opens from the going row's question, whatever the count", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1), {}, { mine, interest, going: { count: 0, closed: false, countHidden: true } });
      await fireEvent.press(await screen.findByRole("button", { name: /Are you going too\?$/ }));
      await fireEvent.press(await screen.findByRole("link", { name: "See who’s going" }));
      // A sheet over the page (E6), not a page of its own.
      expect(await screen.findByRole("header", { name: "Who’s going" })).toBeTruthy();
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("isn't there when the host switched Who's going off", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1), {}, { mine, interest, going: { count: 0, closed: true, countHidden: false } });
      await fireEvent.press(await screen.findByRole("button", { name: /Are you going too\?$/ }));
      expect(await screen.findByTestId("going-prompt")).toBeTruthy();
      expect(screen.queryByRole("link", { name: "See who’s going" })).toBeNull();
    });
  });

  describe("the ⋯ menu", () => {
    const openMenu = async () => fireEvent.press(await screen.findByRole("button", { name: "More about Here & Now" }));

    it("adds the event to a calendar through the site's calendar file, and closes", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }));
      await openMenu();
      await fireEvent.press(await screen.findByRole("button", { name: /^Add to calendar/ }));
      expect(openBrowser).toHaveBeenLastCalledWith(calendarUrl("here-and-now"));
      await waitFor(() => expect(screen.queryByRole("button", { name: /^Add to calendar/ })).toBeNull());
    });

    it("Report this event opens its own page, about this event", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }));
      await openMenu();
      await fireEvent.press(await screen.findByRole("link", { name: "Report this event" }));
      expect(mockPush).toHaveBeenLastCalledWith("/people/report");
      expect(peopleStore.subject()).toEqual({ event: { eventId: eventId(1), slug: "here-and-now", title: "Here & Now" } });
      await waitFor(() => expect(screen.queryByRole("link", { name: "Report this event" })).toBeNull());
    });

    it("an ended event can be reported, not added to a calendar", async () => {
      jest.setSystemTime(Date.parse("2026-11-15T00:00:00.000Z"));
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await openMenu();
      expect(await screen.findByRole("link", { name: "Report this event" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Add to calendar/ })).toBeNull();
    });
  });

  describe("the view count", () => {
    const views = () => mockApi.calls.filter((call) => call.path === `/events/${eventId(1)}/view`);

    it("counts a direct view once per event per run of the app", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      expect(views().map((call) => call.options.body)).toEqual([{ source: "direct" }]);

      eventCache.clear();
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      expect(views()).toEqual([]);
    });

    it("credits a tracking link's valid code", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }), { ref: "ABC234" });
      await screen.findByRole("header", { name: "Here & Now" });
      expect(views().map((call) => call.options.body)).toEqual([{ source: "direct", code: "abc234" }]);
    });
  });

  describe("the buy panel", () => {
    it("is the Tickets sheet (App v8 E3): the sheet's own heading, no second head", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      const panel = await buyPanel();
      expect(screen.getByRole("header", { name: "Tickets" })).toBeTruthy();
      expect(panel.queryByRole("header", { name: "Buy tickets" })).toBeNull();
    });
    it("starts a lone ticket type at 1, its total in Checkout and the fee stated once, never price + fee", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Second release", priceCents: 2300 })] }));
      const panel = await buyPanel();
      // A$23 + 6% (A$1.38) + A$0.50 = A$24.88, from lib/fees.ts.
      expect(panel.getByLabelText("Second release, A$24.88")).toBeTruthy();
      // E3's foot: the total over "1 ticket · incl. fees" (seen, not read: Checkout's name and hint say them).
      expect(panel.getByText("A$24.88", HIDDEN)).toHaveStyle({ color: dark.foreground });
      expect(panel.getByText("1 ticket · incl. fees", HIDDEN)).toHaveStyle({ color: dark.muted });
      expect(panel.queryByText(/A\$23\b/)).toBeNull();
      expect(screen.queryByText(/\+ A\$|fee ·/)).toBeNull();
      const checkout = panel.getByRole("button", { name: "Checkout · A$24.88" });
      expect(checkout).toHaveProp("accessibilityHint", "Includes A$1.88 in booking fees. Opens checkout");
      expect(panel.getByRole("button", { name: "Add one Second release" })).toHaveProp("accessibilityValue", { text: "1" });
    });

    it("says Checkout · Free with no booking fee for a free ticket", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Entry", priceCents: 0 })] }));
      const panel = await buyPanel();
      expect(panel.getByLabelText("Entry, Free")).toBeTruthy();
      expect(panel.getByText("1 ticket · no booking fee", HIDDEN)).toBeTruthy();
      expect(panel.getByRole("button", { name: "Checkout · Free" })).toHaveProp("accessibilityHint", "No booking fee. Opens checkout");
    });

    it("has no booking fee when the host pays it", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Absorbed", priceCents: 2300, feePolicy: "organiser-absorbs" })] }));
      const panel = await buyPanel();
      expect(panel.getByLabelText("Absorbed, A$23")).toBeTruthy();
      expect(panel.getByText("1 ticket · no booking fee", HIDDEN)).toBeTruthy();
      expect(panel.getByRole("button", { name: "Checkout · A$23.00" })).toBeTruthy();
    });

    it("prices a group ticket as the whole group's, says what it admits, and counts groups", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Group of 4", priceCents: 8000, admits: 4, quantityAvailable: 40 })] }));
      const panel = await buyPanel();
      // A$80 + 6% (A$4.80) + A$0.50 = A$85.30 for the group.
      expect(panel.getByLabelText("Group of 4, A$85.30 for 4, Admits 4")).toBeTruthy();
      expect(panel.getByRole("button", { name: "Add one Group of 4" })).toHaveProp("accessibilityValue", { text: "1 group" });
      expect(panel.getByRole("button", { name: "Checkout · A$85.30" })).toBeTruthy();
    });

    it("lists several ticket types at 0, steppers on those on sale, sold out and waiting ones muted", async () => {
      await openEvent(
        publicEvent(1, {
          ticketTypes: [
            ticket({ id: "a", name: "Early", priceCents: 2300 }),
            ticket({ id: "b", name: "Door", priceCents: 3000, soldOut: true }),
            ticket({ id: "c", name: "Second release", priceCents: 2800, opensAfter: { ticketTypeId: "a", name: "Early" } }),
            ticket({ id: "d", name: "Absorbed", priceCents: 2000, feePolicy: "organiser-absorbs" }),
            ticket({ id: "e", name: "Community", priceCents: 0 }),
          ],
        }),
      );
      const panel = await buyPanel();
      expect(panel.getByLabelText("Early, A$24.88")).toBeTruthy();
      // A$30 + A$1.80 + A$0.50: still advertised, muted, with its tag.
      expect(panel.getByLabelText("Door, A$32.30, Sold out")).toBeTruthy();
      expect(panel.getByText("Door")).toHaveStyle({ color: dark.muted });
      // A$28 + A$1.68 + A$0.50.
      expect(panel.getByLabelText("Second release, A$30.18, Opens after Early")).toBeTruthy();
      expect(panel.getByText("Second release")).toHaveStyle({ color: dark.muted });
      expect(panel.getByLabelText("Absorbed, A$20")).toBeTruthy();
      expect(panel.getByLabelText("Community, Free")).toBeTruthy();
      expect(panel.getAllByRole("button").map((button) => button.props.accessibilityLabel)).toEqual([
        "Remove one Early",
        "Add one Early",
        "Remove one Absorbed",
        "Add one Absorbed",
        "Remove one Community",
        "Add one Community",
        "Apply promo code",
        "Checkout",
      ]);
      expect(panel.getByRole("button", { name: "Checkout" })).toHaveProp("accessibilityHint", "Choose tickets first");
      expect(panel.queryByText(/booking fee/, HIDDEN)).toBeNull();
    });

    it("keeps the total live as tickets are added and removed, saying each change", async () => {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      await openEvent(
        publicEvent(1, { ticketTypes: [ticket({ id: "a", name: "Early", priceCents: 2300 }), ticket({ id: "b", name: "Door", priceCents: 3000 })] }),
      );
      const panel = await buyPanel();
      await fireEvent.press(panel.getByRole("button", { name: "Add one Early" }));
      expect(announce).toHaveBeenLastCalledWith("Early: 1. Total A$24.88 incl. booking fees.");
      await fireEvent.press(panel.getByRole("button", { name: "Add one Door" }));
      // A$24.88 + (A$30 + A$1.80 + A$0.50).
      expect(announce).toHaveBeenLastCalledWith("Added 1 Door. Your order: Early × 1, Door × 1. Total A$57.18 incl. booking fees.");
      expect(panel.getByRole("button", { name: "Checkout · A$57.18" })).toHaveProp("accessibilityHint", "Includes A$4.18 in booking fees. Opens checkout");
      expect(panel.getByText("2 tickets · incl. fees", HIDDEN)).toBeTruthy();
      await fireEvent.press(panel.getByRole("button", { name: "Remove one Early" }));
      await fireEvent.press(panel.getByRole("button", { name: "Remove one Door" }));
      expect(announce).toHaveBeenLastCalledWith("Door: 0. No tickets chosen.");
      expect(panel.getByRole("button", { name: "Checkout" })).toBeTruthy();
      expect(panel.queryByText(/booking fee/, HIDDEN)).toBeNull();
    });

    it("stops at a type's limit, says why, and dims its +", async () => {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Early", remaining: 2 })] }));
      const panel = await buyPanel();
      expect(panel.getByLabelText("Early, A$24.88, Only 2 left.")).toBeTruthy();
      const add = panel.getByRole("button", { name: "Add one Early" });
      expect(add).toHaveProp("accessibilityHint", "Only 2 left.");
      await fireEvent.press(add);
      expect(announce).toHaveBeenLastCalledWith("Early: 2. Total A$49.76 incl. booking fees. Only 2 left.");
      expect(panel.getByRole("button", { name: "Add one Early" })).toHaveProp("accessibilityState", { disabled: true });
      await fireEvent.press(panel.getByRole("button", { name: "Add one Early" }));
      expect(announce).toHaveBeenLastCalledWith("Early: 2. Only 2 left.");
      expect(panel.getByRole("button", { name: "Checkout · A$49.76" })).toBeTruthy();
    });

    it("holds free tickets to 4 per booking across free types, and says so under the rows", async () => {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      await openEvent(
        publicEvent(1, { ticketTypes: [ticket({ id: "a", name: "Entry", priceCents: 0 }), ticket({ id: "b", name: "Friend", priceCents: 0 })] }),
      );
      const panel = await buyPanel();
      for (let n = 0; n < 3; n += 1) await fireEvent.press(panel.getByRole("button", { name: "Add one Entry" }));
      expect(panel.queryByText(FREE_TICKETS_LIMIT_TEXT)).toBeNull();
      await fireEvent.press(panel.getByRole("button", { name: "Add one Friend" }));
      expect(announce).toHaveBeenLastCalledWith(`Added 1 Friend. Your order: Entry × 3, Friend × 1. Total: Free. ${FREE_TICKETS_LIMIT_TEXT}`);
      expect(panel.getByText(FREE_TICKETS_LIMIT_TEXT)).toHaveStyle({ color: dark.muted });
      await fireEvent.press(panel.getByRole("button", { name: "Add one Entry" }));
      expect(announce).toHaveBeenLastCalledWith(`Entry: 3. ${FREE_TICKETS_LIMIT_TEXT}`);
      expect(panel.getByRole("button", { name: "Checkout · Free" })).toBeTruthy();
    });

    it("with nothing chosen, Checkout opens nothing and says to choose a ticket first", async () => {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
      await openEvent(
        publicEvent(1, { ticketTypes: [ticket({ id: "a", name: "Early", soldOut: true }), ticket({ id: "b", name: "Door" }), ticket({ id: "c", name: "Late" })] }),
      );
      const panel = await buyPanel();
      await fireEvent.press(panel.getByRole("button", { name: "Checkout" }));
      await act(async () => jest.runOnlyPendingTimers());
      expect(openBrowser).not.toHaveBeenCalled();
      expect(focus).toHaveBeenCalledWith(expect.anything(), "focus");
      expect(announce).toHaveBeenLastCalledWith("Choose a ticket first.");
    });

    it("keeps the selection when the page is opened again, and lowers a count the reload can't hold", async () => {
      jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      // A lowered count is said after whatever's being said (queued), never cutting it off.
      const queued = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
      const early = ticket({ id: "a", name: "Early" });
      await openEvent(publicEvent(1, { ticketTypes: [early, ticket({ id: "b", name: "Door" })] }));
      let panel = await buyPanel();
      for (let n = 0; n < 3; n += 1) await fireEvent.press(panel.getByRole("button", { name: "Add one Door" }));
      expect(panel.getByRole("button", { name: "Checkout · A$74.64" })).toBeTruthy();

      await openEvent(publicEvent(1, { ticketTypes: [early, ticket({ id: "b", name: "Door", remaining: 2 })] }));
      panel = await buyPanel();
      expect(await panel.findByRole("button", { name: "Checkout · A$49.76" })).toBeTruthy();
      expect(queued).toHaveBeenCalledWith("Door: now 2. Only 2 left.", { queue: true });
    });

    it("lists every type sold out over the waitlist, its one orange button", async () => {
      await openEvent(
        publicEvent(1, {
          soldOut: true,
          ticketTypes: [ticket({ id: "a", name: "Early", soldOut: true }), ticket({ id: "b", name: "Door", priceCents: 3000, soldOut: true })],
        }),
      );
      const panel = await buyPanel();
      expect(panel.getByLabelText("Early, A$24.88, Sold out")).toBeTruthy();
      expect(panel.getByLabelText("Door, A$32.30, Sold out")).toBeTruthy();
      expect(panel.getByText(WAITLIST_NOTE)).toHaveStyle({ color: dark.muted });
      expect(panel.queryByRole("button", { name: /Add one|Checkout/ })).toBeNull();
      // Signed out: the sign-in prompt, never the web's checkout (useWaitlist: event-waitlist.test.tsx).
      await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
      expect(await screen.findByRole("header", { name: "Sign in to join the waitlist" })).toBeTruthy();
      expect(openBrowser).not.toHaveBeenCalled();
    });

    it("closes the sheet and keeps the choice: opened again, the same counts", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ id: "a", name: "Early", priceCents: 2300 }), ticket({ id: "b", name: "Door", priceCents: 3000 })] }));
      let panel = await buyPanel();
      await fireEvent.press(panel.getByRole("button", { name: "Add one Early" }));
      await fireEvent.press(screen.getByRole("button", { name: "Close" }));
      expect(screen.queryByTestId("buy-panel")).toBeNull();
      panel = await buyPanel();
      expect(panel.getByRole("button", { name: "Add one Early" })).toHaveProp("accessibilityValue", { text: "1" });
    });

    it("is App v8's raised sheet, its rows above one orange Checkout", async () => {
      await openEvent(publicEvent(1));
      await buyPanel();
      expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: figma.raised });
      expect(screen.getByRole("button", { name: /^Checkout/ })).toHaveStyle({ backgroundColor: brand.signal });
    });

    it("has no sheet for an external event: the action bar's button goes to the host's site, named over it", async () => {
      await openEvent(
        publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://www.ticketmaster.com.au/event/13006263" }),
      );
      expect(await screen.findByTestId("external-site-note")).toHaveTextContent("Tickets are sold on Ticketmaster.");
      const button = screen.getByRole("button", { name: "Buy tickets" });
      expect(button.props.accessibilityHint).toBe("Opens Ticketmaster in a browser");
      // Not our booking fee.
      expect(screen.queryByText("incl. booking fee")).toBeNull();
    });

    it("says the host's site for an external event on a site it doesn't know", async () => {
      await openEvent(publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }));
      expect(await screen.findByTestId("external-site-note")).toHaveTextContent("Tickets are sold on the host’s site.");
      expect(screen.getByRole("button", { name: "Buy tickets" }).props.accessibilityHint).toBe("Opens the host’s site in a browser");
    });

    it("has no ticketing-site note on a Sheltüh-ticketed event's panel", async () => {
      await openEvent(publicEvent(1, { seating: { version: 1 }, ticketTypes: [ticket({ id: "a", name: "Stalls", seated: true })] }));
      const panel = await buyPanel();
      expect(panel.queryByTestId("external-site-note")).toBeNull();
    });

    it("shows a sold-out seated event's waitlist, not Choose seats", async () => {
      await openEvent(
        publicEvent(1, {
          soldOut: true,
          seating: { version: 1 },
          ticketTypes: [ticket({ id: "a", name: "Stalls", seated: true, soldOut: true }), ticket({ id: "b", name: "Standing", soldOut: true })],
        }),
      );
      const panel = await buyPanel();
      expect(panel.getByLabelText("Stalls, A$24.88, Sold out")).toBeTruthy();
      expect(panel.getByText(WAITLIST_NOTE)).toBeTruthy();
      expect(panel.getByRole("button", { name: "Join waitlist" })).toBeTruthy();
      expect(panel.queryByRole("button", { name: /Choose seats|Add one/ })).toBeNull();
    });

    it("lowers a count in place when the page reads the event again, and says why", async () => {
      jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      // A lowered count is said after whatever's being said (queued), never cutting it off.
      const queued = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
      const listeners: ((state: AppStateStatus) => void)[] = [];
      jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
        if (type === "change") listeners.push(listener);
        return { remove: () => undefined };
      });
      const early = ticket({ id: "a", name: "Early" });
      let door = ticket({ id: "b", name: "Door" });
      await openEvent(() => publicEvent(1, { ticketTypes: [early, door] }));
      const panel = await buyPanel();
      for (let n = 0; n < 3; n += 1) await fireEvent.press(panel.getByRole("button", { name: "Add one Door" }));
      expect(panel.getByRole("button", { name: "Checkout · A$74.64" })).toBeTruthy();

      // Back in front: the same page reads the event again (no new screen), now with 2 Door left.
      door = ticket({ id: "b", name: "Door", remaining: 2 });
      await act(async () => listeners.forEach((listener) => listener("active")));
      expect(await panel.findByRole("button", { name: "Checkout · A$49.76" })).toBeTruthy();
      expect(queued).toHaveBeenCalledWith("Door: now 2. Only 2 left.", { queue: true });
      expect(panel.getByRole("button", { name: "Add one Door" })).toHaveProp("accessibilityValue", { text: "2" });
    });

    it("keeps a seated event's tiers and its Choose seats button, with no steppers (the seats are chosen on the seat map)", async () => {
      await openEvent(
        publicEvent(1, {
          slug: "here-and-now",
          seating: { version: 1 },
          ticketTypes: [ticket({ id: "a", name: "Stalls", seated: true }), ticket({ id: "b", name: "Standing" })],
        }),
      );
      const panel = await buyPanel();
      expect(panel.getByLabelText(`Tickets, ${CHOOSE_AT_CHECKOUT}`)).toBeTruthy();
      expect(panel.getByLabelText("Stalls, A$24.88, Incl. A$1.88 booking fee")).toBeTruthy();
      expect(panel.queryByRole("button", { name: /Add one/ })).toBeNull();
      await fireEvent.press(panel.getByRole("button", { name: "Choose seats · From A$24.88" }));
      await act(async () => void jest.advanceTimersByTime(SHEET_GONE_MS));
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/seats/[slug]", params: { slug: "here-and-now" } });
      expect(openBrowser).not.toHaveBeenCalled();
    });
  });

  describe("Get tickets", () => {
    beforeEach(() => {
      checkoutDraft.clear();
      saleChanged.clearAll();
    });

    it("opens the app's own checkout with the chosen tickets (no browser), then reads the event again on the way back", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now", ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 2300 })] }));
      await pressInSheet(/^Checkout/);
      expect(mockPush).toHaveBeenLastCalledWith("/checkout");
      expect(openBrowser).not.toHaveBeenCalled();
      // The lone type starts at 1 (PRESELECT_SINGLE): that count, and never a price, is what the checkout is handed.
      expect(checkoutDraft.get()).toMatchObject({ event: { slug: "here-and-now" }, quantities: { t1: 1 }, webCheckoutUrl: siteUrl("/events/here-and-now#tickets") });
      expect(checkoutDraft.get()).not.toHaveProperty("trackingCode");
      expect(paths().filter((path) => path.startsWith("/events/slug/"))).toEqual(["/events/slug/here-and-now"]);

      // The checkout modal closes: the page is focused again and reads the event quietly (what's left, the going row).
      await act(async () => mockFocus.current?.());
      expect(paths().filter((path) => path.startsWith("/events/slug/"))).toEqual(["/events/slug/here-and-now", "/events/slug/here-and-now"]);
      expect(screen.queryByLabelText("Loading event")).toBeNull();
    });

    it("back from a checkout refused as what's on sale had changed, reads past the shared copy and lowers the choice", async () => {
      let remaining: number | undefined;
      await openEvent(() => {
        const early = ticket({ id: "t1", name: "Early", priceCents: 2300 });
        return publicEvent(1, { slug: "here-and-now", ticketTypes: [remaining === undefined ? early : { ...early, remaining }] });
      });
      const panel = await buyPanel();
      await fireEvent.press(panel.getByRole("button", { name: /^Add one Early/ }));
      await fireEvent.press(panel.getByRole("button", { name: /^Add one Early/ }));
      expect(panel.getByRole("button", { name: "Checkout · A$74.64" })).toBeTruthy();

      saleChanged.mark("here-and-now");
      remaining = 1;
      await act(async () => mockFocus.current?.());
      await act(async () => undefined);
      expect(paths().filter((path) => path.startsWith("/events/slug/"))[1]).toMatch(/^\/events\/slug\/here-and-now\?fresh=a-new-id$/);
      expect((await buyPanel()).getByRole("button", { name: "Checkout · A$24.88" })).toBeTruthy();

      // A minute on, the shared copy is from after the change: read as usual again.
      jest.setSystemTime(Date.now() + FRESH_FOR_MS);
      await act(async () => mockFocus.current?.());
      expect(paths().filter((path) => path.startsWith("/events/slug/"))[2]).toBe("/events/slug/here-and-now");
    });

    it("back from the checkout, a buyer who joined Who’s Going isn’t still offered I’m going: both goings are read again", async () => {
      auth = fakeAuth(SIGNED_IN);
      // As the CDN: its copy from before the join answers unless it's asked past it.
      let joined = false;
      const count = (path: string) => (joined && path.includes("?changed=") ? 114 : 113);
      await openEvent(publicEvent(1, { title: "Here & Now", ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 0 })] }), {}, {
        mine: (method) => {
          if (method === "PUT") joined = true;
          return { going: joined, eligible: joined, hasProfile: true };
        },
        interest: () => ({ interested: false, open: true }),
        going: (path) => ({ count: count(path), closed: false, countHidden: false }),
      });
      expect(await screen.findByRole("button", { name: "I’m going to Here & Now" })).toBeTruthy();
      expect(screen.getByText("113 going")).toBeTruthy();
      await pressInSheet();
      checkoutOpened();
      // The checkout's Show me as going, then Done and back here.
      await joinWhosGoing(mockApi, eventId(1));
      await act(async () => mockFocus.current?.());
      await waitFor(() => expect(screen.queryByRole("button", { name: "I’m going to Here & Now" })).toBeNull());
      expect(await screen.findByText("You + 113 going")).toBeTruthy();
    });

    it("back from the checkout with no connection, the going shown stays", async () => {
      auth = fakeAuth(SIGNED_IN);
      let offline = false;
      const unlessOffline = <T,>(answer: T): T => {
        if (offline) throw new ApiError(0, OFFLINE_MESSAGE);
        return answer;
      };
      await openEvent(publicEvent(1, { title: "Here & Now" }), {}, {
        mine: () => unlessOffline({ going: false, eligible: false, hasProfile: false }),
        interest: () => unlessOffline({ interested: true, open: true }),
        going: () => unlessOffline(OPEN_GOING),
      });
      expect(await screen.findByText("113 going")).toBeTruthy();
      const reads = () => paths().filter((path) => path.endsWith("/going/me")).length;
      const before = reads();
      offline = true;
      await act(async () => mockFocus.current?.());
      await waitFor(() => expect(reads()).toBe(before + 1));
      expect(screen.getByText("113 going")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "I’m going to Here & Now" })).toBeNull();
    });

    it("closes the Tickets sheet first, then opens the checkout once, and is ready again after it", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now", ticketTypes: [ticket({ id: "t1", name: "Early", priceCents: 0 })] }));
      await fireEvent.press((await buyPanel()).getByRole("button", { name: "Checkout · Free" }));
      expect(screen.queryByTestId("buy-panel")).toBeNull();
      // Not while the sheet is still going.
      expect(mockPush).not.toHaveBeenCalled();
      await act(async () => void jest.advanceTimersByTime(SHEET_GONE_MS));
      expect(mockPush.mock.calls).toEqual([["/checkout"]]);

      // The checkout closes with nothing bought: no sheet over the page, and the tickets chosen are kept.
      checkoutOpened();
      await act(async () => mockFocus.current?.());
      expect(screen.queryByTestId("buy-panel")).toBeNull();
      expect((await buyPanel()).getByRole("button", { name: "Checkout · Free" })).toBeTruthy();
    });

    it("on Android (the browser's promise settles as it opens) reads again only when the app is back in front", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      const listeners: ((state: AppStateStatus) => void)[] = [];
      jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
        if (type === "change") listeners.push(listener);
        return { remove: () => undefined };
      });
      // An event sold elsewhere still opens its host's site in the browser.
      await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now", ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }));
      await fireEvent.press(await buyButton("Buy tickets"));
      expect(openBrowser).toHaveBeenCalledTimes(1);
      expect(paths().filter((path) => path.startsWith("/events/slug/"))).toEqual(["/events/slug/here-and-now"]);

      // Back from Custom Tabs: read again, quietly (no placeholders; the page stays).
      await act(async () => listeners.forEach((listener) => listener("active")));
      expect(paths().filter((path) => path.startsWith("/events/slug/"))).toEqual(["/events/slug/here-and-now", "/events/slug/here-and-now"]);
      expect(screen.getByRole("header", { name: "Here & Now" })).toBeTruthy();
      expect(screen.queryByLabelText("Loading event")).toBeNull();
    });

    it("passes on a well-formed tracking code, and drops one that isn't", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now" }), { ref: "ABC234" });
      await pressInSheet();
      // The checkout sends it with the order (checkout-screen.test.tsx), and the web fallback carries it too.
      expect(checkoutDraft.get()).toMatchObject({ trackingCode: "abc234", webCheckoutUrl: siteUrl("/events/here-and-now?ref=abc234#tickets") });
      // That checkout's screen came up (the router is mocked here): the next event's Checkout opens one again.
      checkoutOpened();

      await openEvent(publicEvent(2, { slug: "over-there" }), { ref: "../door" });
      await pressInSheet();
      expect(checkoutDraft.get()?.webCheckoutUrl).toBe(siteUrl("/events/over-there#tickets"));
      expect(checkoutDraft.get()).not.toHaveProperty("trackingCode");
    });

    it("keeps a tracking code for the event through its host's page and back", async () => {
      const event = publicEvent(1, { slug: "here-and-now", title: "Here & Now" });
      await openEvent(event, { ref: "ABC234" });
      await fireEvent.press(await screen.findByRole("link", { name: "Hosted by Here & Now Collective" }));
      await openHostWith([event]);
      await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
      const pushed: unknown = mockPush.mock.lastCall?.[0];
      expect(pushed).toEqual({ pathname: "/events/[slug]", params: { slug: "here-and-now" } });

      await openEvent(event, { slug: "here-and-now" });
      await pressInSheet();
      expect(checkoutDraft.get()).toMatchObject({ trackingCode: "abc234", webCheckoutUrl: siteUrl("/events/here-and-now?ref=abc234#tickets") });
    });

    it("never sends one event's tracking code with another's checkout", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now" }), { ref: "abc234" });
      await screen.findByRole("header", { name: "Event 1" });
      await openEvent(publicEvent(2, { slug: "over-there" }));
      await pressInSheet();
      expect(checkoutDraft.get()?.webCheckoutUrl).toBe(siteUrl("/events/over-there#tickets"));
      expect(checkoutDraft.get()).not.toHaveProperty("trackingCode");
    });

    it("uses the newest valid code for an event, and keeps it over a malformed one", async () => {
      const event = publicEvent(1, { slug: "here-and-now", title: "Here & Now" });
      for (const ref of ["abc234", "xyz789", "../door"]) {
        await openEvent(event, { ref });
        await screen.findByRole("header", { name: "Here & Now" });
      }
      await pressInSheet();
      expect(checkoutDraft.get()).toMatchObject({ trackingCode: "xyz789", webCheckoutUrl: siteUrl("/events/here-and-now?ref=xyz789#tickets") });
    });

    it("opens the app's seat picker for a seated event on sale, closing the Tickets sheet over it", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now", seating: { version: 1 }, ticketTypes: [ticket({ seated: true })] }));
      await pressInSheet(/^Choose seats/);
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/seats/[slug]", params: { slug: "here-and-now" } });
      expect(openBrowser).not.toHaveBeenCalled();
      // The sheet is a Modal: left open, it would sit over the picker.
      expect(screen.queryByTestId("buy-panel")).toBeNull();
    });

    it("keeps a tracking code for the seat picker's checkout (never in the route)", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now", seating: { version: 1 }, ticketTypes: [ticket({ seated: true })] }), { ref: "abc234" });
      await pressInSheet(/^Choose seats/);
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/seats/[slug]", params: { slug: "here-and-now" } });
      expect(trackingRefs.get(eventId(1))).toBe("abc234");
    });

    it("sends a sold-out seated event to its waitlist, never the seat picker", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now", soldOut: true, seating: { version: 1 }, ticketTypes: [ticket({ seated: true, soldOut: true })] }));
      const panel = await buyPanel();
      expect(panel.queryByRole("button", { name: /^Choose seats/ })).toBeNull();
      expect(mockPush).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: "/seats/[slug]" }));
    });

    it("has no Get tickets and no price once the event has ended", async () => {
      jest.setSystemTime(Date.parse("2026-11-15T00:00:00.000Z"));
      await openEvent(publicEvent(1, { title: "Last week" }));
      expect(await screen.findByRole("header", { name: "Last week" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /tickets|seats|checkout/i })).toBeNull();
      expect(screen.queryByText(/A\$/)).toBeNull();
      expect(screen.queryByText("This event has ended.")).toBeNull();
      // App v8 G1's bar: the night is over, and Follow host for the next one.
      expect(screen.getByText("This night’s over.")).toBeTruthy();
      // Two Follows (the host row's and the bar's), both naming the host.
      expect(screen.getAllByRole("button", { name: /^Follow / })).toHaveLength(2);
      expect(screen.getByText("Follow host")).toBeTruthy();
    });

    it.each([
      [false, "row", "row"],
      [true, undefined, "column"],
    ])("with large text %s: the dots and the name, and the ended bar, are laid out to fit Bootzy's width", async (large, title, bar) => {
      mockLargeText = large;
      try {
        jest.setSystemTime(Date.parse("2026-11-15T00:00:00.000Z"));
        await openEvent(publicEvent(1, { title: "Last week" }));
        expect(await screen.findByRole("header", { name: "Last week" })).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByTestId("event-title").props.style).flexDirection).toBe(title);
        expect(StyleSheet.flatten(screen.getByTestId("ended-row").props.style).flexDirection).toBe(bar);
      } finally {
        mockLargeText = false;
      }
    });

    it.each([
      [false, "row"],
      [true, "column"],
    ])("with large text %s: the price has room beside or over Buy tickets, and never splits", async (large, direction) => {
      mockLargeText = large;
      try {
        await openEvent(publicEvent(1));
        expect(StyleSheet.flatten((await screen.findByTestId("price-row")).props.style).flexDirection).toBe(direction);
        await buyPanel();
        expect(StyleSheet.flatten(screen.getByTestId("sheet-total-row").props.style).flexDirection).toBe(direction);
      } finally {
        mockLargeText = false;
      }
    });

    it("an ended event's bar leads to the host's soonest other event", async () => {
      jest.setSystemTime(Date.parse("2026-11-15T00:00:00.000Z"));
      const later = publicEvent(3, { title: "January", startsAt: "2027-01-09T06:00:00.000Z", endsAt: "2027-01-09T10:00:00.000Z" });
      const next = publicEvent(2, { slug: "december", title: "December", startsAt: "2026-12-12T06:00:00.000Z", endsAt: "2026-12-12T10:00:00.000Z" });
      await openEvent(publicEvent(1, { title: "Last week" }), {}, { hostEvents: [publicEvent(1), later, next] });
      const link = await screen.findByRole("link", { name: "Next one: Sat 12 Dec, December" });
      await fireEvent.press(link);
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "december" } });
    });

    it("an ended event's bar has no Next one when the host has nothing on, or it can't be read", async () => {
      jest.setSystemTime(Date.parse("2026-11-15T00:00:00.000Z"));
      await openEvent(publicEvent(1, { title: "Last week" }), {}, { hostEvents: [publicEvent(1)] });
      expect(await screen.findByText("This night’s over.")).toBeTruthy();
      expect(screen.queryByText(/^Next one/)).toBeNull();
      await screen.unmount();
      await openEvent(publicEvent(1, { title: "Last week" }), {}, {
        hostEvents: () => {
          throw new ApiError(0, OFFLINE_MESSAGE);
        },
      });
      expect(await screen.findByText("This night’s over.")).toBeTruthy();
      expect(screen.queryByText(/^Next one/)).toBeNull();
    });

    it("reads the host's page once, for everything on the page that uses it", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      expect(paths().filter((path) => path === `/organisers/${HOST_ID}/profile`)).toHaveLength(1);
    });

    it("counts an external event's tap before opening its host's ticket site", async () => {
      const order: string[] = [];
      openBrowser.mockImplementationOnce(async () => {
        order.push("browser");
        return { type: WebBrowser.WebBrowserResultType.DISMISS };
      });
      await openEvent(publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }));
      const request = mockApi.request;
      mockApi.request = async (path, options) => {
        if (path.endsWith("/outbound")) order.push("outbound");
        return request(path, options);
      };
      // On the page and beside the action bar's button.
      expect(await screen.findAllByText("Tickets are sold on the host’s site.")).toHaveLength(2);
      await fireEvent.press(await buyButton("Buy tickets"));
      expect(openBrowser).toHaveBeenCalledWith("https://tickets.example/x");
      expect(order).toEqual(["outbound", "browser"]);
      expect(paths()).toContain(`/events/${eventId(1)}/outbound`);
    });

    it("has no Get tickets for an external event whose ticket link isn't https", async () => {
      await openEvent(publicEvent(1, { title: "Elsewhere", ticketingMode: "external", ticketTypes: [], externalTicketUrl: "http://tickets.example/x" }));
      expect(await screen.findByRole("header", { name: "Elsewhere" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /tickets/i })).toBeNull();
    });

    it("says so at once when a host's ticket site can't open, every time", async () => {
      openBrowser.mockRejectedValueOnce(new Error("no browser")).mockRejectedValueOnce(new Error("no browser"));
      await openEvent(publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }));
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      await fireEvent.press(await buyButton("Buy tickets"));
      expect(await screen.findByText(OPEN_FAILED_MESSAGE)).toBeTruthy();
      // iOS has no live regions: the alert role alone isn't said.
      expect(announce).toHaveBeenCalledWith(OPEN_FAILED_MESSAGE);
      await fireEvent.press(await buyButton("Buy tickets"));
      await act(async () => undefined);
      expect(announce.mock.calls.filter(([message]) => message === OPEN_FAILED_MESSAGE)).toHaveLength(2);
    });
  });

  it("says when the event isn't available, with no Share or Save, and goes back to Scene", async () => {
    await openEvent(() => {
      throw new ApiError(404, "Event not found.");
    });
    expect(await screen.findByRole("header", { name: "This event isn’t available" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Share/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Back to Scene" }));
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("treats a slug that isn't one as not found, with no request", async () => {
    await openEvent(publicEvent(1), { slug: "../door" });
    expect(await screen.findByRole("header", { name: "This event isn’t available" })).toBeTruthy();
    expect(mockApi.calls).toEqual([]);
  });

  it("opens a cached event offline with no refresh notice: the first read behind the copy is quiet", async () => {
    eventCache.seedFromList([adaptPublicEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }))], NOW - 60_000);
    await openEvent(() => {
      throw new ApiError(0, OFFLINE_MESSAGE);
    });
    expect(screen.getByRole("header", { name: "Here & Now" })).toBeTruthy();
    await act(async () => undefined);
    expect(paths().filter((path) => path.startsWith("/events/slug/"))).toHaveLength(1);
    expect(screen.queryByLabelText("Couldn’t refresh. Pull down to try again.")).toBeNull();
    expect(screen.getByRole("header", { name: "Here & Now" })).toBeTruthy();
  });

  it("keeps the event with a notice when a pull to refresh fails, and its Try again reads it", async () => {
    let fail = false;
    await openEvent(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return publicEvent(1, { slug: "here-and-now", title: "Here & Now" });
    });
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    await act(async () => undefined);
    fail = true;
    const [scroll] = screen.container.queryAll((node) => isValidElement(node.props.refreshControl));
    const pull: unknown = scroll?.props.refreshControl;
    if (!isValidElement<RefreshControlProps>(pull) || !pull.props.onRefresh) throw new Error("expected pull to refresh");
    const onRefresh = pull.props.onRefresh;
    await act(async () => onRefresh());
    // A button as well as the pull (WCAG 2.5.1: no path gesture is the only way).
    expect(await screen.findByLabelText("Couldn’t refresh.")).toBeTruthy();
    const reads = paths().filter((path) => path.startsWith("/events/slug/")).length;
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await act(async () => undefined);
    expect(paths().filter((path) => path.startsWith("/events/slug/")).length).toBe(reads + 1);
    expect(screen.queryByLabelText("Couldn’t refresh.")).toBeNull();
    expect(screen.getByRole("header", { name: "Here & Now" })).toBeTruthy();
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

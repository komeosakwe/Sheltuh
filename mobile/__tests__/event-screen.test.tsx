import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { isValidElement } from "react";
import { AccessibilityInfo, AppState, Platform, Share, type AppStateStatus, type RefreshControlProps } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type ApiClient, type RequestOptions } from "~/api/client";
import EventScreen from "~/app/(fan)/events/[slug]";
import HostScreen from "~/app/(fan)/organisers/[organiserId]";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { viewBeacons } from "~/fan/beacons";
import { DETAILS_TOGGLE_LABEL, OPEN_FAILED_MESSAGE } from "~/fan/BuyBar";
import { checkoutSelections } from "~/fan/checkout/checkout-store";
import { checkoutLook } from "~/fan/checkout/options";
import { CHOOSE_AGAIN_ON_WEB } from "~/fan/checkout/selection";
import { eventCache } from "~/fan/event-cache";
import { SHARE_FAILED_MESSAGE } from "~/fan/share";
import { LINK_FAILED_MESSAGE } from "~/fan/open-link";
import { WAITLIST_NOTE } from "~/fan/checkout/WaitlistAction";
import { CHOOSE_AT_CHECKOUT } from "~/fan/ticket-panel";
import { FEE_INCLUDED_NOTE } from "~/fan/TicketList";
import { trackingRefs } from "~/fan/tracking-refs";
import { adaptPublicEvent, eventZone, formatAud, FREE_TICKETS_LIMIT_TEXT, formatEventPageWhen, getTicketBuyerTotalCents, REFUND_ACL_STATEMENT, type GoingSummary, type PublicEvent, type PublicOrganiserProfile } from "~/shared";
import { brand, dark, fanLook, radius, type FanLook } from "~/theme/tokens";
import { siteUrl } from "~/ui/legal";
import { eventId, fakeApi, HOST_ID, publicEvent, ticket, type Call } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ getState: () => undefined }),
}));
jest.mock("expo-web-browser", () => ({
  openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })),
  WebBrowserResultType: { DISMISS: "dismiss" },
}));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));

let mockApi: ApiClient & { calls: Call[] };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);

/** Wed 11 Nov 2026, noon in Melbourne: before the fixture's Sat 14 Nov. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

const OPEN_GOING: GoingSummary = { count: 113, closed: false, countHidden: false };

interface Answers {
  /** The event, or a function (throw to fail; never resolve to stay loading). */
  event: PublicEvent | (() => unknown);
  going?: GoingSummary | (() => unknown);
}

function route({ event, going = OPEN_GOING }: Answers) {
  return (path: string, options: RequestOptions = {}) => {
    // A signed-in account's own reads and its Save.
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path.endsWith("/favourite")) return { favourited: options.method === "PUT" };
    if (path.startsWith("/events/slug/")) return typeof event === "function" ? event() : event;
    if (path.endsWith("/going") || path.endsWith("/external-going")) return typeof going === "function" ? going() : going;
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

/** The event page's date line for `event`, as formatEventPageWhen writes it. */
function pageWhen(event: PublicEvent): string {
  const adapted = adaptPublicEvent(event);
  return formatEventPageWhen(adapted.startsAt, adapted.endsAt, eventZone(adapted.timeZone));
}

/** The looks as shipped: a test that flips one (fanLook) gets them back after it. */
const LOOK: FanLook = { ...fanLook };
const buyButton = (name: RegExp | string = /^(Buy tickets|Choose seats|Checkout)/) => screen.findByRole("button", { name });
/** The page's Tickets section (the buy panel below the page lists the tiers too). */
const ticketList = async () => within(await screen.findByTestId("ticket-list"));
/** The buy panel at the bottom. */
const buyPanel = async () => within(await screen.findByTestId("buy-panel"));
/** The total line above Checkout is hidden from screen readers (the button's hint says it): seen, not read. */
const HIDDEN = { includeHiddenElements: true };

describe("the event page", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    viewBeacons.clear();
    trackingRefs.clear();
    checkoutSelections.clearAll();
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

  it("shows the date in orange (fanLook.factTone, as B1)", async () => {
    await openEvent(publicEvent(1, { title: "Here & Now" }));
    await screen.findByRole("header", { name: "Here & Now" });
    expect(screen.getByText(pageWhen(publicEvent(1)))).toHaveStyle({ color: brand.signal });
  });

  it("shows the date in white the brand's way (factTone foreground)", async () => {
    fanLook.factTone = "foreground";
    await openEvent(publicEvent(1, { title: "Here & Now" }));
    await screen.findByRole("header", { name: "Here & Now" });
    expect(screen.getByText(pageWhen(publicEvent(1)))).toHaveStyle({ color: dark.foreground });
  });

  describe("Hosted by", () => {
    it("names the host and opens their page", async () => {
      await openEvent(publicEvent(1, { organiserName: "Here & Now Collective" }));
      await fireEvent.press(await screen.findByRole("link", { name: "Hosted by Here & Now Collective" }));
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/organisers/[organiserId]", params: { organiserId: HOST_ID } });
    });

    it("draws the host's logo as a circle (fanLook.thumbShape, the Figma)", async () => {
      await openEvent(publicEvent(1, { organiserName: "Here & Now Collective" }));
      await screen.findByRole("link", { name: "Hosted by Here & Now Collective" });
      expect(screen.getByTestId("host-logo", { includeHiddenElements: true })).toHaveStyle({ width: 40, height: 40, borderRadius: 20 });
    });

    it("draws it radius 8 the brand's way (thumbShape control)", async () => {
      fanLook.thumbShape = "control";
      await openEvent(publicEvent(1, { organiserName: "Here & Now Collective" }));
      await screen.findByRole("link", { name: "Hosted by Here & Now Collective" });
      expect(screen.getByTestId("host-logo", { includeHiddenElements: true })).toHaveStyle({ borderRadius: radius.control });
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

    it.each([
      ["closed", { count: 0, closed: true, countHidden: false }],
      ["withheld below 3", { count: 0, closed: false, countHidden: true }],
    ])("shows nothing when %s", async (_, going) => {
      await openEvent(publicEvent(1, { title: "Quiet" }), {}, { going });
      await screen.findByRole("header", { name: "Quiet" });
      await act(async () => undefined);
      expect(paths()).toContain(`/events/${eventId(1)}/going`);
      expect(screen.queryByText(/ going$/)).toBeNull();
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

  describe("About", () => {
    it("shows the host's formatting, with only https links, opening in the in-app browser", async () => {
      await openEvent(publicEvent(1, { description: "A **phone-free** night.\n\nMore at https://example.com/more. Old: http://example.com/old" }));
      expect(await screen.findByRole("header", { name: "About" })).toBeTruthy();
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
      expect(await screen.findByRole("header", { name: "Good to know" })).toBeTruthy();
      expect(screen.getByLabelText("Age: 18+ · bring photo ID")).toBeTruthy();
      expect(screen.getByLabelText(/^Refunds: Refunds available until .* \(2 days before the event\)\.$/)).toBeTruthy();
      expect(screen.getByText(REFUND_ACL_STATEMENT)).toBeTruthy();
    });

    it("says no refunds for change of mind by default", async () => {
      await openEvent(publicEvent(1));
      expect(await screen.findByLabelText("Refunds: No refunds for change of mind.")).toBeTruthy();
    });

    it("has no refund row for a free event, and no section without rows", async () => {
      await openEvent(publicEvent(1, { title: "Free night", ticketTypes: [ticket({ priceCents: 0 })] }));
      await screen.findByRole("header", { name: "Free night" });
      expect(screen.queryByRole("header", { name: "Good to know" })).toBeNull();
      expect(screen.queryByText(REFUND_ACL_STATEMENT)).toBeNull();
    });
  });

  describe("Tickets", () => {
    it("lists each tier at its all-inclusive price, never a fee figure", async () => {
      await openEvent(
        publicEvent(1, {
          ticketTypes: [
            ticket({ id: "a", name: "Early", priceCents: 2300, remaining: 3 }),
            ticket({ id: "b", name: "Door", priceCents: 3000, soldOut: true }),
            ticket({ id: "c", name: "Second release", priceCents: 2800, opensAfter: { ticketTypeId: "a", name: "Early" } }),
          ],
        }),
      );
      expect(await screen.findByRole("header", { name: "Tickets" })).toBeTruthy();
      const list = await ticketList();
      expect(list.getByLabelText("Early, A$24.88, Only 3 left.")).toBeTruthy();
      expect(list.getByLabelText("Door, Sold out")).toBeTruthy();
      expect(list.getByLabelText(/^Second release, A\$\d+\.\d\d, Opens after Early$/)).toBeTruthy();
      expect(list.getByText(FEE_INCLUDED_NOTE)).toBeTruthy();
      expect(list.queryByText(/booking fee$/)).toBeNull();
      expect(screen.queryByText(/\+ A\$/)).toBeNull();
    });

    it("says what a group tier's price buys, as the web does", async () => {
      const group = ticket({ id: "g", name: "Group of 4", priceCents: 8000, admits: 4, quantityAvailable: 40 });
      await openEvent(publicEvent(1, { ticketTypes: [group] }));
      const [adapted] = adaptPublicEvent(publicEvent(1, { ticketTypes: [group] })).ticketTypes;
      if (!adapted) throw new Error("expected a ticket type");
      const total = formatAud(getTicketBuyerTotalCents(adapted));
      const list = await ticketList();
      expect(list.getByLabelText(`Group of 4, ${total} for 4, 4 tickets`)).toBeTruthy();
      expect(list.getByText(`${total} for 4`)).toBeTruthy();
    });

    it("says how few are left and the per-booking limit when both bite", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Early", priceCents: 2300, remaining: 9 })] }));
      expect((await ticketList()).getByLabelText("Early, A$24.88, Only 9 left. Up to 8 per booking.")).toBeTruthy();
    });

    it("shows the ticket price alone when the host pays the booking fee", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Absorbed", priceCents: 2300, feePolicy: "organiser-absorbs" })] }));
      const list = await ticketList();
      expect(list.getByLabelText(`Absorbed, ${formatAud(2300)}`)).toBeTruthy();
      expect(list.getByText(FEE_INCLUDED_NOTE)).toBeTruthy();
    });

    it("says a free event's tickets are free, with no booking fee line", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ priceCents: 0 })] }));
      expect((await ticketList()).getByLabelText("General admission, Free")).toBeTruthy();
      expect(screen.queryByText(FEE_INCLUDED_NOTE)).toBeNull();
    });

    it("says tickets aren't on sale yet without ticket types", async () => {
      await openEvent(publicEvent(1, { title: "Soon", ticketTypes: [] }));
      expect(await screen.findByText("Tickets aren’t on sale yet.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /tickets/i })).toBeNull();
    });
  });

  describe("Location", () => {
    it("opens the location sheet from its card", async () => {
      await openEvent(publicEvent(1));
      await fireEvent.press(await screen.findByRole("button", { name: /^Location, Interconnect Studio/ }));
      expect(await screen.findByRole("button", { name: "Copy address" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Get directions" })).toBeTruthy();
    });

    it("isn't there when there's nothing to route to", async () => {
      await openEvent(publicEvent(1, { title: "Nowhere", venueName: "", venueAddress: "", suburb: "" }));
      await screen.findByRole("header", { name: "Nowhere" });
      expect(screen.queryByRole("header", { name: "Location" })).toBeNull();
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

  describe("Save in the header", () => {
    it("reads Back, Share, then Save, before the page", async () => {
      await openEvent(publicEvent(1, { title: "Here & Now" }));
      await screen.findByRole("header", { name: "Here & Now" });
      const buttons = screen.getAllByRole("button").map((button) => button.props.accessibilityLabel as string);
      expect(buttons.slice(0, 3)).toEqual(["Back", "Share Here & Now", "Save Here & Now"]);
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
    // The total in the button, as the app's own checkout shows it; "while Checkout opens the web" below covers today's.
    beforeEach(() => {
      checkoutLook.opensWeb = false;
    });
    afterEach(() => {
      checkoutLook.opensWeb = true;
    });

    it("while Checkout opens the web, says plain Checkout and that the tickets are chosen again there", async () => {
      checkoutLook.opensWeb = true;
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Second release", priceCents: 2300 })] }));
      const panel = await buyPanel();
      const checkout = panel.getByRole("button", { name: "Checkout" });
      expect(checkout).toHaveProp("accessibilityHint", "Includes A$1.88 in booking fees. Opens checkout in a browser");
      expect(panel.queryByRole("button", { name: /Checkout · / })).toBeNull();
      expect(panel.getByText(CHOOSE_AGAIN_ON_WEB)).toHaveStyle({ color: dark.muted });
    });

    it("heads the panel \"Tickets\", said as the heading Buy tickets", async () => {
      await openEvent(publicEvent(1));
      const panel = await buyPanel();
      expect(panel.getByRole("header", { name: "Buy tickets" })).toHaveTextContent("Tickets");
    });
    it("starts a lone ticket type at 1, its total in Checkout and the fee stated once, never price + fee", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Second release", priceCents: 2300 })] }));
      const panel = await buyPanel();
      // A$23 + 6% (A$1.38) + A$0.50 = A$24.88, from lib/fees.ts.
      expect(panel.getByText("Tickets")).toBeTruthy();
      expect(panel.getByLabelText("Second release, A$24.88")).toBeTruthy();
      expect(panel.getByText("A$24.88")).toHaveStyle({ color: dark.foreground });
      expect(panel.getByText("Includes A$1.88 in booking fees.", HIDDEN)).toHaveStyle({ color: dark.muted });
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
      expect(panel.getByText("No booking fee.", HIDDEN)).toBeTruthy();
      expect(panel.getByRole("button", { name: "Checkout · Free" })).toHaveProp("accessibilityHint", "No booking fee. Opens checkout");
    });

    it("has no booking fee when the host pays it", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Absorbed", priceCents: 2300, feePolicy: "organiser-absorbs" })] }));
      const panel = await buyPanel();
      expect(panel.getByLabelText("Absorbed, A$23")).toBeTruthy();
      expect(panel.getByText("No booking fee.", HIDDEN)).toBeTruthy();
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
        DETAILS_TOGGLE_LABEL,
        "Remove one Early",
        "Add one Early",
        "Remove one Absorbed",
        "Add one Absorbed",
        "Remove one Community",
        "Add one Community",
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
      expect(panel.getByRole("button", { name: "Checkout · A$57.18" })).toBeTruthy();
      expect(panel.getByText("Includes A$4.18 in booking fees.", HIDDEN)).toBeTruthy();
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

    it("collapses to the button alone and back, saying whether the details show", async () => {
      const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
      /** The element screen-reader focus was last sent to, by its accessibility label. */
      const focusedLabel = () => (focus.mock.lastCall?.[0] as { props?: { accessibilityLabel?: string } } | undefined)?.props?.accessibilityLabel;
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ name: "Second release" })] }));
      const panel = await buyPanel();
      const toggle = panel.getByRole("button", { name: DETAILS_TOGGLE_LABEL });
      expect(toggle).toHaveProp("accessibilityState", { expanded: true });

      await act(async () => jest.advanceTimersByTime(20));
      focus.mockClear();
      await fireEvent.press(toggle);
      // The chevron moved rows (a new element): focus is put back on it, not lost.
      await act(async () => jest.advanceTimersByTime(20));
      expect(focus).toHaveBeenCalledTimes(1);
      expect(focusedLabel()).toBe(DETAILS_TOGGLE_LABEL);
      expect(panel.queryByLabelText(/^Second release, /)).toBeNull();
      expect(panel.queryByText(/booking fees/, HIDDEN)).toBeNull();
      expect(panel.getByRole("button", { name: DETAILS_TOGGLE_LABEL })).toHaveProp("accessibilityState", { expanded: false });
      expect(panel.getByRole("button", { name: "Checkout · A$24.88" })).toBeTruthy();

      await fireEvent.press(panel.getByRole("button", { name: DETAILS_TOGGLE_LABEL }));
      expect(panel.getByLabelText("Second release, A$24.88")).toBeTruthy();
      await act(async () => jest.advanceTimersByTime(20));
      expect(focus).toHaveBeenCalledTimes(2);
      expect(focusedLabel()).toBe(DETAILS_TOGGLE_LABEL);
    });

    it("is a dark card with the surface border, its tiers above a single orange button", async () => {
      await openEvent(publicEvent(1));
      expect(await screen.findByTestId("buy-panel")).toHaveStyle({ backgroundColor: dark.card, borderColor: dark.surfaceBorder });
    });

    it("is the button alone for an external event: no tiers of ours, no chevron", async () => {
      await openEvent(publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }));
      const panel = await buyPanel();
      expect(panel.getAllByRole("button").map((button) => button.props.accessibilityLabel)).toEqual(["Buy tickets"]);
    });

    it("names the ticketing site over an external event's button, and the button says it leaves the app", async () => {
      await openEvent(
        publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://www.ticketmaster.com.au/event/13006263" }),
      );
      const panel = await buyPanel();
      expect(panel.getByTestId("external-site-note")).toHaveTextContent("Tickets are sold on Ticketmaster.");
      const button = panel.getByRole("button", { name: "Buy tickets" });
      expect(button.props.accessibilityHint).toBe("Opens Ticketmaster in a browser");
    });

    it("says the host's site for an external event on a site it doesn't know", async () => {
      await openEvent(publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }));
      const panel = await buyPanel();
      expect(panel.getByTestId("external-site-note")).toHaveTextContent("Tickets are sold on the host’s site.");
      expect(panel.getByRole("button", { name: "Buy tickets" }).props.accessibilityHint).toBe("Opens the host’s site in a browser");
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

    it("keeps a seated event's tiers and its Choose seats button, with no steppers (until the app has seats)", async () => {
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
      expect(openBrowser).toHaveBeenCalledWith(siteUrl("/events/here-and-now/seats"));
    });
  });

  describe("Get tickets", () => {
    it("opens the web's ticket section in the in-app browser, then reads the event again", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now" }));
      await fireEvent.press(await buyButton("Checkout"));
      expect(openBrowser).toHaveBeenCalledWith(siteUrl("/events/here-and-now#tickets"));
      expect(paths().filter((path) => path.startsWith("/events/slug/"))).toEqual(["/events/slug/here-and-now", "/events/slug/here-and-now"]);
    });

    it("on Android (the browser's promise settles as it opens) reads again only when the app is back in front", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      const listeners: ((state: AppStateStatus) => void)[] = [];
      jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
        if (type === "change") listeners.push(listener);
        return { remove: () => undefined };
      });
      await openEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }));
      await fireEvent.press(await buyButton());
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
      await fireEvent.press(await buyButton());
      expect(openBrowser).toHaveBeenLastCalledWith(siteUrl("/events/here-and-now?ref=abc234#tickets"));

      await openEvent(publicEvent(2, { slug: "over-there" }), { ref: "../door" });
      await fireEvent.press(await buyButton());
      expect(openBrowser).toHaveBeenLastCalledWith(siteUrl("/events/over-there#tickets"));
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
      await fireEvent.press(await buyButton());
      expect(openBrowser).toHaveBeenLastCalledWith(siteUrl("/events/here-and-now?ref=abc234#tickets"));
    });

    it("never sends one event's tracking code with another's checkout", async () => {
      await openEvent(publicEvent(1, { slug: "here-and-now" }), { ref: "abc234" });
      await screen.findByRole("header", { name: "Event 1" });
      await openEvent(publicEvent(2, { slug: "over-there" }));
      await fireEvent.press(await buyButton());
      expect(openBrowser).toHaveBeenLastCalledWith(siteUrl("/events/over-there#tickets"));
    });

    it("uses the newest valid code for an event, and keeps it over a malformed one", async () => {
      const event = publicEvent(1, { slug: "here-and-now", title: "Here & Now" });
      for (const ref of ["abc234", "xyz789", "../door"]) {
        await openEvent(event, { ref });
        await screen.findByRole("header", { name: "Here & Now" });
      }
      await fireEvent.press(await buyButton());
      expect(openBrowser).toHaveBeenLastCalledWith(siteUrl("/events/here-and-now?ref=xyz789#tickets"));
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

    it("says plain Checkout for a free event while it opens the web", async () => {
      await openEvent(publicEvent(1, { ticketTypes: [ticket({ priceCents: 0 })] }));
      expect(await buyButton("Checkout")).toHaveProp("accessibilityHint", "No booking fee. Opens checkout in a browser");
    });

    it("has no Get tickets and no price once the event has ended", async () => {
      jest.setSystemTime(Date.parse("2026-11-15T00:00:00.000Z"));
      await openEvent(publicEvent(1, { title: "Last week" }));
      expect(await screen.findByRole("header", { name: "Last week" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /tickets|seats|checkout/i })).toBeNull();
      expect(screen.queryByText(/A\$/)).toBeNull();
      expect(screen.getByText("This event has ended.")).toBeTruthy();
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
      // On the page and over the button.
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

    it("says so at once when checkout can't open, every time", async () => {
      openBrowser.mockRejectedValueOnce(new Error("no browser")).mockRejectedValueOnce(new Error("no browser"));
      await openEvent(publicEvent(1));
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      await fireEvent.press(await buyButton());
      expect(await screen.findByText(OPEN_FAILED_MESSAGE)).toBeTruthy();
      // iOS has no live regions: the alert role alone isn't said.
      expect(announce).toHaveBeenCalledWith(OPEN_FAILED_MESSAGE);
      await fireEvent.press(await buyButton());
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

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { useKeepAwake } from "expo-keep-awake";
import type { ReactNode } from "react";
import { AccessibilityInfo, Alert, Linking, Share, StyleSheet, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, type ApiClient, type RequestOptions } from "~/api/client";
import { AuthContext, type AuthContextValue, type AuthState } from "~/auth/AuthProvider";
import type { MemberCalls } from "~/fan/member/member-store";
import { MemberProvider } from "~/fan/member/MemberProvider";
import { useConfirmEmailGate } from "~/fan/member/useConfirmEmailGate";
import { TicketScreen } from "~/fan/tickets/TicketScreen";
import { TicketsScreen } from "~/fan/tickets/TicketsScreen";
import { peopleStore } from "~/fan/people/people-store";
import type { TicketsCache } from "~/fan/tickets/tickets-cache";
import { chooseTicket, chosenTicket, clearTicketsStore } from "~/fan/tickets/tickets-store";
import { orderView } from "~/fan/tickets/ticket-view";
import { useTicketsRow } from "~/fan/tickets/useTicketsRow";
import type { CustomerOrder, MyTicketOrderItem, MyTicketsPage } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { siteUrl } from "~/ui/legal";
import { fakeAuth } from "./fake-auth";
import { eventId, publicEvent } from "./fan-fixtures";

const mockRouter = { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useIsFocused: () => true }));
let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));
jest.mock("expo-keep-awake", () => ({ useKeepAwake: jest.fn() }));

const mockRequest = jest.fn<Promise<unknown>, [string, RequestOptions | undefined]>();
const mockApi: ApiClient = {
  origin: "https://sheltuh.example",
  request: <T,>(path: string, options?: RequestOptions) => mockRequest(path, options) as Promise<T>,
  assetUrl: (path) => (path ? `https://sheltuh.example${path}` : undefined),
};
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));
// The phone's cache is injected per test; the device one (keychain, files) is never touched.
jest.mock("~/fan/tickets/device", () => ({ deviceTicketsCache: () => mockNoCache }));
// Saving the next events' tickets as the list loads has its own tests (save-ahead.test.ts): here, only the screens' reads.
jest.mock("~/fan/tickets/save-ahead", () => ({ saveTicketsAhead: jest.fn(async () => undefined) }));
const mockNoCache: TicketsCache = memoryCache();

const SIGNED_IN: AuthState = { status: "signed-in", userId: "acct-1", email: "fan@example.com", isAdmin: false, emailConfirmed: true };
const ORDER_ID = `ord_${"a".repeat(32)}`;

const ITEM: MyTicketOrderItem = {
  kind: "order",
  section: "upcoming",
  orderId: ORDER_ID,
  status: "paid",
  totalCents: 4976,
  ticketCount: 2,
  heldCount: 2,
  pendingCount: 0,
  checkedInCount: 0,
  ticketTypeName: "General",
  eventTitle: "Neon Static",
  eventListed: true,
  eventSlug: "neon-static",
  eventStartsAt: "2026-12-19T09:00:00Z",
  eventEndsAt: "2026-12-19T13:00:00Z",
  venueName: "The Tote",
};
const PAST: MyTicketOrderItem = { ...ITEM, orderId: `ord_${"b".repeat(32)}`, section: "past", eventTitle: "Old Night" };
const PAGE: MyTicketsPage = { items: [ITEM, PAST], counts: { upcoming: 1, past: 1 } };

const ORDER: CustomerOrder = {
  status: "paid",
  reference: "#7C1F2E0A",
  eventTitle: "Neon Static",
  eventListed: true,
  eventSlug: "neon-static",
  eventStartsAt: "2026-12-19T09:00:00Z",
  eventEndsAt: "2026-12-19T13:00:00Z",
  venueName: "The Tote",
  buyerName: "Alex",
  subtotalCents: 4600,
  buyerFeeCents: 376,
  totalCents: 4976,
  tickets: [
    { ticketCode: "7KQM-2HXD", ticketTypeName: "General", checkedInAt: null, ticketNumber: 1 },
    { ticketCode: "8LRN-3JYE", ticketTypeName: "General", checkedInAt: "2026-12-19T09:30:00Z", ticketNumber: 2 },
  ],
};

function memoryCache(): TicketsCache & { lists: Map<string | null, MyTicketsPage & { savedAt: number }>; views: Map<string, ReturnType<typeof orderView>> } {
  const lists = new Map<string | null, MyTicketsPage & { savedAt: number }>();
  const views = new Map<string, ReturnType<typeof orderView>>();
  return {
    lists,
    views,
    epoch: () => 0,
    readList: jest.fn(async (account: string | null) => {
      const saved = lists.get(account);
      return saved ? { items: saved.items, counts: saved.counts, savedAt: saved.savedAt } : null;
    }),
    writeList: jest.fn(async (account: string, page: Pick<MyTicketsPage, "items" | "counts">) => {
      lists.set(account, { ...page, savedAt: 0 });
    }),
    readView: jest.fn(async (_account: string | null, key: string) => {
      const view = views.get(key);
      return view ? { view, savedAt: Date.parse("2026-11-14T08:41:00Z") } : null;
    }),
    writeView: jest.fn(async (_account: string, key: string, view) => {
      if (view.kind === "order") views.set(key, view);
    }),
    dropView: jest.fn(async (_account: string, key: string) => {
      views.delete(key);
    }),
    wipe: jest.fn(async () => {
      lists.clear();
      views.clear();
    }),
  };
}

function wrap(children: ReactNode, auth: AuthContextValue) {
  return (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AuthContext.Provider value={auth}>
        <PaletteScope palette={dark}>{children}</PaletteScope>
      </AuthContext.Provider>
    </SafeAreaProvider>
  );
}

// The saved times are in November 2026, and a date in the current year is shown without its year: pin only the clock's
// date (timers stay real) so the expected text doesn't change when the year does.
const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const RealDate = Date;
class PinnedDate extends RealDate {
  constructor(...args: ConstructorParameters<DateConstructor> | []) {
    if (args.length === 0) super(NOW);
    else super(...(args as ConstructorParameters<DateConstructor>));
  }
  static now() {
    return NOW;
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRequest.mockReset();
  clearTicketsStore();
  global.Date = PinnedDate as DateConstructor;
});
afterEach(() => {
  global.Date = RealDate;
  jest.restoreAllMocks();
});

describe("Tickets list", () => {
  it("lists Upcoming then Past, says the load once, saves the first page, and opens a ticket held in memory", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
    const cache = memoryCache();
    mockRequest.mockResolvedValue(PAGE);
    await render(wrap(<TicketsScreen cache={cache} />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByRole("header", { name: "Upcoming, 1" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Past, 1" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Tickets" })).toBeTruthy();
    expect(mockRequest).toHaveBeenCalledWith("/me/tickets", expect.anything());
    expect(announce).toHaveBeenCalledWith("Your tickets: 1 upcoming, 1 past.", { queue: true });
    expect(cache.writeList).toHaveBeenCalledWith("acct-1", PAGE, 0);
    const row = screen.getByRole("link", { name: /^Neon Static, .*The Tote, 2 tickets$/ });
    expect(row.props.accessibilityHint).toBe("Opens your tickets");
    await fireEvent.press(row);
    // No order id in the route: the ticket is in memory, for this account only.
    expect(mockRouter.push).toHaveBeenCalledWith("/tickets/view");
    expect(chosenTicket("acct-1")).toEqual(ITEM);
    expect(chosenTicket("acct-2")).toBeNull();
  });

  it("doesn't say the same counts again when a read changes nothing, and says the saved list's notice once", async () => {
    const queued = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
    mockRequest.mockResolvedValue(PAGE);
    await render(wrap(<TicketsScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    await screen.findByRole("header", { name: "Upcoming, 1" });
    await act(async () => screen.getByTestId("tickets-list").props.refreshControl.props.onRefresh());
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
    expect(queued.mock.calls.filter(([words]) => words === "Your tickets: 1 upcoming, 1 past.")).toHaveLength(1);
  });

  it("with a stored session that can't be refreshed, the saved list's notice says Offline (and iOS hears it once)", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    const cache = memoryCache();
    cache.lists.set("acct-1", { ...PAGE, savedAt: Date.parse("2026-11-14T08:41:00Z") });
    mockRequest.mockRejectedValue(new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again."));
    await render(wrap(<TicketsScreen cache={cache} />, fakeAuth({ status: "offline", userId: "acct-1" })));
    const text = "Offline. Showing tickets saved on this phone, updated Sat 14 Nov, 7:41 pm.";
    expect(await screen.findByText(text)).toBeTruthy();
    expect(announce.mock.calls.filter(([words]) => words === text)).toHaveLength(1);
  });

  it("asks for the next page with the cursor at the list's end", async () => {
    mockRequest.mockResolvedValueOnce({ ...PAGE, items: [ITEM], nextCursor: "next-1" }).mockResolvedValueOnce({ items: [PAST], counts: PAGE.counts });
    await render(wrap(<TicketsScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    await screen.findByRole("header", { name: "Upcoming, 1" });
    await act(async () => screen.getByTestId("tickets-list").props.onEndReached());
    await waitFor(() => expect(mockRequest).toHaveBeenCalledWith("/me/tickets?cursor=next-1", expect.anything()));
    expect(await screen.findByRole("link", { name: /^Old Night/ })).toBeTruthy();
  });

  it("has an empty state that sends the fan to Scene", async () => {
    mockRequest.mockResolvedValue({ items: [], counts: { upcoming: 0, past: 0 } });
    await render(wrap(<TicketsScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByRole("header", { name: "No tickets yet" })).toBeTruthy();
    expect(screen.getByText("Tickets you get in the app or on sheltuh.com.au show up here.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Browse Scene" }));
    expect(mockRouter.navigate).toHaveBeenCalledWith("/");
  });

  it("offline, shows the saved list with when it was saved, and Try again", async () => {
    const cache = memoryCache();
    cache.lists.set("acct-1", { ...PAGE, savedAt: Date.parse("2026-11-14T08:41:00Z") });
    mockRequest.mockRejectedValue(new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again."));
    await render(wrap(<TicketsScreen cache={cache} />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByText("Couldn’t reach Sheltüh. Showing tickets saved on this phone, updated Sat 14 Nov, 7:41 pm.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Neon Static/ })).toBeTruthy();
    mockRequest.mockResolvedValue(PAGE);
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/^Couldn’t reach Sheltüh\./)).toBeNull());
  });

  it("offline with nothing saved says it couldn't load them", async () => {
    mockRequest.mockRejectedValue(new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again."));
    await render(wrap(<TicketsScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByRole("header", { name: "Couldn’t load your tickets" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("lets the API decide on the email: a session that still says unconfirmed gets its tickets once it is", async () => {
    mockRequest.mockResolvedValue(PAGE);
    await render(wrap(<TicketsScreen cache={memoryCache()} />, fakeAuth({ ...SIGNED_IN, emailConfirmed: false })));
    expect(await screen.findByRole("header", { name: "Upcoming, 1" })).toBeTruthy();
    expect(screen.queryByText("Confirm fan@example.com to see your tickets.")).toBeNull();
  });

  it("a 403 asks to confirm the email too", async () => {
    mockRequest.mockRejectedValue(new ApiError(403, "Verify your email."));
    await render(wrap(<TicketsScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByText("Confirm fan@example.com to see your tickets.")).toBeTruthy();
  });

  it("a 401 checks the session; signed out, it goes back to Me", async () => {
    mockRequest.mockRejectedValue(new ApiError(401, "Sign in."));
    const auth = fakeAuth(SIGNED_IN);
    const { rerender } = await render(wrap(<TicketsScreen cache={memoryCache()} />, auth));
    await waitFor(() => expect(auth.recheckSession).toHaveBeenCalled());
    await rerender(wrap(<TicketsScreen cache={memoryCache()} />, fakeAuth({ status: "signed-out" })));
    expect(mockRouter.back).toHaveBeenCalled();
  });
});

describe("Ticket", () => {
  afterEach(() => jest.useRealTimers());

  it("writes an order over A$999 with commas (H2)", async () => {
    chooseTicket("acct-1", ITEM);
    mockRequest.mockResolvedValue({ ...ORDER, subtotalCents: 209_000, buyerFeeCents: 126_400, totalCents: 335_400 });
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    await fireEvent.press(await screen.findByRole("button", { name: "More" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Order details" }));
    expect(screen.getByLabelText("2 × General, A$2,090.00")).toBeTruthy();
    expect(screen.getByLabelText("Booking fee, A$1,264.00")).toBeTruthy();
    expect(screen.getByLabelText("Total, A$3,354.00")).toBeTruthy();
  });

  it("with nothing chosen (restored here), goes to the list", async () => {
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    expect(mockRouter.replace).toHaveBeenCalledWith("/tickets");
  });

  it("reads the order with the account's token, draws each pass's QR and status, keeps the screen on, and saves it", async () => {
    // On the night (Sat 19 Dec, 9 pm in Melbourne), so the check-in reads as today's: "8:30 pm".
    jest.useFakeTimers({ now: Date.parse("2026-12-19T10:00:00.000Z"), doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    const cache = memoryCache();
    chooseTicket("acct-1", ITEM);
    mockRequest.mockResolvedValue(ORDER);
    await render(wrap(<TicketScreen cache={cache} />, fakeAuth(SIGNED_IN)));
    // App v8 F3's card: the title, the date and venue, then the holder, one stop for a screen reader.
    const words = await screen.findByLabelText("Neon Static, Sat 19 Dec · 8 pm, The Tote, Alex · 1 of 2");
    expect(words.props.accessibilityActions).toEqual([{ name: "next", label: "Next ticket" }]);
    expect(mockRequest).toHaveBeenCalledWith(`/orders/by-session/${ORDER_ID}`, expect.not.objectContaining({ auth: false }));
    // The card's QR is a button: it shows the QR full screen, at the scanning size.
    expect(screen.getAllByRole("button", { name: "QR code for ticket 7KQM-2HXD" })).toHaveLength(1);
    // The checked-in pass's faded QR says so.
    // (Its page isn't in view, so it's hidden from screen readers until the pager moves to it.)
    expect(screen.getAllByRole("button", { name: "QR code for ticket 8LRN-3JYE, checked in", includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getByText("Alex · 1 of 2")).toBeTruthy();
    expect(screen.getByText("Alex · 2 of 2", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText("Checked in 8:30 pm", { includeHiddenElements: true })).toBeTruthy();
    // The backup code is with the full-screen QR, not on the card.
    expect(screen.queryByLabelText("Backup code 7KQM-2HXD")).toBeNull();
    // App v8 F3's header: "Your tickets", and which ticket is in view (said in full).
    expect(screen.getByRole("header", { name: "Your tickets" })).toBeTruthy();
    expect(screen.getByText("1 of 2").props.accessibilityLabel).toBe("Ticket 1 of 2");
    expect(screen.getByText("Swipe for your next ticket")).toBeTruthy();
    expect(screen.queryByText("Show this at the door. Your screen stays on while it’s open.")).toBeNull();
    // The order's details are in More (H1): Order details (H2) and Ticket information (H3).
    expect(screen.queryByText("#7C1F2E0A · A$49.76 paid")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "More" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Order details" }));
    expect(screen.getByRole("header", { name: "Order details" })).toBeTruthy();
    // H2: the reference and state under the title, the event card, then the order's lines to the cent.
    expect(screen.getByText("#7C1F2E0A · Confirmed")).toBeTruthy();
    expect(within(screen.getByTestId("ticket-detail")).getByLabelText(/^Neon Static, .+, /)).toBeTruthy();
    expect(screen.getByText("Order")).toBeTruthy();
    expect(screen.getByLabelText("2 × General, A$46.00")).toBeTruthy();
    expect(screen.getByLabelText("Booking fee, A$3.76")).toBeTruthy();
    expect(screen.getByLabelText("Total, A$49.76")).toBeTruthy();
    // The event's card opens its page.
    await fireEvent.press(within(screen.getByTestId("ticket-detail")).getByRole("link", { name: /^Neon Static, / }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "neon-static" } });
    await fireEvent.press(screen.getByRole("button", { name: "More" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Ticket information" }));
    // H3: each ticket's state, name, type and backup code.
    expect(screen.getByText("Neon Static · 2 tickets")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.getByText("Checked in")).toBeTruthy();
    expect(screen.getAllByLabelText("Name on ticket, Alex")).toHaveLength(2);
    expect(screen.getAllByLabelText("Type, General")).toHaveLength(2);
    expect(screen.getByLabelText("Backup code, 8LRN-3JYE")).toBeTruthy();
    // Back returns to the menu, with what the API can't do yet going where it's dealt with today.
    await fireEvent.press(within(screen.getByTestId("ticket-detail")).getByRole("button", { name: "Back" }));
    for (const name of ["Refunds", "Cancel order", "Report this event"]) expect(await screen.findByRole("button", { name })).toBeTruthy();
    await fireEvent.press(screen.getAllByRole("button", { name: "Close" })[0] as never);
    expect(useKeepAwake).toHaveBeenCalledWith("ticket");
    expect(cache.writeView).toHaveBeenCalledWith("acct-1", `order:${ORDER_ID}`, orderView(ORDER), 0);
    // F3's bottom row: no Previous and Next buttons (they're the card's screen reader actions), Close goes back.
    expect(screen.queryByRole("button", { name: "Previous ticket" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next ticket" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it.each([
    ["with its event read: about that event", true],
    ["with its event not read (off the site, or no connection): by its slug", false],
  ])("Report this event opens the report page, %s", async (_, read) => {
    chooseTicket("acct-1", ITEM);
    mockRequest.mockImplementation(async (path) => {
      if (path.startsWith("/orders/")) return { ...ORDER, eventListed: read };
      if (read && path === "/events/slug/neon-static") return publicEvent(1, { slug: "neon-static", title: "Neon Static" });
      throw new ApiError(404, "Not found.");
    });
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    await screen.findByRole("button", { name: "QR code for ticket 7KQM-2HXD" });
    if (read) await screen.findByRole("button", { name: "Share Neon Static" });
    await fireEvent.press(screen.getByRole("button", { name: "More" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Report this event" }));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/people/report");
    expect(peopleStore.subject()).toEqual({ event: { ...(read ? { eventId: eventId(1) } : {}), slug: "neon-static", title: "Neon Static" } });
  });

  it("shows a reserved seat on its pass, said in words, and keeps it in the saved copy", async () => {
    const cache = memoryCache();
    chooseTicket("acct-1", ITEM);
    const seat = { section: "Stalls", row: "F", seat: "12", kind: "seat" as const };
    mockRequest.mockResolvedValue({ ...ORDER, tickets: [{ ...ORDER.tickets[0], seat }] });
    await render(wrap(<TicketScreen cache={cache} />, fakeAuth(SIGNED_IN)));
    const line = await screen.findByText("Stalls · Row F · Seat 12");
    expect(line.props.accessibilityLabel).toBe("Stalls, Row F, Seat 12");
    expect(cache.views.get(`order:${ORDER_ID}`)?.tickets[0]?.seat).toEqual(seat);
  });

  it("draws the card's QR at 112, and a tap shows it full screen at whole points per module: 8 (264) at 390 wide", async () => {
    chooseTicket("acct-1", ITEM);
    mockRequest.mockResolvedValue({ ...ORDER, tickets: [ORDER.tickets[0]] });
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    const button = await screen.findByRole("button", { name: "QR code for ticket 7KQM-2HXD" });
    expect(button.props.accessibilityHint).toBe("Shows it full screen, for scanning");
    // F3's card: the 25-module symbol bare on the cream, 4.5 points a module (112.5 at 1x, the test's ratio).
    expect(screen.getByTestId("ticket-qr", { includeHiddenElements: true }).props.style).toMatchObject({ width: 112.5, height: 112.5 });
    expect(screen.queryByText("Ready to scan")).toBeNull();
    await fireEvent.press(button);
    const qr = await screen.findByRole("image", { name: "QR code for ticket 7KQM-2HXD" });
    expect(qr.props.style).toMatchObject({ width: 264, height: 264 });
    expect(screen.getByText("Ready to scan")).toBeTruthy();
    expect(screen.getByLabelText("Backup code 7KQM-2HXD")).toBeTruthy();
    expect(screen.getByText("Turn your brightness up for the door. Your screen stays on while this is open.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Close the QR code" }));
    expect(screen.queryByLabelText("Backup code 7KQM-2HXD")).toBeNull();
    expect(screen.queryByText(/^1 of/)).toBeNull();
    expect(screen.queryByText("Swipe for your next ticket")).toBeNull();
  });

  it("offline, draws the saved passes with the notice, and keeps the screen on", async () => {
    const cache = memoryCache();
    cache.views.set(`order:${ORDER_ID}`, orderView(ORDER));
    chooseTicket("acct-1", ITEM);
    mockRequest.mockRejectedValue(new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again."));
    await render(wrap(<TicketScreen cache={cache} />, fakeAuth(SIGNED_IN)));
    expect(
      await screen.findByText("Couldn’t reach Sheltüh. Showing your ticket saved on this phone, updated Sat 14 Nov, 7:41 pm. Check-in status may be out of date."),
    ).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^QR code for ticket/, includeHiddenElements: true })).toHaveLength(2);
    expect(useKeepAwake).toHaveBeenCalled();
  });

  it("the pager is the way between passes: only the pass in view is for a screen reader, and a move is said", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    chooseTicket("acct-1", ITEM);
    mockRequest.mockResolvedValue(ORDER);
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    await screen.findByLabelText("Ticket 1 of 2");
    expect(screen.getByTestId("pass-page-0", { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(false);
    expect(screen.getByTestId("pass-page-1", { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
    expect(screen.getByTestId("pass-page-1", { includeHiddenElements: true }).props.importantForAccessibility).toBe("no-hide-descendants");
    // Previous and Next are the card's screen reader actions (the swipe's alternative): no buttons to see.
    expect(screen.queryByRole("button", { name: "Next ticket" })).toBeNull();
    const words = screen.getByLabelText("Neon Static, Sat 19 Dec · 8 pm, The Tote, Alex · 1 of 2");
    await fireEvent(words, "accessibilityAction", { nativeEvent: { actionName: "next" } });
    expect(screen.getByText("2 of 2").props.accessibilityLabel).toBe("Ticket 2 of 2, checked in");
    expect(announce).toHaveBeenCalledWith("Ticket 2 of 2, checked in");
    expect(screen.getByTestId("pass-page-0", { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
    expect(screen.getByTestId("pass-page-1", { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(false);
  });

  it("Share shares the event's page, never the ticket or its QR", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    chooseTicket("acct-1", ITEM);
    mockRequest.mockImplementation(async (path) => (path.startsWith("/events/slug/") ? publicEvent(1, { slug: "neon-static", title: "Neon Static" }) : ORDER));
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    await fireEvent.press(await screen.findByRole("button", { name: "Share Neon Static" }));
    const content = JSON.stringify(share.mock.calls[0]?.[0]);
    expect(content).toContain(siteUrl("/events/neon-static"));
    expect(content).not.toContain("7KQM-2HXD");
    expect(content).not.toContain(ORDER_ID);
  });

  describe("sending a ticket", () => {
    const TRANSFER_ID = "44444444-4444-4444-8444-444444444444";
    const sendable: CustomerOrder = {
      ...ORDER,
      tickets: ORDER.tickets.map((ticket, at) => ({ ...ticket, canSend: at === 0 })),
      transfers: { canSend: true, closesAt: "2026-12-19T07:00:00Z" },
    };
    const onOffer: CustomerOrder = {
      ...sendable,
      tickets: sendable.tickets.map((ticket, at) =>
        at === 0
          ? {
              ...ticket,
              canSend: false,
              transfer: { transferId: TRANSFER_ID, status: "pending", toName: "Sam Lee", toMaskedEmail: "s***@example.com", expiresAt: "2026-12-10T08:41:00Z", canCancel: true },
            }
          : ticket,
      ),
    };
    /** More, Ticket information, then "Send it to a friend" on ticket 1 (App v8 H1, H3, H11). */
    const openSend = async () => fireEvent.press(await screen.findByRole("button", { name: "Send ticket 1 to a friend" }));
    /** The ticket screen with its order, at Ticket information, and `post` answering every POST. */
    async function openTicket(order: CustomerOrder, post: (path: string, body: unknown) => unknown = () => undefined, cache = memoryCache()) {
      mockRequest.mockImplementation(async (path, options) => {
        if (options?.method === "POST") return post(path, options.body);
        if (path.startsWith("/orders/by-session/")) return order;
        throw new ApiError(404, "Not found.");
      });
      chooseTicket("acct-1", ITEM);
      await render(wrap(<TicketScreen cache={cache} />, fakeAuth(SIGNED_IN)));
      await fireEvent.press(await screen.findByRole("button", { name: "More" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Ticket information" }));
      return cache;
    }
    const posts = () => mockRequest.mock.calls.filter(([, options]) => options?.method === "POST").map(([path, options]) => [path, options?.body]);

    it.each([
      [false, "row"],
      [true, "column"],
    ])("with large text %s, Send it to a friend is beside or under the ticket's number, and never cut off", async (large, direction) => {
      mockLargeText = large;
      try {
        await openTicket(sendable);
        expect(StyleSheet.flatten(screen.getAllByTestId("ticket-top")[0]?.props.style).flexDirection).toBe(direction);
      } finally {
        mockLargeText = false;
      }
    });

    it("sends the ticket with their email alone, says it went (H12), then shows Waiting in the wallet; no id or email is saved on the phone", async () => {
      const cache = await openTicket(sendable, () => ({ transferId: TRANSFER_ID, order: onOffer }));
      await openSend();
      expect(await screen.findByRole("header", { name: "Send a ticket" })).toBeTruthy();
      expect(screen.getByText("Neon Static · ticket 1 of 2 · General")).toBeTruthy();
      // The server's own time: 72 hours, not the Figma's 48.
      expect(screen.getByText(/don’t accept within 72 hours, it comes back to you\.$/)).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText(/^Their email/), "sam.lee@example.com");
      await fireEvent.press(screen.getByRole("button", { name: "Send ticket" }));
      // H12: the whole screen, with no way back but its button.
      expect(await screen.findByRole("header", { name: "Ticket sent to Sam" })).toBeTruthy();
      expect(screen.getByText("We’ll tell you when Sam accepts. Until then it shows “Waiting” in your wallet, and you can cancel the send.")).toBeTruthy();
      expect(within(screen.getByTestId("result-screen")).getAllByRole("button")).toHaveLength(1);
      await fireEvent.press(screen.getByRole("button", { name: "Back to my tickets" }));
      // And that's true: it's there, and can be cancelled.
      expect(await screen.findByText("Waiting for Sam Lee to accept")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel the send" })).toBeTruthy();
      expect(posts()).toEqual([[`/orders/by-session/${ORDER_ID}/ticket-transfers`, { ticket: 1, name: "Sam Lee", email: "sam.lee@example.com", senderName: "Alex" }]]);
      const saved = JSON.stringify([...cache.views.values()]);
      expect(saved).not.toContain(TRANSFER_ID);
      expect(saved).not.toContain("example.com");
    });

    it("checks the fields first, and puts the server's refusals where they belong", async () => {
      let answer: ApiError = new ApiError(400, "Check the form.", { email: "Check the email." }, { code: "email_typo", suggestion: "sam@gmail.com" });
      await openTicket(sendable, () => {
        throw answer;
      });
      await openSend();
      await fireEvent.press(await screen.findByRole("button", { name: "Send ticket" }));
      expect(screen.getByLabelText(/^Their email.*Enter a valid email/)).toBeTruthy();
      expect(posts()).toEqual([]);
      await fireEvent.changeText(screen.getByLabelText(/^Their email/), "sam@gmial.com");
      await fireEvent.press(screen.getByRole("button", { name: "Send ticket" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Use sam@gmail.com" }));
      expect(screen.getByLabelText(/^Their email/).props.value).toBe("sam@gmail.com");
      answer = new ApiError(409, "No.", undefined, { code: "own_email" });
      await fireEvent.press(screen.getByRole("button", { name: "Send ticket" }));
      expect(await screen.findByLabelText(/^Their email.*That’s your own email/)).toBeTruthy();
      answer = new ApiError(409, "No.", undefined, { code: "ticket_checked_in" });
      await fireEvent.press(screen.getByRole("button", { name: "Send ticket" }));
      expect(await screen.findByText("This ticket has been checked in, so it can’t be sent.")).toBeTruthy();
    });

    it("no answer: says so, keeps what was typed, and reads the order again in case it went", async () => {
      await openTicket(sendable, () => {
        throw new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again.");
      });
      await openSend();
      await fireEvent.changeText(await screen.findByLabelText(/^Their email/), "sam@example.com");
      const reads = () => mockRequest.mock.calls.filter(([path, options]) => path === `/orders/by-session/${ORDER_ID}` && !options?.method).length;
      const before = reads();
      await fireEvent.press(screen.getByRole("button", { name: "Send ticket" }));
      expect(await screen.findByText(/^Couldn’t reach Sheltüh\./)).toBeTruthy();
      expect(screen.getByLabelText(/^Their email/).props.value).toBe("sam@example.com");
      await waitFor(() => expect(reads()).toBe(before + 1));
    });

    it("cancels a send nobody has accepted, from the wallet", async () => {
      await openTicket(onOffer, () => ({ order: sendable }));
      expect(screen.queryByRole("button", { name: "Send ticket 1 to a friend" })).toBeNull();
      const detail = within(screen.getByTestId("ticket-detail"));
      expect(detail.getByText("Waiting")).toBeTruthy();
      await fireEvent.press(detail.getByRole("button", { name: "Back" }));
      expect(await screen.findByText("Waiting for Sam Lee to accept")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Cancel the send" }));
      await waitFor(() => expect(screen.queryByText("Waiting for Sam Lee to accept")).toBeNull());
      expect(posts()).toEqual([[`/orders/by-session/${ORDER_ID}/ticket-transfers/${TRANSFER_ID}/cancel`, {}]]);
    });

    it("isn't offered when the server doesn't allow it: switched off, too close to the start, or a ticket that can't go", async () => {
      await openTicket(ORDER);
      expect(await screen.findByRole("header", { name: "Ticket information" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /to a friend$/ })).toBeNull();
      await screen.unmount();
      await openTicket({ ...sendable, transfers: { canSend: false, reason: "closed" } });
      expect(await screen.findByText("Tickets can be sent until 2 hours before the event starts.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /to a friend$/ })).toBeNull();
      await screen.unmount();
      await openTicket({ ...sendable, tickets: sendable.tickets.map((ticket) => ({ ...ticket, canSend: false })) });
      expect(await screen.findByRole("header", { name: "Ticket information" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /to a friend$/ })).toBeNull();
    });
  });

  it("an unlisted event's support address can be copied, and says when there's no mail app", async () => {
    chooseTicket("acct-1", ITEM);
    mockRequest.mockResolvedValue({ ...ORDER, eventListed: false, eventStartsAt: undefined, eventEndsAt: undefined });
    const open = jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no handler"));
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    const address = await screen.findByRole("link", { name: "support@sheltuh.com.au" });
    await fireEvent.press(address);
    expect(open).toHaveBeenCalledWith("mailto:support@sheltuh.com.au");
    expect(await screen.findByText("No mail app on this phone. Press and hold the address to copy it.")).toBeTruthy();
    expect(screen.getByText(/^This event is no longer listed\. Contact /).props.selectable).toBe(true);
  });

  it("a refunded order shows no pass, drops its saved copy, and doesn't keep the screen on", async () => {
    const cache = memoryCache();
    cache.views.set(`order:${ORDER_ID}`, orderView(ORDER));
    chooseTicket("acct-1", ITEM);
    mockRequest.mockResolvedValue({ ...ORDER, status: "refunded", refundReason: "refunded", tickets: [] });
    await render(wrap(<TicketScreen cache={cache} />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByRole("header", { name: "This order has been refunded" })).toBeTruthy();
    expect(screen.getByText("Your payment for Neon Static was refunded, so these tickets are no longer valid.")).toBeTruthy();
    expect(screen.queryByRole("image")).toBeNull();
    expect(cache.dropView).toHaveBeenCalledWith("acct-1", `order:${ORDER_ID}`, 0);
    expect(useKeepAwake).not.toHaveBeenCalled();
  });

  it("a 404 says it couldn't find the ticket, with Back to Tickets", async () => {
    chooseTicket("acct-1", ITEM);
    mockRequest.mockRejectedValue(new ApiError(404, "Order not found."));
    await render(wrap(<TicketScreen cache={memoryCache()} />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByRole("header", { name: "We couldn’t find this ticket" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Back to Tickets" }));
    expect(mockRouter.back).toHaveBeenCalled();
  });
});

describe("Tickets for a stored session that can't be refreshed", () => {
  it("shows that account's saved list only, never another account's", async () => {
    const cache = memoryCache();
    cache.lists.set("acct-1", { ...PAGE, savedAt: Date.parse("2026-11-14T08:41:00Z") });
    mockRequest.mockRejectedValue(new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again."));
    const { unmount } = await render(wrap(<TicketsScreen cache={cache} />, fakeAuth({ status: "offline", userId: "acct-1" })));
    expect(await screen.findByRole("link", { name: /^Neon Static/ })).toBeTruthy();
    await unmount();
    await render(wrap(<TicketsScreen cache={cache} />, fakeAuth({ status: "offline", userId: "acct-2" })));
    expect(await screen.findByRole("header", { name: "Couldn’t load your tickets" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Neon Static/ })).toBeNull();
  });

  it("with the account unknown, shows nothing saved", async () => {
    const cache = memoryCache();
    cache.lists.set("acct-1", { ...PAGE, savedAt: 0 });
    await render(wrap(<TicketsScreen cache={cache} />, fakeAuth({ status: "offline" })));
    expect(await screen.findByRole("header", { name: "Couldn’t load your tickets" })).toBeTruthy();
  });
});

describe("Me's Tickets row and the email gate", () => {
  function Row() {
    const row = useTicketsRow(mockNoCache);
    return row.shown ? <Text>{`Tickets:${row.detail ?? ""}`}</Text> : <Text>hidden</Text>;
  }

  it("is hidden signed out, and shows the saved upcoming count signed in", async () => {
    const { rerender } = await render(wrap(<Row />, fakeAuth({ status: "signed-out" })));
    expect(screen.getByText("hidden")).toBeTruthy();
    (mockNoCache as ReturnType<typeof memoryCache>).lists.set("acct-1", { ...PAGE, counts: { upcoming: 3, past: 0 }, savedAt: 0 });
    await rerender(wrap(<Row />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByText("Tickets:3 upcoming")).toBeTruthy();
    (mockNoCache as ReturnType<typeof memoryCache>).lists.clear();
  });

  it("never shows one account's upcoming count for the next", async () => {
    const saved = mockNoCache as ReturnType<typeof memoryCache>;
    saved.lists.set("acct-1", { ...PAGE, counts: { upcoming: 3, past: 0 }, savedAt: 0 });
    saved.lists.set("acct-2", { ...PAGE, counts: { upcoming: 0, past: 0 }, savedAt: 0 });
    const { rerender } = await render(wrap(<Row />, fakeAuth(SIGNED_IN)));
    expect(await screen.findByText("Tickets:3 upcoming")).toBeTruthy();
    await rerender(wrap(<Row />, fakeAuth({ ...SIGNED_IN, userId: "acct-2" })));
    expect(await screen.findByText("Tickets:None upcoming")).toBeTruthy();
    await rerender(wrap(<Row />, fakeAuth({ status: "offline" })));
    expect(screen.getByText("Tickets:")).toBeTruthy();
    saved.lists.clear();
  });

  function Gate({ onResult }: { onResult: (ok: boolean) => void }) {
    const gate = useConfirmEmailGate();
    return <Text onPress={() => onResult(gate("buy"))}>Checkout</Text>;
  }

  /** The account's calls, answered at once (the gate reads none of them). */
  const quietCalls = (): MemberCalls => ({
    save: async () => true,
    unsave: async () => false,
    follow: async () => true,
    unfollow: async () => undefined,
    savedIds: async () => [],
    followingIds: async () => [],
  });

  /** The gate inside MemberProvider, whose confirm-email alert it shows. */
  const gated = (onResult: (ok: boolean) => void, auth: AuthContextValue) =>
    wrap(
      <MemberProvider calls={quietCalls}>
        <Gate onResult={onResult} />
      </MemberProvider>,
      auth,
    );

  it("lets a confirmed account through, and asks an unconfirmed one to confirm, sending the code", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const onResult = jest.fn();
    mockRequest.mockImplementation(async () => Promise.reject(new ApiError(404, "Not found.")));
    const { rerender } = await render(gated(onResult, fakeAuth(SIGNED_IN)));
    await fireEvent.press(screen.getByText("Checkout"));
    expect(onResult).toHaveBeenLastCalledWith(true);
    expect(alert).not.toHaveBeenCalled();

    const auth = fakeAuth({ ...SIGNED_IN, emailConfirmed: false });
    await rerender(gated(onResult, auth));
    await fireEvent.press(screen.getByText("Checkout"));
    expect(onResult).toHaveBeenLastCalledWith(false);
    expect(alert).toHaveBeenCalledWith("Confirm your email to get tickets", "We’ll email you a code. Enter it, then try again.", expect.any(Array), expect.any(Object));
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    await act(async () => buttons.find((button) => button.text === "Send code")?.onPress?.());
    expect(auth.resendSignUpCode).toHaveBeenCalledWith("fan@example.com");
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/account/verify-email", params: { email: "fan@example.com", confirming: "1" } });
  });
});

import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BuyBar, CHECKOUT_UNAVAILABLE, DETAILS_TOGGLE_LABEL, OPEN_FAILED_MESSAGE, SEAT_PICKER_HINT } from "~/fan/BuyBar";
import { checkoutSelections } from "~/fan/checkout/checkout-store";
import { QuantityStepper } from "~/fan/checkout/QuantityStepper";
import type { CheckoutSelection } from "~/fan/checkout/selection";
import {
  WAITLIST_CLOSED,
  WAITLIST_JOIN_FAILED,
  WAITLIST_NOTE,
  WAITLIST_UNAVAILABLE,
  WaitlistAction,
  type WaitlistState,
  type WaitlistView,
} from "~/fan/checkout/WaitlistAction";
import { ticketTarget } from "~/fan/checkout-link";
import { ticketPanel } from "~/fan/ticket-panel";
import { adaptPublicEvent, type PublicEvent, type SheltuhEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { publicEvent, ticket } from "./fan-fixtures";
import { metrics } from "./member-harness";

let mockLarge = false;
jest.mock("~/fan/large-text", () => ({ useLargeText: () => mockLarge }));
// Each icon as a plain view naming its drawing and colour, so a test can see a glyph dim.
jest.mock("~/ui/Icon", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { Icon: ({ name, color }: { name: string; color: string }) => createElement(View, { testID: `icon-${name}-${color}` }) };
});

const NOW = new Date("2026-11-11T01:00:00.000Z");

function shown(element: ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={metrics()}>
      <PaletteScope palette={dark}>{element}</PaletteScope>
    </SafeAreaProvider>
  );
}

interface Handlers {
  onCheckout?: (selection: CheckoutSelection) => Promise<void>;
  onJoinWaitlist?: () => void;
  onLeaveWaitlist?: () => void;
  waitlist?: WaitlistView;
  onOpen?: () => Promise<void>;
  onChooseSeats?: () => void;
}

/** The panel for `raw`, as the event page shows it. */
async function showPanel(raw: PublicEvent, handlers: Handlers = {}) {
  const event: SheltuhEvent = adaptPublicEvent(raw);
  const target = ticketTarget(event, "https://sheltuh.example", null, NOW);
  if (!target) throw new Error("expected a ticket target");
  await render(
    shown(
      <BuyBar
        event={event}
        target={target}
        panel={ticketPanel(event, target)}
        onOpen={handlers.onOpen ?? (async () => undefined)}
        onCheckout={handlers.onCheckout}
        onChooseSeats={handlers.onChooseSeats}
        onJoinWaitlist={handlers.onJoinWaitlist}
        onLeaveWaitlist={handlers.onLeaveWaitlist}
        waitlist={handlers.waitlist}
      />,
    ),
  );
  return within(screen.getByTestId("buy-panel"));
}

describe("the buy panel's Choose seats", () => {
  const seated = () => publicEvent(1, { slug: "here-and-now", seating: { version: 1 }, ticketTypes: [ticket({ id: "a", name: "Stalls", seated: true })] });

  it("opens the app's seat picker when there is one, not the web", async () => {
    const onOpen = jest.fn(async () => undefined);
    const onChooseSeats = jest.fn();
    const panel = await showPanel(seated(), { onOpen, onChooseSeats });
    const button = panel.getByRole("button", { name: "Choose seats · From A$24.88" });
    expect(button).toHaveProp("accessibilityHint", SEAT_PICKER_HINT);
    await fireEvent.press(button);
    expect(onChooseSeats).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("opens the web's seat page without one", async () => {
    const onOpen = jest.fn(async () => undefined);
    const panel = await showPanel(seated(), { onOpen });
    const button = panel.getByRole("button", { name: "Choose seats · From A$24.88" });
    expect(button).toHaveProp("accessibilityHint", "Opens checkout in a browser");
    await fireEvent.press(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("never sends an external event's button to the seat picker", async () => {
    const onOpen = jest.fn(async () => undefined);
    const onChooseSeats = jest.fn();
    const panel = await showPanel(publicEvent(1, { ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" }), { onOpen, onChooseSeats });
    await fireEvent.press(panel.getByRole("button", { name: "Buy tickets" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onChooseSeats).not.toHaveBeenCalled();
  });
});

describe("the buy panel's checkout", () => {
  beforeEach(() => {
    checkoutSelections.clearAll();
    mockLarge = false;
  });
  afterEach(() => jest.restoreAllMocks());

  it("hands Checkout the chosen tickets, never a price", async () => {
    const onCheckout = jest.fn(async (selection: CheckoutSelection) => {
      void selection;
    });
    const raw = publicEvent(1, { ticketTypes: [ticket({ id: "a", name: "Early" }), ticket({ id: "b", name: "Door" })] });
    const panel = await showPanel(raw, { onCheckout });
    await fireEvent.press(panel.getByRole("button", { name: "Add one Door" }));
    await fireEvent.press(panel.getByRole("button", { name: "Add one Door" }));
    // The total is the button (the app's own checkout keeps the selection): "Checkout · A$49.76".
    await fireEvent.press(panel.getByRole("button", { name: "Checkout · A$49.76" }));
    expect(onCheckout).toHaveBeenCalledWith({ eventId: raw.eventId, quantities: { b: 2 } });
  });

  it("shows and says a failure to open, each time", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    const panel = await showPanel(publicEvent(1), { onCheckout: async () => Promise.reject(new Error("no browser")) });
    await fireEvent.press(panel.getByRole("button", { name: /^Checkout · / }));
    await act(async () => undefined);
    expect(panel.getByText(OPEN_FAILED_MESSAGE)).toBeTruthy();
    await fireEvent.press(panel.getByRole("button", { name: /^Checkout · / }));
    await act(async () => undefined);
    expect(announce.mock.calls.filter(([message]) => message === OPEN_FAILED_MESSAGE)).toHaveLength(2);
  });

  it("with no API, keeps the steppers and the live total but says checkout isn't available", async () => {
    const panel = await showPanel(publicEvent(1));
    expect(panel.getByRole("button", { name: "Add one General admission" })).toBeTruthy();
    expect(panel.getByText("Includes A$1.88 in booking fees.", { includeHiddenElements: true })).toBeTruthy();
    expect(panel.getByText(CHECKOUT_UNAVAILABLE)).toHaveStyle({ color: dark.muted });
    expect(panel.queryByRole("button", { name: /^Checkout/ })).toBeNull();
  });

  it("starts another event's panel expanded, though this one was collapsed", async () => {
    const element = (raw: PublicEvent) => {
      const event = adaptPublicEvent(raw);
      const target = ticketTarget(event, "https://sheltuh.example", null, NOW);
      if (!target) throw new Error("expected a ticket target");
      return shown(<BuyBar event={event} target={target} panel={ticketPanel(event, target)} onOpen={async () => undefined} />);
    };
    await render(element(publicEvent(1)));
    await fireEvent.press(screen.getByRole("button", { name: DETAILS_TOGGLE_LABEL }));
    expect(screen.getByRole("button", { name: DETAILS_TOGGLE_LABEL })).toHaveProp("accessibilityState", { expanded: false });
    await screen.rerender(element(publicEvent(2)));
    expect(screen.getByRole("button", { name: DETAILS_TOGGLE_LABEL })).toHaveProp("accessibilityState", { expanded: true });
    expect(screen.getByText("Tickets")).toBeTruthy();
  });

  it("stacks a row at large text, the stepper under its words", async () => {
    mockLarge = true;
    await showPanel(publicEvent(1, { ticketTypes: [ticket({ id: "a" })] }), { onCheckout: async () => undefined });
    expect(StyleSheet.flatten(screen.getByTestId("ticket-row-a").props.style)).toMatchObject({ flexDirection: "column", alignItems: "flex-start" });
  });

  const soldOut = () => publicEvent(1, { soldOut: true, ticketTypes: [ticket({ name: "Early", soldOut: true })] });

  it("joins the waitlist from a sold-out panel, showing the page's busy state and failure", async () => {
    const onJoinWaitlist = jest.fn();
    const panel = await showPanel(soldOut(), { onJoinWaitlist });
    expect(panel.getByText("Sold out", { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    expect(onJoinWaitlist).toHaveBeenCalledTimes(1);

    const failed = await showPanel(soldOut(), { onJoinWaitlist, waitlist: { state: { kind: "not-joined" }, busy: false, error: WAITLIST_JOIN_FAILED } });
    expect(failed.getByRole("alert")).toHaveTextContent(WAITLIST_JOIN_FAILED);
    const busy = await showPanel(soldOut(), { onJoinWaitlist, waitlist: { state: { kind: "not-joined" }, busy: true, error: null } });
    expect(busy.getByRole("button", { name: "Joining…" })).toHaveProp("accessibilityState", expect.objectContaining({ busy: true }));
  });

  it("once joined, offers Leave the waitlist from the panel", async () => {
    const onLeaveWaitlist = jest.fn();
    const waitlist: WaitlistView = { state: { kind: "joined", already: false, maskedEmail: "f***@example.com" }, busy: false, error: null };
    const panel = await showPanel(soldOut(), { onJoinWaitlist: () => undefined, onLeaveWaitlist, waitlist });
    expect(panel.getByText("We’ll email f***@example.com if tickets come up.")).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Join waitlist" })).toBeNull();
    await fireEvent.press(panel.getByRole("button", { name: "Leave the waitlist" }));
    expect(onLeaveWaitlist).toHaveBeenCalledTimes(1);
  });

  it("with no API, says the waitlist isn't available in place of Join waitlist", async () => {
    const panel = await showPanel(soldOut());
    expect(panel.getByText(WAITLIST_UNAVAILABLE)).toHaveStyle({ color: dark.muted });
    expect(panel.queryByRole("button", { name: "Join waitlist" })).toBeNull();
  });
});

describe("the quantity stepper", () => {
  it("names − and + for the ticket, carries the count as their value, and hides the count itself", async () => {
    await render(shown(<QuantityStepper name="Early" count={2} countWords="2" atMin={false} atMax={false} limitHint="Up to 8 per booking." onStep={() => undefined} />));
    const minus = screen.getByRole("button", { name: "Remove one Early" });
    const plus = screen.getByRole("button", { name: "Add one Early" });
    expect(minus).toHaveProp("accessibilityValue", { text: "2" });
    expect(plus).toHaveProp("accessibilityHint", "Up to 8 per booking.");
    expect(screen.queryByText("2")).toBeNull();
    expect(screen.getByText("2", { includeHiddenElements: true })).toBeTruthy();
  });

  it("dims a glyph at its limit but keeps it pressable, so the panel can say why", async () => {
    const onStep = jest.fn();
    await render(shown(<QuantityStepper name="Early" count={0} countWords="0" atMin atMax={false} onStep={onStep} />));
    const minus = screen.getByRole("button", { name: "Remove one Early" });
    expect(minus).toHaveProp("accessibilityState", { disabled: true });
    expect(within(minus).getByTestId(`icon-minus-${dark.disabled}`, { includeHiddenElements: true })).toBeTruthy();
    const plus = screen.getByRole("button", { name: "Add one Early" });
    expect(within(plus).getByTestId(`icon-plus-${dark.foreground}`, { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(minus);
    expect(onStep).toHaveBeenCalledWith(-1);
  });
});

describe("the waitlist action", () => {
  const states: [string, WaitlistState][] = [
    ["joined", { kind: "joined", already: false, maskedEmail: "f***@example.com" }],
    ["already", { kind: "joined", already: true, maskedEmail: "f***@example.com" }],
  ];

  it("offers Join waitlist with what joining means", async () => {
    await render(shown(<WaitlistAction state={{ kind: "not-joined" }} onJoin={() => undefined} />));
    expect(screen.getByText(WAITLIST_NOTE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Join waitlist" })).toBeTruthy();
  });

  it.each(states)("once %s, says so with Leave the waitlist, outlined", async (_name, state) => {
    await render(shown(<WaitlistAction state={state} onJoin={() => undefined} onLeave={() => undefined} />));
    const title = state.kind === "joined" && state.already ? "You’re already on the waitlist" : "You’re on the waitlist";
    // Not a live region: the page moves focus to it and says it once (event-waitlist.test.tsx).
    expect(screen.getByText(title)).not.toHaveProp("accessibilityLiveRegion");
    expect(screen.getByText("We’ll email f***@example.com if tickets come up.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Leave the waitlist" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Join waitlist" })).toBeNull();
  });

  it("says the waitlist is closed, in the server's words when it has them, with no button", async () => {
    await render(shown(<WaitlistAction state={{ kind: "closed" }} onJoin={() => undefined} />));
    expect(screen.getByText(WAITLIST_CLOSED)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    await render(shown(<WaitlistAction state={{ kind: "closed", message: "This event has ended." }} onJoin={() => undefined} />));
    expect(screen.getByText("This event has ended.")).toBeTruthy();
  });

  it("asks to confirm the email when a link was sent", async () => {
    await render(shown(<WaitlistAction state={{ kind: "confirmation-sent", email: "fan@example.com", hours: 24 }} onJoin={() => undefined} />));
    expect(screen.getByText("Check your inbox")).toBeTruthy();
    expect(screen.getByText("We sent a link to fan@example.com. Press Confirm in the email within 24 hours.")).toBeTruthy();
  });

  it("is busy while joining", async () => {
    await render(shown(<WaitlistAction state={{ kind: "not-joined" }} busy onJoin={() => undefined} />));
    expect(screen.getByRole("button", { name: "Joining…" })).toHaveProp("accessibilityState", { disabled: true, busy: true });
  });
});

import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { MenuRow } from "~/fan/MenuRow";
import { PriceRange, stopsFit } from "~/fan/PriceRange";
import { TicketPass, wordsFitBesideQr } from "~/fan/tickets/TicketPass";

const mockWindow = { width: 390, height: 800, scale: 2, fontScale: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => mockWindow }));
afterEach(() => Object.assign(mockWindow, { width: 390, fontScale: 1 }));

const LINES = ["Sat 14 Nov · 5 pm", "Interconnect Studio, Coburg North", "Alex Chen · 1 of 2"];

describe("words are never cut or broken to fit", () => {
  it.each([
    [296, 1, true],
    [232, 1, false],
    [296, 1.6, false],
    [296, 2, false],
  ])("a ticket %i wide, text at %f: every word fits beside the QR is %s", (width, scale, fits) => {
    expect(wordsFitBesideQr("Here & Now", LINES, width, scale)).toBe(fits);
  });

  it.each([
    [296, "row"],
    [232, "column"],
  ])("a ticket %i wide lays its words and QR out in a %s", async (width, direction) => {
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <TicketPass
          ticket={{ ticketCode: "7KQM-2HXD", ticketTypeName: "Early", checkedInAt: null }}
          timeZone="Australia/Melbourne"
          now={new Date("2026-11-10T01:00:00Z")}
          width={width}
          card={{ title: "Here & Now", lines: LINES, poster: () => <View /> }}
        />
      </SafeAreaProvider>,
    );
    expect(StyleSheet.flatten(screen.getByTestId("ticket-paper").props.style).flexDirection).toBe(direction);
  });

  it("the price stops sit on one row where they fit, and on two where they'd overlap", async () => {
    expect([stopsFit(358, 1), stopsFit(288, 1), stopsFit(358, 1.6), stopsFit(288, 1.6)]).toEqual([true, true, false, false]);
    Object.assign(mockWindow, { width: 320, fontScale: 1.6 });
    await render(<PriceRange value={{ minCents: 0, maxCents: null }} onChange={jest.fn()} />);
    const stops = () => screen.getByTestId("price-stops", { includeHiddenElements: true });
    await fireEvent(stops(), "layout", { nativeEvent: { layout: { width: 264 } } });
    const rows = stops().children.map((stop) => (typeof stop === "string" ? undefined : StyleSheet.flatten(stop.props.style).top));
    expect(rows).toEqual([undefined, 25.6, undefined, 25.6, undefined]);
  });

  it("a menu row's long title wraps; with a badge, the badge shortens instead", async () => {
    await render(<MenuRow title="Terms and privacy policy" onPress={jest.fn()} />);
    expect(StyleSheet.flatten(screen.getByText("Terms and privacy policy").props.style).flexShrink).toBe(1);
    await screen.unmount();
    await render(<MenuRow title="Email" badge="alex@example.com" onPress={jest.fn()} />);
    expect(StyleSheet.flatten(screen.getByText("Email").props.style).flexShrink).toBe(0);
  });
});

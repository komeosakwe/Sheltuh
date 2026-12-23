import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { cardWhere, EventCard, ON_PHOTO, PHOTO_ASPECT, SHADE } from "~/fan/EventCard";
import { EventRow } from "~/fan/EventRow";
import { adaptPublicEvent, type PublicEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { StyleSheet } from "react-native";
import { brand, dark, type } from "~/theme/tokens";
import { publicEvent, ticket } from "./fan-fixtures";

let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));

/** Relative luminance (WCAG 2) of an sRGB colour given as 0–255 channels. */
function luminance([r, g, b]: number[]): number {
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
function contrast(a: number[], b: number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const hex = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));

/** Wed 11 Nov 2026, noon in Melbourne: before the fixture's Sat 14 Nov. */
const NOW = new Date("2026-11-11T01:00:00.000Z");

async function renderCard(overrides: Partial<PublicEvent> = {}, now = NOW) {
  const onPress = jest.fn();
  await render(
    <PaletteScope palette={dark}>
      <EventCard event={adaptPublicEvent(publicEvent(1, overrides))} imageUri={undefined} now={now} onPress={onPress} />
    </PaletteScope>,
  );
  return { onPress, card: screen.getByRole("link") };
}

describe("the feed's event card", () => {
  afterEach(() => {
    mockLargeText = false;
  });

  it("is a photo with the words on its shaded foot: when in mono capitals, the name, venue and suburb", async () => {
    await renderCard();
    const words = screen.getByTestId("card-words");
    expect(within(words).getByText("SAT 14 NOV · 5–9 PM")).toBeTruthy();
    expect(within(words).getByText("Event 1")).toBeTruthy();
    expect(within(words).getByText("Interconnect Studio, Coburg North")).toBeTruthy();
    expect(StyleSheet.flatten(within(words).getByText("Event 1").props.style)).toMatchObject({ color: ON_PHOTO.name });
    expect(StyleSheet.flatten(within(words).getByText("SAT 14 NOV · 5–9 PM").props.style)).toMatchObject({ color: ON_PHOTO.line, fontFamily: type.fMonoRegular.fontFamily });
  });

  it("keeps the words on the photo at 4.5:1 or more even on a white photo, the shade under them never under 0.6 black", () => {
    const onWhite = Math.round(255 * (1 - SHADE.under));
    for (const colour of [ON_PHOTO.name, ON_PHOTO.line]) {
      expect(contrast(hex(colour), [onWhite, onWhite, onWhite])).toBeGreaterThanOrEqual(4.5);
    }
    expect(SHADE.foot).toBeGreaterThanOrEqual(SHADE.under);
  });

  it("puts the price in the black tag at the top right, orange mono", async () => {
    await renderCard();
    const tag = screen.getByTestId("card-price");
    expect(StyleSheet.flatten(tag.props.style)).toMatchObject({ position: "absolute", top: 12, right: 12, backgroundColor: "#000000" });
    expect(StyleSheet.flatten(within(tag).getByText("A$24.88").props.style)).toMatchObject({ color: brand.signal, fontFamily: type.fMono.fontFamily });
  });

  it("moves the words under the photo at large text, in the page's colours", async () => {
    mockLargeText = true;
    await renderCard();
    expect(screen.queryByTestId("card-words")).toBeNull();
    expect(StyleSheet.flatten(screen.getByText("Event 1").props.style)).toMatchObject({ color: dark.foreground });
    expect(screen.getByTestId("card-price")).toBeTruthy();
  });

  it("writes where as venue, suburb, or whichever there is", () => {
    expect(cardWhere({ venueName: "The Tote", suburb: "Collingwood" })).toBe("The Tote, Collingwood");
    expect(cardWhere({ venueName: " ", suburb: "Collingwood" })).toBe("Collingwood");
    expect(cardWhere({ venueName: "The Tote", suburb: "" })).toBe("The Tote");
  });

  it("shows the buyer's all-inclusive price: A$23 buyer-pays is A$24.88 (6% + A$0.50)", async () => {
    const { card } = await renderCard();
    expect(screen.getByText("A$24.88")).toBeTruthy();
    expect(card.props.accessibilityLabel).toBe("Event 1, Sat 14 Nov · 5pm, Coburg North, VIC · Interconnect Studio, A$24.88, Live music");
  });

  it("says From when the tickets on sale differ in price", async () => {
    await renderCard({ ticketTypes: [ticket(), ticket({ id: "t2", name: "VIP", priceCents: 6000 })] });
    expect(screen.getByText("From A$24.88")).toBeTruthy();
  });

  it("shows A$23 when the host absorbs the fee", async () => {
    await renderCard({ ticketTypes: [ticket({ feePolicy: "organiser-absorbs" })] });
    expect(screen.getByText("A$23")).toBeTruthy();
  });

  it("says Free for free tickets", async () => {
    await renderCard({ ticketTypes: [ticket({ priceCents: 0 })] });
    expect(screen.getByText("Free")).toBeTruthy();
  });

  it("shows no price when sold out: the Sold out tag says it, in the label too", async () => {
    const { card } = await renderCard({ soldOut: true, ticketTypes: [ticket({ soldOut: true })] });
    expect(screen.queryByText(/A\$/)).toBeNull();
    expect(screen.getByText("Sold out", { includeHiddenElements: true })).toBeTruthy();
    expect(card.props.accessibilityLabel).toMatch(/, Sold out, Live music$/);
  });

  it("shows an external event's host price as they gave it (no booking fee), and none without one", async () => {
    await renderCard({ ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x", externalPriceFromCents: 8900 });
    expect(screen.getByText("From A$89")).toBeTruthy();
    await renderCard({ ticketingMode: "external", ticketTypes: [], externalTicketUrl: "https://tickets.example/x" });
    expect(screen.queryByText(/A\$|Buy tickets/)).toBeNull();
  });

  it("shows no price without ticket types yet", async () => {
    await renderCard({ ticketTypes: [] });
    expect(screen.queryByText(/A\$|Free/)).toBeNull();
  });

  it("says Ended with no price once it has ended", async () => {
    const { card } = await renderCard({}, new Date("2026-11-15T00:00:00.000Z"));
    expect(screen.getByText("Ended", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(/A\$/)).toBeNull();
    expect(card.props.accessibilityLabel).toMatch(/, Ended, Live music$/);
  });

  it("carries no tags, App v8's feed post (seating shows on the event page's Choose seats)", async () => {
    await renderCard({ seating: { version: 1 }, ticketTypes: [ticket({ seated: true })] });
    expect(screen.queryByText("Reserved seating", { includeHiddenElements: true })).toBeNull();
  });

  it("frames the photo as App v8's feed post does: 342 × 184", () => {
    expect(PHOTO_ASPECT).toBeCloseTo(342 / 184, 6);
  });

  it("draws the price tag after the words' shade, so nothing dims it", async () => {
    await renderCard({ title: "Moonlight Market After Dark" });
    const drawn = JSON.stringify(screen.toJSON());
    expect(drawn.indexOf('"card-words"')).toBeGreaterThan(-1);
    expect(drawn.indexOf('"card-price"')).toBeGreaterThan(drawn.lastIndexOf("LinearGradient"));
    expect(drawn.indexOf('"card-price"')).toBeGreaterThan(drawn.indexOf("Moonlight Market After Dark", drawn.indexOf('"card-words"')));
  });

  it("sets the name in Bootzy 30 on two lines at most, sized to Latte's photo (the owner's call)", async () => {
    await renderCard({ title: "Moonlight Market After Dark" });
    const name = screen.getByText("Moonlight Market After Dark", { includeHiddenElements: true });
    expect(StyleSheet.flatten(name.props.style)).toMatchObject({
      fontFamily: "Bootzy-Regular",
      fontSize: 30,
      lineHeight: 32,
      letterSpacing: 0.6,
    });
    expect(name.props.numberOfLines).toBe(2);
    // Far above the host row's name (14).
    expect(type.fDisplayS.fontSize).toBeGreaterThanOrEqual(type.fBodySStrong.fontSize * 2);
  });

  it("is one link that opens the event", async () => {
    const { onPress, card } = await renderCard();
    await fireEvent.press(card);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe("the event row", () => {
  it("reads when, title, where and the all-inclusive price, as one link", async () => {
    await render(
      <PaletteScope palette={dark}>
        <EventRow event={adaptPublicEvent(publicEvent(1))} imageUri={undefined} now={NOW} onPress={jest.fn()} />
      </PaletteScope>,
    );
    expect(screen.getByRole("link").props.accessibilityLabel).toBe("Event 1, Sat 14 Nov · 5pm, Coburg North, VIC · Interconnect Studio, A$24.88");
    expect(screen.getByText("A$24.88")).toBeTruthy();
  });
});

/** The files in src/fan that may call lib/fees' calculateOrderSummary (through ~/shared). */
const FEE_FIGURE_FILES = ["ticket-panel.ts", path.join("checkout", "selection.ts")];

describe("the app computes no price itself", () => {
  // Prices come only from the web's shared lib/pricing and lib/fees: no fee rate or flat fee in the app's own code.
  it("has no booking-fee figure or fee maths in src/fan", () => {
    const dir = path.resolve(__dirname, "../src/fan");
    // Every file, in its folders too (src/fan/member/).
    const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const name = path.relative(dir, path.join(file.parentPath, file.name));
      const source = readFileSync(path.join(dir, name), "utf8");
      expect({ name, fee: /0\.06|\b50\b.*cents|calculateBookingFee|BOOKING_FEE/.test(source) }).toEqual({ name, fee: false });
      // lib/fees' own calculateOrderSummary, through the shared door, makes the app's only fee figures: a seated event's
      // "Incl. A$1.88 booking fee" line (ticket-panel.ts, docs/design/app-fan-b1.md §6.3) and the buy panel's live total
      // (checkout/selection.ts, docs/design/app-fan-b4.md §5.2). Nowhere else.
      const orderSummary = /calculateOrderSummary/.test(source);
      expect({ name, orderSummary }).toEqual({ name, orderSummary: FEE_FIGURE_FILES.includes(name) });
      if (orderSummary) expect(source).toMatch(/import \{[^}]*\bcalculateOrderSummary\b[^}]*\} from "~\/shared";/);
    }
  });
});

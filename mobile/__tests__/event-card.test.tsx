import { fireEvent, render, screen } from "@testing-library/react-native";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { EventCard } from "~/fan/EventCard";
import { EventRow } from "~/fan/EventRow";
import { adaptPublicEvent, type PublicEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { StyleSheet } from "react-native";
import { dark, type } from "~/theme/tokens";
import { publicEvent, ticket } from "./fan-fixtures";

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

  it("sets the name in Bootzy 24 (larger than App v8's 20, the owner's call), well above the host's 14", async () => {
    await renderCard({ title: "Moonlight Market" });
    expect(StyleSheet.flatten(screen.getByText("Moonlight Market", { includeHiddenElements: true }).props.style)).toMatchObject({
      fontFamily: "Bootzy-Regular",
      fontSize: 24,
      lineHeight: 29,
      letterSpacing: -0.18,
    });
    // App/Display's -0.75% tracking, kept at the larger size; the host row's name is type.fBodySStrong (14).
    expect(type.fDisplayS.letterSpacing / type.fDisplayS.fontSize).toBeCloseTo(-0.0075, 4);
    expect(type.fDisplayS.fontSize).toBeGreaterThanOrEqual(type.fBodySStrong.fontSize * 1.5);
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

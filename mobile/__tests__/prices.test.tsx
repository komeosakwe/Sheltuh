import { render, screen, within } from "@testing-library/react-native";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { cardAccessibilityLabel, cardPrice, rowAccessibilityLabel } from "~/fan/card-labels";
import { checkoutButton, feeInclusionLine, selectionTotals, totalWords } from "~/fan/checkout/selection";
import { OrderSummary } from "~/fan/checkout/OrderSummary";
import { EventRow } from "~/fan/EventRow";
import { priceTagLabel } from "~/fan/PriceTag";
import { continueLabel } from "~/fan/seats/SeatBar";
import { fromPrice, tierPrice } from "~/fan/seats/model";
import { feeLine, panelTier } from "~/fan/ticket-panel";
import { adaptPublicEvent, formatAud, formatAudExact, type PublicEvent } from "~/shared";
import { publicEvent, ticket } from "./fan-fixtures";

/**
 * A price over A$999 has a comma everywhere the app says one, as on the web ("A$1,108.20"): the feed's cards and
 * tiles, the lists, the event page, the ticket sheet, the seat picker, the order and the ticket. A$1,045 with the
 * booking fee (6% + A$0.50) is A$1,108.20. The ticket screen's own rows: tickets-screens.test.tsx.
 */

const NOW = new Date("2026-11-11T01:00:00.000Z");
const BOX = ticket({ id: "box", name: "Private box", priceCents: 104_500 });
const VIP = ticket({ id: "vip", name: "VIP table", priceCents: 1_250_000 });

const event = (overrides: Partial<PublicEvent> = {}) => adaptPublicEvent(publicEvent(1, { ticketTypes: [BOX, VIP], ...overrides }));

it("cards, tiles and list rows", async () => {
  expect(cardPrice(event(), NOW)).toBe("From A$1,108.20");
  expect(priceTagLabel(event({ ticketTypes: [BOX] }), NOW)).toBe("A$1,108.20");
  expect(cardAccessibilityLabel(event(), NOW)).toContain("From A$1,108.20");
  expect(rowAccessibilityLabel(event(), NOW)).toContain("From A$1,108.20");
  await render(<EventRow event={event()} imageUri={undefined} now={NOW} onPress={() => undefined} />);
  expect(screen.getByText(/From A\$1,108\.20/, { includeHiddenElements: true })).toBeTruthy();
});

it("the event page's tickets and the ticket sheet", () => {
  const { ticketTypes } = event();
  const [box, vip] = ticketTypes;
  expect(panelTier(box, ticketTypes).price).toBe("A$1,108.20");
  expect(panelTier(vip, ticketTypes).price).toBe("A$13,250.50");
  expect(feeLine(vip)).toBe("Incl. A$750.50 booking fee");

  const quantities = { box: 1, vip: 2 };
  const totals = selectionTotals(ticketTypes, quantities);
  expect(totalWords(totals)).toBe("Total A$27,609.20 incl. booking fees.");
  expect(feeInclusionLine(totals)).toBe("Includes A$1,564.20 in booking fees.");
  expect(checkoutButton(ticketTypes, quantities, false).label).toBe("Checkout · A$27,609.20");
});

it("the seat picker", () => {
  const { ticketTypes } = event();
  expect(tierPrice(ticketTypes[0])).toBe("A$1,108.20");
  expect(fromPrice(ticketTypes)).toContain("A$1,108.20");
  expect(continueLabel(1, selectionTotals(ticketTypes, { box: 1 }), false)).toBe("Continue · A$1,108.20");
});

it("the order: each line, the booking fee and the total", async () => {
  await render(
    <OrderSummary
      figures={{
        lines: [{ key: "box", name: "Private box", quantity: 20, unitTotalCents: 110_820, lineTotalCents: 2_216_400, feeCents: 126_400 }],
        buyerFeeCents: 126_400,
        totalCents: 2_216_400,
      }}
    />,
  );
  const summary = within(screen.getByTestId("order-summary"));
  expect(summary.getByText("A$20,900.00")).toBeTruthy();
  expect(summary.getByText("A$1,264.00")).toBeTruthy();
  expect(summary.getByText("A$22,164.00")).toBeTruthy();
});

it("the two formats every price goes through", () => {
  expect(formatAud(110_820)).toBe("A$1,108.20");
  expect(formatAud(120_000)).toBe("A$1,200");
  expect(formatAudExact(120_000)).toBe("A$1,200.00");
  expect(formatAudExact(99_900)).toBe("A$999.00");
});

it("nothing in the app writes a price any other way", () => {
  const root = path.join(__dirname, "..", "src");
  const offenders = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => {
      const source = readFileSync(path.join(root, file), "utf8");
      return /A\$\$\{|\.toFixed\(2\)|currency:\s*"AUD"/.test(source);
    });
  // Apple Pay's own amount ("51.88"), which Apple formats itself: a comma there would be refused.
  expect(offenders).toEqual([path.join("fan", "checkout", "native-pay.ts")]);
});

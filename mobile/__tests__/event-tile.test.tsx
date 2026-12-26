import { render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { EventRow } from "~/fan/EventRow";
import { TileGrid } from "~/fan/TileGrid";
import { adaptPublicEvent, type PublicEvent } from "~/shared";
import { figma } from "~/theme/tokens";
import { fakeAuth } from "./fake-auth";
import { fakeApi, publicEvent, ticket } from "./fan-fixtures";
import { FanProviders, SIGNED_OUT } from "./member-harness";

/** The small tiles: an upcoming event's has the feed card's price tag and going line; a past one's has neither. */

let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => undefined }));
const mockApi = fakeApi(() => {
  throw new Error("no request per tile");
});
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const NOW = new Date("2026-11-11T01:00:00.000Z");
const HIDDEN = { includeHiddenElements: true };
const PAST = { startsAt: "2026-10-01T09:00:00.000Z", endsAt: "2026-10-01T12:00:00.000Z" };

afterEach(() => {
  mockLargeText = false;
});

async function tile(overrides: Partial<PublicEvent>) {
  await render(
    <FanProviders auth={fakeAuth(SIGNED_OUT)}>
      <TileGrid assetUrl={() => undefined} events={[adaptPublicEvent(publicEvent(1, { title: "Fitzroy gig", ...overrides }))]} now={NOW} onEvent={() => undefined} />
    </FanProviders>,
  );
  expect(mockApi.calls).toHaveLength(0);
  return screen.getByRole("link", { name: /^Fitzroy gig/ });
}

it("with a count: the avatar stack at the tile's 16 and “{n} going”, said once in the tile's name", async () => {
  const link = await tile({ goingCount: 1204 });
  expect(link.props.accessibilityLabel).toMatch(/, 1,204 going$/);
  expect(screen.queryByText("1,204 going")).toBeNull();
  expect(screen.getByText("1,204 going", HIDDEN)).toBeTruthy();
  const [first] = screen.getByTestId("avatar-stack", HIDDEN).children;
  expect(StyleSheet.flatten((first as typeof link).props.style)).toMatchObject({ width: 16, height: 16, borderColor: figma.raised });
});

it.each([undefined, 2])("with no count to show (%s): “Who’s going?”, never a number", async (goingCount) => {
  const link = await tile({ goingCount });
  expect(link.props.accessibilityLabel).not.toMatch(/going/);
  expect(screen.getByText("Who’s going?", HIDDEN)).toBeTruthy();
  expect(screen.getByTestId("avatar-stack-empty", HIDDEN)).toBeTruthy();
});

it("shows the all-inclusive price, Free or Sold out on the photo, and says it", async () => {
  let link = await tile({ ticketTypes: [ticket({ priceCents: 0 })] });
  expect(within(screen.getByTestId("card-price")).getByText("Free")).toBeTruthy();
  expect(link.props.accessibilityLabel).toMatch(/, Free, /);
  await screen.unmount();
  link = await tile({ ticketTypes: [ticket({ priceCents: 2000 })] });
  expect(within(screen.getByTestId("card-price")).getByText("A$21.70")).toBeTruthy();
  await screen.unmount();
  link = await tile({ soldOut: true, ticketTypes: [ticket({ soldOut: true, quantityAvailable: 0 })] });
  expect(within(screen.getByTestId("card-price")).getByText("Sold out")).toBeTruthy();
  expect(link.props.accessibilityLabel).toMatch(/, Sold out, /);
  expect(screen.getByText("Who’s going?", HIDDEN)).toBeTruthy();
});

it("a past event has no going line and no price, whatever was sent", async () => {
  const link = await tile({ ...PAST, goingCount: 40 });
  expect(screen.queryByTestId("going-line", HIDDEN)).toBeNull();
  expect(screen.queryByTestId("card-price")).toBeNull();
  expect(link.props.accessibilityLabel).not.toMatch(/going/);
});

it("leaves the going line off when the host switched Who’s going off", async () => {
  await tile({ whosGoingShown: false });
  expect(screen.queryByTestId("going-line", HIDDEN)).toBeNull();
  expect(screen.getByTestId("card-price")).toBeTruthy();
});

it("a list row (search results, a host's events, tiles at large text) has it too; a past event's doesn't", async () => {
  const event = adaptPublicEvent(publicEvent(1, { title: "Fitzroy gig", goingCount: 5 }));
  await render(<EventRow event={event} imageUri={undefined} now={NOW} onPress={() => undefined} />);
  expect(screen.getByRole("link", { name: /, 5 going$/ })).toBeTruthy();
  expect(screen.getByText("5 going", HIDDEN)).toBeTruthy();
  await screen.unmount();
  const past = adaptPublicEvent(publicEvent(1, { title: "Fitzroy gig", ...PAST, goingCount: 5 }));
  await render(<EventRow event={past} imageUri={undefined} now={NOW} onPress={() => undefined} />);
  expect(screen.getByRole("link", { name: /, Ended$/ })).toBeTruthy();
  expect(screen.queryByTestId("going-line", HIDDEN)).toBeNull();
});

it("at large text a row’s “Who’s going?” may take a second line rather than be cut off", async () => {
  const event = adaptPublicEvent(publicEvent(1, { title: "Fitzroy gig" }));
  const row = <EventRow event={event} imageUri={undefined} now={NOW} onPress={() => undefined} />;
  await render(row);
  expect(screen.getByText("Who’s going?", HIDDEN).props.numberOfLines).toBe(1);
  await screen.unmount();
  mockLargeText = true;
  await render(row);
  expect(screen.getByText("Who’s going?", HIDDEN).props.numberOfLines).toBe(2);
});

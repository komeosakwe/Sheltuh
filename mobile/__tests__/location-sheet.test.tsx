import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { AccessibilityInfo, Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { COPIED_MS, COPY_FAILED_MESSAGE, LocationCard, LocationSheet, OPEN_MAP_FAILED_MESSAGE, venueLocation, type VenueLocation } from "~/fan/LocationSheet";
import { adaptPublicEvent, appleMapsHref, directionsHref, googlePlaceHref, venueLines, type SheltuhEvent } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark, fanLook, figma, light } from "~/theme/tokens";
import { contrastRatio } from "~/ui/fan-look";
import { publicEvent } from "./fan-fixtures";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));

const setString = jest.mocked(Clipboard.setStringAsync);

/** A venue linked to a Google place, with the host's own pin. */
const PLACED: SheltuhEvent = adaptPublicEvent(
  publicEvent(1, {
    venueName: "Interconnect Studio",
    venueAddress: "16 Catherine St",
    suburb: "Coburg North",
    location: { source: "places", placeId: "ChIJ3S-JXmauEmsRUcIaWtf4MzE", pin: { lat: -37.7281, lng: 144.9672 } },
  }),
);

async function wrap(children: React.ReactNode) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={dark}>{children}</PaletteScope>
    </SafeAreaProvider>,
  );
}

/** The sheet's Modal, while it shows. */
const modals = () => screen.container.queryAll((node) => typeof node.props.onRequestClose === "function");

async function openSheet(location: VenueLocation) {
  const onClose = jest.fn();
  await wrap(<LocationSheet location={location} visible onClose={onClose} />);
  return onClose;
}

describe("the location sheet", () => {
  let openURL: jest.SpyInstance;
  beforeEach(() => {
    setString.mockClear();
    openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("has every link from the web's lib/maps, Apple Maps on iOS only", () => {
    const ios = venueLocation(PLACED, "ios");
    expect(ios).toEqual({
      title: "Interconnect Studio",
      address: "16 Catherine St",
      copyText: "Interconnect Studio, 16 Catherine St",
      appleMaps: appleMapsHref(PLACED),
      googleMaps: googlePlaceHref(PLACED),
      directions: directionsHref(PLACED),
    });
    expect(ios?.appleMaps).toMatch(/^https:\/\/maps\.apple\.com\//);
    expect(venueLocation(PLACED, "android")?.appleMaps).toBeNull();
  });

  it("is absent when there's nothing to route to", () => {
    expect(venueLocation(adaptPublicEvent(publicEvent(1, { venueName: "", venueAddress: "", suburb: "" })), "ios")).toBeNull();
  });

  it("is absent with a pin but no venue line to show", () => {
    const pinOnly = adaptPublicEvent(
      publicEvent(1, { venueName: "", venueAddress: "", suburb: "", location: { source: "manual_pin", pin: { lat: -37.7281, lng: 144.9672 } } }),
    );
    expect(directionsHref(pinOnly)).not.toBeNull();
    expect(venueLines(pinOnly).first).toBe("");
    expect(venueLocation(pinOnly, "ios")).toBeNull();
  });

  it("opens each map link as lib/maps makes it", async () => {
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await openSheet(location);
    expect(screen.getByRole("header", { name: "Interconnect Studio" })).toBeTruthy();
    expect(screen.getByText("16 Catherine St")).toBeTruthy();
    // In reading order; the scrim behind the modal panel isn't read (its own test is below).
    expect(screen.getAllByRole("button").map((button) => button.props.accessibilityLabel)).toEqual([
      "Copy address",
      "Open in Apple Maps",
      "Open in Google Maps",
      "Get directions",
      "Close",
    ]);
    await fireEvent.press(screen.getByRole("button", { name: "Open in Apple Maps" }));
    await fireEvent.press(screen.getByRole("button", { name: "Open in Google Maps" }));
    await fireEvent.press(screen.getByRole("button", { name: "Get directions" }));
    expect(openURL.mock.calls.map(([url]) => url)).toEqual([appleMapsHref(PLACED), googlePlaceHref(PLACED), directionsHref(PLACED)]);
  });

  it("leaves out Google Maps without a linked place", async () => {
    const location = venueLocation(adaptPublicEvent(publicEvent(1)), "android");
    if (!location) throw new Error("expected a location");
    await openSheet(location);
    expect(screen.queryByRole("button", { name: "Open in Google Maps" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open in Apple Maps" })).toBeNull();
    expect(screen.getByRole("button", { name: "Get directions" })).toBeTruthy();
  });

  it("copies the venue's lines, says so, then goes back to Copy address", async () => {
    jest.useFakeTimers();
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await openSheet(location);
    await fireEvent.press(screen.getByRole("button", { name: "Copy address" }));
    expect(setString).toHaveBeenCalledWith("Interconnect Studio, 16 Catherine St");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Address copied");
    await act(async () => jest.advanceTimersByTime(COPIED_MS));
    expect(screen.getByRole("button", { name: "Copy address" })).toBeTruthy();
    jest.useRealTimers();
  });

  it("says so, not Copied, when the clipboard refuses the address", async () => {
    setString.mockResolvedValueOnce(false);
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await openSheet(location);
    jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await fireEvent.press(screen.getByRole("button", { name: "Copy address" }));
    expect(await screen.findByText(COPY_FAILED_MESSAGE)).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalledWith("Address copied");
  });

  it("says so at once, every time, when maps won't open, and stays open", async () => {
    openURL.mockRejectedValueOnce(new Error("no handler")).mockRejectedValueOnce(new Error("no handler"));
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    const onClose = await openSheet(location);
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility);
    await fireEvent.press(screen.getByRole("button", { name: "Get directions" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(OPEN_MAP_FAILED_MESSAGE)).toBeTruthy();
    // Inside the modal, iOS has no live region to say it.
    expect(announce).toHaveBeenCalledWith(OPEN_MAP_FAILED_MESSAGE);
    await fireEvent.press(screen.getByRole("button", { name: "Get directions" }));
    await act(async () => undefined);
    expect(announce.mock.calls.filter(([message]) => message === OPEN_MAP_FAILED_MESSAGE)).toHaveLength(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says at once when the address can't be copied", async () => {
    setString.mockRejectedValueOnce(new Error("no clipboard"));
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await openSheet(location);
    await fireEvent.press(screen.getByRole("button", { name: "Copy address" }));
    expect(await screen.findByText(COPY_FAILED_MESSAGE)).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(COPY_FAILED_MESSAGE);
  });

  it("closes once a maps app has opened", async () => {
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    const onClose = await openSheet(location);
    await fireEvent.press(screen.getByRole("button", { name: "Open in Apple Maps" }));
    await act(async () => undefined);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("is modal, and closes on the scrim, the Close button and Android's back button", async () => {
    const location = venueLocation(PLACED, "android");
    if (!location) throw new Error("expected a location");
    const onClose = await openSheet(location);
    const [modal] = modals();
    expect(modal?.props.transparent).toBe(true);
    expect(screen.container.queryAll((node) => node.props.accessibilityViewIsModal === true)).toHaveLength(1);
    // No close button in the header: Close is at the foot, and the scrim closes it too.
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    const [scrim, footer] = screen.getAllByRole("button", { name: "Close", includeHiddenElements: true });
    await fireEvent.press(scrim);
    await fireEvent.press(footer);
    await act(async () => modal?.props.onRequestClose());
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("is the earlier Figma's white sheet (fanLook.sheet light) over the dark page, everything in it in the light palette", async () => {
    const before = fanLook.sheet;
    fanLook.sheet = "light";
    try {
      await whiteSheet();
    } finally {
      fanLook.sheet = before;
    }
  });

  async function whiteSheet() {
    openURL.mockRejectedValueOnce(new Error("no handler"));
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await openSheet(location);
    expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: light.card });
    expect(screen.getByTestId("sheet-grabber", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Interconnect Studio" })).toHaveStyle({ color: light.foreground });
    expect(screen.getByText("16 Catherine St")).toHaveStyle({ color: light.muted });
    for (const label of ["Copy address", "Open in Apple Maps", "Get directions", "Close"]) expect(screen.getByText(label)).toHaveStyle({ color: light.foreground });
    expect(screen.getByRole("button", { name: "Copy address" })).toHaveStyle({ borderBottomColor: light.surfaceBorder });
    expect(screen.getByRole("button", { name: "Close" })).toHaveStyle({ borderColor: light.foreground });
    await fireEvent.press(screen.getByRole("button", { name: "Get directions" }));
    expect(await screen.findByText(OPEN_MAP_FAILED_MESSAGE)).toHaveStyle({ color: light.danger });
    // Text 4.5:1 on the white sheet.
    for (const ink of [light.foreground, light.muted, light.danger]) expect(contrastRatio(ink, light.card)).toBeGreaterThanOrEqual(4.5);
  }

  it("is App v8's raised dark sheet (fanLook.sheet dark, the default), with its grabber", async () => {
    expect(fanLook.sheet).toBe("dark");
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await openSheet(location);
    expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: figma.raised });
    expect(screen.getByTestId("sheet-grabber", { includeHiddenElements: true })).toHaveStyle({ backgroundColor: figma.handle });
    expect(screen.getByText("Copy address")).toHaveStyle({ color: dark.foreground });
    // Text 4.5:1 on the raised sheet.
    for (const ink of [dark.foreground, dark.muted]) expect(contrastRatio(ink, figma.raised)).toBeGreaterThanOrEqual(4.5);
  });

  it("the card is only its map (App v8 E1): Copy address and Directions are in the sheet it opens", async () => {
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await wrap(<LocationCard location={location} />);
    expect(screen.getByRole("header", { name: "Location" })).toBeTruthy();
    expect(screen.queryByText("Directions")).toBeNull();
    expect(screen.queryByText("Copy address")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Map, Interconnect Studio, 16 Catherine St" }));
    await fireEvent.press(screen.getByText("Copy address"));
    expect(setString).toHaveBeenCalledWith(location.copyText);
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("says when Directions couldn't open maps", async () => {
    openURL.mockRejectedValueOnce(new Error("no handler"));
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await wrap(<LocationCard location={location} />);
    await fireEvent.press(screen.getByRole("button", { name: "Map, Interconnect Studio, 16 Catherine St" }));
    await fireEvent.press(screen.getByText("Get directions"));
    expect(await screen.findByText(OPEN_MAP_FAILED_MESSAGE)).toBeTruthy();
  });

  it("opens from the Location card's map", async () => {
    const location = venueLocation(PLACED, "ios");
    if (!location) throw new Error("expected a location");
    await wrap(<LocationCard location={location} />);
    const card = screen.getByRole("button", { name: "Map, Interconnect Studio, 16 Catherine St" });
    expect(card.props.accessibilityHint).toBe("Opens the address, directions and maps");
    expect(modals()).toHaveLength(0);
    await fireEvent.press(card);
    expect(modals()).toHaveLength(1);
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    // Gone at once for screen readers and touch; the Modal itself once the sheet has slid away (11 B).
    expect(screen.queryByTestId("sheet-panel")).toBeNull();
    await waitFor(() => expect(modals()).toHaveLength(0));
  });
});

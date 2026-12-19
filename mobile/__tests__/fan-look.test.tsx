import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";
import type { ReactElement } from "react";
import { Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as TabsLayout from "~/app/(fan)/(tabs)/_layout";
import { DayStrip } from "~/fan/DayStrip";
import { EventRow } from "~/fan/EventRow";
import { SearchEntry } from "~/fan/FeedParts";
import { SceneFilters } from "~/fan/SceneFilters";
import { NO_FILTERS, stripDays } from "~/fan/filters";
import { adaptPublicEvent } from "~/shared";
import { FanLookProvider, useFanLook } from "~/theme/fan-look";
import { PaletteScope } from "~/theme/palette";
import { brand, brandGuideLook, dark, fanLook, figma, light, radius, strokeControl, type FanLook } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Chip } from "~/ui/Chip";
import { contrastRatio, fieldStroke, textActionLook, thumbRadius } from "~/ui/fan-look";
import { Sheet } from "~/ui/Sheet";
import { publicEvent } from "./fan-fixtures";

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = new Date("2026-11-11T01:00:00.000Z");

/** The look the next render is given (`flip` changes it for one test; afterEach puts the default back). */
let look: FanLook = fanLook;
/** Flips the given switches for one test, as a screen's FanLookProvider would. */
const flip = (looks: Partial<FanLook>) => {
  look = { ...fanLook, ...looks };
};

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

async function show(element: ReactElement, { scoped = true }: { scoped?: boolean } = {}) {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <PaletteScope palette={dark}>{scoped ? <FanLookProvider value={look}>{element}</FanLookProvider> : element}</PaletteScope>
    </SafeAreaProvider>,
  );
}

const dots = () => screen.queryAllByTestId("dots", { includeHiddenElements: true });

afterEach(() => {
  look = fanLook;
});

describe("the fan side's look (tokens.ts fanLook)", () => {
  it("follows App v8 by default, keeping the 1.5pt white field stroke (a grey hairline fails WCAG 1.4.11)", () => {
    expect(fanLook).toEqual({
      selectedChip: "signal",
      chipShape: "control",
      tabBar: "floating",
      factTone: "signal",
      sheet: "dark",
      textLink: "signal",
      focusStroke: "signal",
      thumbShape: "control",
      hostSections: "tabs",
      sheetFooter: "single",
      fieldStroke: "foreground",
    });
  });

  describe("selectedChip and chipShape", () => {
    const renderChip = () => show(<Chip kind="option" label="Tonight" selected onPress={jest.fn()} />);

    it("by default: orange, radius 8, a black label and no dots", async () => {
      await renderChip();
      expect(screen.getByRole("radio", { name: "Tonight" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: radius.control });
      expect(screen.getByText("Tonight")).toHaveStyle({ color: brand.signalForeground });
      expect(dots()).toHaveLength(0);
    });

    it("the brand's: white, radius 8, a black label and the two dots", async () => {
      flip({ selectedChip: "mark", chipShape: "control" });
      await renderChip();
      expect(screen.getByRole("radio", { name: "Tonight" })).toHaveStyle({ backgroundColor: dark.foreground, borderRadius: radius.control });
      expect(screen.getByText("Tonight")).toHaveStyle({ color: dark.background });
      expect(dots()).toHaveLength(1);
    });

    it("the earlier Figma's pill", async () => {
      flip({ chipShape: "pill" });
      await renderChip();
      expect(screen.getByRole("radio", { name: "Tonight" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: 999 });
    });

    it("draws unselected chips as App v8's glass, and keeps day cells radius 8", async () => {
      await show(
        <>
          <Chip kind="option" label="Free" onPress={jest.fn()} />
          <DayStrip days={stripDays(NOW)} selected="2026-11-14" onSelect={jest.fn()} />
        </>,
      );
      expect(screen.getByRole("radio", { name: "Free" })).toHaveStyle({ borderRadius: radius.control, backgroundColor: figma.glass, borderColor: figma.glassStroke, borderWidth: 1 });
      const saturday = screen.getByRole("radio", { name: /Saturday/, checked: true });
      expect(saturday).toHaveStyle({ backgroundColor: brand.signal, borderRadius: radius.control });
    });
  });

  describe("factTone", () => {
    const renderRow = () => show(<EventRow event={adaptPublicEvent(publicEvent(1))} imageUri={undefined} now={NOW} onPress={jest.fn()} />);

    it("by default: dates and prices in orange (6.18:1 on black)", async () => {
      await renderRow();
      expect(screen.getByText("Sat 14 Nov · 5pm")).toHaveStyle({ color: brand.signal });
      expect(screen.getByText("A$24.88")).toHaveStyle({ color: brand.signal });
      expect(contrastRatio(brand.signal, dark.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(brand.signal, dark.hover)).toBeGreaterThanOrEqual(4.5);
    });

    it("the brand's: white", async () => {
      flip({ factTone: "foreground" });
      await renderRow();
      expect(screen.getByText("Sat 14 Nov · 5pm")).toHaveStyle({ color: dark.foreground });
      expect(screen.getByText("A$24.88")).toHaveStyle({ color: dark.foreground });
    });
  });

  describe("textLink", () => {
    it("by default: orange where it reads at 4.5:1 (black, the dark card), black and underlined on the light sheet", () => {
      expect(textActionLook(fanLook, dark)).toEqual({ color: brand.signal, underline: false });
      expect(textActionLook(fanLook, dark, dark.card)).toEqual({ color: brand.signal, underline: false });
      expect(contrastRatio(brand.signal, light.card)).toBeLessThan(4.5);
      expect(textActionLook(fanLook, light, light.card)).toEqual({ color: light.foreground, underline: true });
    });

    it("the brand's: always foreground and underlined", () => {
      expect(textActionLook({ ...fanLook, textLink: "underline" }, dark)).toEqual({ color: dark.foreground, underline: true });
    });
  });

  describe("focusStroke and fieldStroke", () => {
    it("by default: a focused field's 2pt stroke is orange; at rest the 1.5pt foreground stroke", async () => {
      expect(fieldStroke(fanLook, dark, true)).toEqual({ borderColor: brand.signal, borderWidth: 2 });
      expect(contrastRatio(brand.signal, dark.background)).toBeGreaterThanOrEqual(3);
      await show(<SearchEntry onPress={jest.fn()} />);
      expect(screen.getByRole("button", { name: "Search events" })).toHaveStyle({ borderColor: dark.foreground, borderWidth: strokeControl });
    });

    it("the alternatives: a white focus stroke; the Figma's hairline at rest (16% white, which fails 3:1, hence not the default)", async () => {
      flip({ focusStroke: "foreground", fieldStroke: "hairline" });
      expect(fieldStroke(look, dark, true)).toEqual({ borderColor: dark.foreground, borderWidth: 2 });
      await show(<SearchEntry onPress={jest.fn()} />);
      expect(screen.getByRole("button", { name: "Search events" })).toHaveStyle({ borderColor: figma.glassStroke, borderWidth: 1 });
    });
  });

  describe("thumbShape", () => {
    it("by default: radius 8 host logos and suggestion thumbnails (App v8); the earlier Figma's: round", () => {
      expect(thumbRadius(fanLook, 40)).toBe(radius.control);
      expect(thumbRadius({ ...fanLook, thumbShape: "round" }, 40)).toBe(20);
    });
  });

  describe("sheet and sheetFooter", () => {
    const renderSheet = (onClear = jest.fn(), onShow = jest.fn()) =>
      show(
        <Sheet
          visible
          title="Filters"
          onClose={jest.fn()}
          action={{ label: "Clear", accessibilityLabel: "Clear all filters", onPress: onClear }}
          primary={{ label: "Show events", onPress: onShow }}
        >
          <Chip kind="option" label="Free" onPress={jest.fn()} />
        </Sheet>,
      );

    it("by default: App v8's raised dark sheet with its grabber, Clear in the header, one orange Show events in the bottom bar", async () => {
      const onClear = jest.fn();
      const onShow = jest.fn();
      await renderSheet(onClear, onShow);
      expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: figma.raised });
      expect(screen.getByTestId("sheet-grabber", { includeHiddenElements: true })).toHaveStyle({ backgroundColor: figma.handle });
      expect(screen.getByRole("header", { name: "Filters" })).toHaveStyle({ color: dark.foreground });
      // Clear takes the close button's place (the scrim still closes).
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      expect(screen.getByText("Clear")).toHaveStyle({ color: dark.foreground, textDecorationLine: "underline" });
      expect(screen.getByRole("button", { name: "Show events" })).toHaveStyle({ backgroundColor: brand.signal });
      expect(screen.getByText("Show events")).toHaveStyle({ color: brand.signalForeground });
      expect(screen.getByRole("radio", { name: "Free" })).toHaveStyle({ backgroundColor: figma.glass, borderColor: figma.glassStroke });
      await fireEvent.press(screen.getByRole("button", { name: "Clear all filters" }));
      await fireEvent.press(screen.getByRole("button", { name: "Show events" }));
      expect(onClear).toHaveBeenCalledTimes(1);
      expect(onShow).toHaveBeenCalledTimes(1);
    });

    it("the earlier Figma's light sheet: a grabber, and Clear beside an orange Show events (no count)", async () => {
      flip({ sheet: "light", sheetFooter: "pair" });
      const onClear = jest.fn();
      const onShow = jest.fn();
      await renderSheet(onClear, onShow);
      expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: light.card });
      expect(screen.getByTestId("sheet-grabber", { includeHiddenElements: true })).toBeTruthy();
      expect(screen.getByRole("header", { name: "Filters" })).toHaveStyle({ color: light.foreground });
      // The header keeps its close button: Clear is in the footer.
      expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
      const clear = screen.getByRole("button", { name: "Clear all filters" });
      expect(clear).toHaveStyle({ borderColor: light.foreground });
      expect(screen.getByText("Clear")).toHaveStyle({ color: light.foreground });
      expect(screen.getByRole("button", { name: "Show events" })).toHaveStyle({ backgroundColor: brand.signal });
      expect(screen.getByText("Show events")).toHaveStyle({ color: brand.signalForeground });
      expect(screen.getByRole("radio", { name: "Free" })).toHaveStyle({ borderColor: light.foreground });
      expect(screen.getByText("Free")).toHaveStyle({ color: light.foreground });
      await fireEvent.press(clear);
      await fireEvent.press(screen.getByRole("button", { name: "Show events" }));
      expect(onClear).toHaveBeenCalledTimes(1);
      expect(onShow).toHaveBeenCalledTimes(1);
    });

    it("light and single: one centred black button, and Clear in the header in black, underlined (orange fails on white)", async () => {
      flip({ sheet: "light", sheetFooter: "single" });
      await renderSheet();
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      expect(screen.getByText("Clear")).toHaveStyle({ color: light.foreground, textDecorationLine: "underline" });
      expect(screen.getByRole("button", { name: "Show events" })).toHaveStyle({ backgroundColor: light.accent, alignSelf: "center" });
      expect(screen.getByText("Show events")).toHaveStyle({ color: light.accentForeground });
    });

    it("dark with the pair: the header keeps Close, and Clear sits outlined beside the orange button", async () => {
      flip({ sheetFooter: "pair" });
      await renderSheet();
      expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Clear all filters" })).toHaveStyle({ borderColor: dark.foreground });
      expect(screen.getByRole("button", { name: "Show events" })).toHaveStyle({ backgroundColor: brand.signal });
    });

    it("the Price sheet (App v8): Reset in the header, white and underlined; one orange Done; orange thumbs", async () => {
      await show(<SceneFilters filters={NO_FILTERS} onChange={jest.fn()} now={NOW} />);
      await fireEvent.press(screen.getByRole("button", { name: "Price, any" }));
      expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: figma.raised });
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      expect(screen.getByText("Reset")).toHaveStyle({ color: dark.foreground, textDecorationLine: "underline" });
      expect(screen.getByRole("button", { name: "Done, any price" })).toHaveStyle({ backgroundColor: brand.signal });
      expect(screen.getByText("Any price", { includeHiddenElements: true })).toHaveStyle({ color: dark.foreground });
    });

    it("the Price sheet on the earlier light sheet: Reset in black, underlined (orange fails on white); one full-width black button", async () => {
      flip({ sheet: "light", sheetFooter: "pair" });
      await show(<SceneFilters filters={NO_FILTERS} onChange={jest.fn()} now={NOW} />);
      await fireEvent.press(screen.getByRole("button", { name: "Price, any" }));
      expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: light.card });
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      expect(screen.getByText("Reset")).toHaveStyle({ color: light.foreground, textDecorationLine: "underline" });
      const apply = screen.getByRole("button", { name: "Done, any price" });
      expect(apply).toHaveStyle({ backgroundColor: light.accent });
      expect(apply).not.toHaveStyle({ alignSelf: "center" });
      expect(screen.getByTestId("range-thumb-dot-low")).toHaveStyle({ backgroundColor: light.foreground });
      expect(screen.getByTestId("range-track")).toHaveStyle({ backgroundColor: light.surfaceBorder });
      expect(screen.getByText("A$100+", { includeHiddenElements: true })).toHaveStyle({ color: light.muted });
    });

    it("on the light sheet, every colour the Date sheet uses reads on white", async () => {
      flip({ sheet: "light", sheetFooter: "pair" });
      await show(<SceneFilters filters={{ ...NO_FILTERS, when: { kind: "tonight" } }} onChange={jest.fn()} now={NOW} />);
      await fireEvent.press(screen.getByRole("button", { name: "Date, Tonight" }));
      expect(screen.getByRole("radio", { name: "Tonight" })).toHaveStyle({ backgroundColor: brand.signal });
      expect(within(screen.getByRole("radio", { name: "Tonight" })).getByText("Tonight")).toHaveStyle({ color: brand.signalForeground });
      // Unselected chips keep the outline on white (not the dark side's glass).
      expect(screen.getByRole("radio", { name: "Tomorrow" })).toHaveStyle({ borderColor: light.foreground, borderWidth: strokeControl });
      expect(screen.getByText("Tomorrow")).toHaveStyle({ color: light.foreground });
      await fireEvent.press(screen.getByRole("button", { name: "Pick dates" }));
      expect(screen.getAllByText("Today")[0]).toHaveStyle({ color: light.muted });
      // Text 4.5:1, strokes and fills 3:1, against the sheet's white.
      for (const ink of [light.foreground, light.muted]) expect(contrastRatio(ink, light.card)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(brand.signalForeground, brand.signal)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light.accentForeground, light.accent)).toBeGreaterThanOrEqual(4.5);
      for (const edge of [brand.signal, light.foreground]) expect(contrastRatio(edge, light.card)).toBeGreaterThanOrEqual(3);
    });
  });

  describe("tabBar", () => {
    const renderTabs = () =>
      renderRouter(
        {
          _layout: TabsLayout,
          index: { default: function SceneStub() { return <Text>Scene screen</Text>; } },
          search: { default: function SearchStub() { return <Text>Search screen</Text>; } },
          me: { default: function MeStub() { return <Text>Me screen</Text>; } },
        },
        { wrapper: ({ children }) => <FanLookProvider value={look}>{children}</FanLookProvider> },
      );

    it("by default: App v8's bar floating over the screen (which leaves room for it: useTabBarSpace)", async () => {
      await renderTabs();
      expect(screen.getByTestId("tab-bar")).toHaveStyle({ position: "absolute", bottom: 0 });
      expect(screen.getByTestId("tab-list")).toHaveStyle({ borderRadius: figma.barRadius, backgroundColor: figma.nav });
      expect(screen.getByRole("tab", { name: "Map" }).props.accessibilityState).toMatchObject({ selected: true });
      expect(dots()).toHaveLength(0);
    });

    it("the brand's: a full-width bar with a top line, the selected tab marked by the two dots", async () => {
      flip({ tabBar: "bar" });
      await renderTabs();
      expect(screen.getByTestId("tab-bar")).toHaveStyle({ backgroundColor: dark.background, borderTopWidth: 1 });
      expect(screen.getByTestId("tab-list")).not.toHaveStyle({ borderRadius: 999 });
      expect(dots()).toHaveLength(1);
    });
  });

  describe("scoped looks (FanLookProvider)", () => {
    /** Says which look reached it. */
    function LookProbe({ name }: { name: string }) {
      const scoped = useFanLook();
      return <AppText>{`${name}: ${scoped.sheet} sheet, ${scoped.selectedChip} chips`}</AppText>;
    }

    it("brandGuideLook is every switch's brand-rule value, but keeps the floating tab bar (the owner's pick everywhere)", () => {
      expect(brandGuideLook).toEqual({
        selectedChip: "mark",
        chipShape: "control",
        tabBar: "floating",
        factTone: "foreground",
        sheet: "dark",
        textLink: "underline",
        focusStroke: "foreground",
        thumbShape: "control",
        hostSections: "stacked",
        sheetFooter: "single",
        fieldStroke: "foreground",
      });
    });

    it("with no provider, the app's default; inside one, its look, while siblings outside keep Latte's", async () => {
      await show(
        <>
          <Chip kind="option" label="Outside" selected onPress={jest.fn()} />
          <LookProbe name="Outside" />
          <FanLookProvider value={brandGuideLook}>
            <Chip kind="option" label="Inside" selected onPress={jest.fn()} />
            <LookProbe name="Inside" />
            <EventRow event={adaptPublicEvent(publicEvent(1))} imageUri={undefined} now={NOW} onPress={jest.fn()} />
          </FanLookProvider>
        </>,
        { scoped: false },
      );
      expect(screen.getByText("Outside: dark sheet, signal chips")).toBeTruthy();
      expect(screen.getByText("Inside: dark sheet, mark chips")).toBeTruthy();
      expect(screen.getByRole("radio", { name: "Outside" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: radius.control });
      expect(screen.getByRole("radio", { name: "Inside" })).toHaveStyle({ backgroundColor: dark.foreground, borderRadius: radius.control });
      expect(screen.getByText("Inside")).toHaveStyle({ color: dark.background });
      // Only the guide's chip has the two dots.
      expect(dots()).toHaveLength(1);
      expect(screen.getByText("A$24.88")).toHaveStyle({ color: dark.foreground });
    });

    it("reaches inside a sheet's Modal: a sheet opened in the guide's scope is the guide's, a chip outside stays Latte's", async () => {
      await show(
        <>
          <FanLookProvider value={brandGuideLook}>
            <Sheet
              visible
              title="Filters"
              onClose={jest.fn()}
              action={{ label: "Reset", onPress: jest.fn() }}
              primary={{ label: "Show events", onPress: jest.fn() }}
            >
              <Chip kind="option" label="Free" selected onPress={jest.fn()} />
              <LookProbe name="In the sheet" />
            </Sheet>
          </FanLookProvider>
          <Chip kind="option" label="Tonight" selected onPress={jest.fn()} />
        </>,
        { scoped: false },
      );
      expect(screen.getByText("In the sheet: dark sheet, mark chips")).toBeTruthy();
      expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: figma.raised });
      // The single footer: Reset in the header, white and underlined.
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      expect(screen.getByText("Reset")).toHaveStyle({ color: dark.foreground, textDecorationLine: "underline" });
      // The guide's selected chip inside; the default's orange one outside.
      expect(screen.getByRole("radio", { name: "Free" })).toHaveStyle({ backgroundColor: dark.foreground, borderRadius: radius.control });
      expect(screen.getByRole("radio", { name: "Tonight" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: radius.control });
    });
  });
});

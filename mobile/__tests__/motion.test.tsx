import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { LINES_AT, WORDS_AT, YoureGoing } from "~/fan/checkout/YoureGoing";
import { FeedFooter } from "~/fan/FeedParts";
import { GoingTiles, GOING_TILE_STEP, useYouArrive } from "~/fan/GoingTiles";
import { STAMP_DOTS_AT, TicketPass } from "~/fan/tickets/TicketPass";
import { adaptPublicEvent } from "~/shared";
import { brand, dotsJoinShift, motion } from "~/theme/tokens";
import { JoiningDots } from "~/ui/Dots";
import { IconButton } from "~/ui/IconButton";
import { Sheet } from "~/ui/Sheet";
import { publicEvent } from "./fan-fixtures";

/** The owner's motion picks (31 Dec 2026), as built: what runs, for how long, on the native driver, and what Reduce Motion leaves. */

let timing: jest.SpyInstance;
beforeEach(() => {
  timing = jest.spyOn(Animated, "timing");
});
afterEach(() => {
  timing.mockRestore();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(false);
});

/** Every animation asked for, as its config. */
const configs = () => timing.mock.calls.map((call) => call[1] as Animated.TimingAnimationConfig);
const withDuration = (duration: number) => configs().filter((config) => config.duration === duration);
const reduceMotion = () => jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const inSafeArea = (node: React.ReactNode) => <SafeAreaProvider initialMetrics={METRICS}>{node}</SafeAreaProvider>;
/** A style's translateX (the first in its transform). */
const translateX = (style: unknown) => (StyleSheet.flatten(style as never) as { transform?: { translateX?: number }[] }).transform?.[0]?.translateX;

describe("01 You're in: the dots join, then the words rise", () => {
  const event = adaptPublicEvent(publicEvent(1));
  const youreIn = () =>
    inSafeArea(
      <YoureGoing
        event={event}
        when="Sat 14 Nov · 5–9 pm"
        email="fan@example.com"
        buyerName="Alex Chen"
        shareable
        people={1}
        storyCardUrl="https://sheltuh.example/story.jpg"
        imageUrl={undefined}
        onClose={jest.fn()}
        onShareStory={jest.fn(async () => undefined)}
        onShareEvent={jest.fn()}
        onCopyLink={jest.fn(async () => true)}
        onAddToCalendar={jest.fn()}
        onViewTickets={jest.fn()}
      />,
    );

  it("fades the dots in, joins them once from 150 over 400 with ease-settle, then raises the heading and its lines", async () => {
    await render(youreIn());
    expect(screen.getByTestId("joining-dots", { includeHiddenElements: true })).toBeTruthy();
    await waitFor(() => expect(withDuration(motion.moment)).toHaveLength(2));
    // The dots: in over 150, then together over 400 from 150.
    expect(withDuration(motion.quick)).toEqual([expect.objectContaining({ toValue: 1, delay: 0, useNativeDriver: true })]);
    expect(withDuration(motion.mark)).toEqual([expect.objectContaining({ toValue: 1, delay: motion.quick, useNativeDriver: true })]);
    // The words: "You're in." from 200, the event's lines from 300, each over 600.
    expect(withDuration(motion.moment).map((config) => config.delay)).toEqual([WORDS_AT, LINES_AT]);
    expect(withDuration(motion.moment).every((config) => config.useNativeDriver)).toBe(true);
    // Each dot travels the web's 12.5 of the mark's 109.84 toward the other: right, then left.
    const left = screen.getByTestId("joining-dot-left", { includeHiddenElements: true });
    const right = screen.getByTestId("joining-dot-right", { includeHiddenElements: true });
    expect(translateX(left.props.style)).toBe(0);
    expect(translateX(right.props.style)).toBe(0);
    expect(dotsJoinShift(48)).toBeCloseTo(5.46, 2);
  });

  it("with Reduce Motion: the dots already joined, nothing travels, and the words only fade in (100)", async () => {
    reduceMotion();
    await render(youreIn());
    await waitFor(() => expect(withDuration(motion.reduced).length).toBeGreaterThanOrEqual(3));
    expect(withDuration(motion.mark)).toHaveLength(0);
    expect(withDuration(motion.moment)).toHaveLength(0);
    expect(translateX(screen.getByTestId("joining-dot-left", { includeHiddenElements: true }).props.style)).toBeCloseTo(dotsJoinShift(48));
    expect(translateX(screen.getByTestId("joining-dot-right", { includeHiddenElements: true }).props.style)).toBeCloseTo(-dotsJoinShift(48));
    expect(translateX(screen.getByTestId("youre-in-words").props.style)).toBeUndefined();
  });

  it("with a screen reader: the words are there at once (nothing hidden as focus moves to the heading)", async () => {
    jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(true);
    await render(youreIn());
    await waitFor(() => expect(StyleSheet.flatten(screen.getByTestId("youre-in-words").props.style).opacity).toBe(1));
    expect(StyleSheet.flatten(screen.getByTestId("youre-in-lines").props.style).opacity).toBe(1);
    expect(withDuration(motion.moment)).toHaveLength(0);
    expect(screen.getByRole("header", { name: "You’re in." })).toBeTruthy();
  });
});

describe("02 Save: the fill settles in, only after a tap", () => {
  function Toggle() {
    const [key, setKey] = useState(0);
    return (
      <>
        <IconButton icon="savedFilled" label="Save Here & Now" selected settle={{ key, outline: "saved" }} onPress={() => undefined} />
        <Pressable accessibilityRole="button" accessibilityLabel="Saved by a tap" onPress={() => setKey((n) => n + 1)}>
          <Text>tap</Text>
        </Pressable>
      </>
    );
  }

  it("is still as it's drawn, then grows from 60% inside the outline over 150 with ease-settle on a new key", async () => {
    await render(<Toggle />);
    expect(withDuration(motion.quick)).toHaveLength(0);
    await fireEvent.press(screen.getByRole("button", { name: "Saved by a tap" }));
    expect(withDuration(motion.quick)).toEqual([expect.objectContaining({ toValue: 1, useNativeDriver: true })]);
    const fill = StyleSheet.flatten(screen.getByTestId("icon-settle", { includeHiddenElements: true }).props.style) as { transform: { scale: number }[] };
    expect(fill.transform[0]?.scale).toBe(0.6);
  });

  it("with Reduce Motion: the fill fades in over 100, never grows", async () => {
    reduceMotion();
    await render(<Toggle />);
    await act(async () => undefined);
    await fireEvent.press(screen.getByRole("button", { name: "Saved by a tap" }));
    expect(withDuration(motion.quick)).toHaveLength(0);
    expect(withDuration(motion.reduced)).toEqual([expect.objectContaining({ toValue: 1, useNativeDriver: true })]);
    const fill = StyleSheet.flatten(screen.getByTestId("icon-settle", { includeHiddenElements: true }).props.style) as { opacity: number; transform: { scale: number }[] };
    expect(fill.transform[0]?.scale).toBe(1);
    expect(fill.opacity).toBe(0);
  });
});

describe("03 I'm going: your square arrives and the stack slides", () => {
  function Row() {
    const [key, setKey] = useState(0);
    const moving = useYouArrive(key);
    return (
      <>
        <GoingTiles you={key > 0} motion={moving} />
        <Pressable accessibilityRole="button" accessibilityLabel="I’m going" onPress={() => setKey((n) => n + 1)}>
          <Text>go</Text>
        </Pressable>
      </>
    );
  }

  it("has no square of yours until you go; then it slides in from 8 left as the tiles shift back the place they moved", async () => {
    await render(<Row />);
    expect(screen.queryByTestId("going-tile-you", { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId("going-tiles", { includeHiddenElements: true }).children).toHaveLength(3);
    await fireEvent.press(screen.getByRole("button", { name: "I’m going" }));
    expect(screen.getByTestId("going-tiles", { includeHiddenElements: true }).children).toHaveLength(4);
    const you = StyleSheet.flatten(screen.getByTestId("going-tile-you", { includeHiddenElements: true }).props.style);
    expect(you).toMatchObject({ opacity: 0, backgroundColor: brand.signal });
    expect(translateX(you)).toBe(-8);
    expect(translateX(screen.getByTestId("going-tile-u", { includeHiddenElements: true }).props.style)).toBe(-GOING_TILE_STEP);
    expect(withDuration(motion.base)).toEqual([
      expect.objectContaining({ toValue: 1, useNativeDriver: true }),
      expect.objectContaining({ toValue: 1, useNativeDriver: true }),
    ]);
  });

  it("with Reduce Motion: your square fades in over 100 and nothing slides", async () => {
    reduceMotion();
    await render(<Row />);
    await act(async () => undefined);
    await fireEvent.press(screen.getByRole("button", { name: "I’m going" }));
    expect(withDuration(motion.base)).toHaveLength(0);
    expect(withDuration(motion.reduced)).toHaveLength(1);
    expect(translateX(screen.getByTestId("going-tile-you", { includeHiddenElements: true }).props.style)).toBe(0);
    expect(translateX(screen.getByTestId("going-tile-u", { includeHiddenElements: true }).props.style)).toBe(0);
  });
});

describe("06 waiting: a flat skeleton, never a spinner, while a list's next page loads", () => {
  it.each([
    ["card", "feed-placeholder"],
    ["row", "row-placeholders"],
  ] as const)("a %s list shows one placeholder in its own shape, said as busy", async (shape, testID) => {
    await render(<FeedFooter shape={shape} next="auto" loadingMore moreError={null} onLoadMore={jest.fn()} loadingLabel="Loading more events" />);
    const placeholder = screen.getByTestId(testID);
    expect(placeholder.props.accessibilityLabel).toBe("Loading more events");
    expect(placeholder.props.accessibilityState).toMatchObject({ busy: true });
    expect(screen.container.queryAll((node) => node.type === "ActivityIndicator")).toHaveLength(0);
    expect(timing).not.toHaveBeenCalled();
  });
});

describe("07 and S3: the ticket's plate", () => {
  const plate = (checkedInAt: string | null) =>
    inSafeArea(<TicketPass ticket={{ ticketCode: "7KQM-2HXD", ticketTypeName: "Early", checkedInAt }} timeZone="Australia/Melbourne" now={new Date("2026-11-14T10:00:00Z")} width={358} />);

  it("has the two dots centred at its top, ready or checked in, and Ready to scan without the small dots beside it", async () => {
    await render(plate(null));
    expect(screen.getByTestId("plate-mark", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId("dot-motif", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId("dots", { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText("Ready to scan")).toBeTruthy();
    await screen.unmount();
    await render(plate("2026-11-14T09:42:00Z"));
    expect(screen.getByTestId("plate-mark", { includeHiddenElements: true })).toBeTruthy();
  });

  it("lands the stamp as it's drawn: in over 150 as the QR dims, its own dots joining from 100 over 400", async () => {
    await render(plate("2026-11-14T09:42:00Z"));
    const stamp = screen.getByTestId("checked-in-stamp");
    expect(stamp.props.accessibilityLabel).toMatch(/^Checked in, /);
    expect(StyleSheet.flatten(stamp.props.style).opacity).toBe(0);
    expect(StyleSheet.flatten(screen.getByTestId("checked-in-qr").props.style).opacity).toBe(1);
    await waitFor(() => expect(withDuration(motion.mark)).toHaveLength(1));
    expect(withDuration(motion.mark)[0]).toMatchObject({ delay: STAMP_DOTS_AT, useNativeDriver: true });
    expect(withDuration(motion.quick)).toEqual([expect.objectContaining({ toValue: 1, useNativeDriver: true })]);
    // The stamp's dots are ink on its orange.
    const dot = StyleSheet.flatten(screen.getByTestId("joining-dot-left", { includeHiddenElements: true }).props.style);
    expect(dot.backgroundColor).toBe(brand.ink);
  });

  it("lands it when a ticket open on screen learns of its check-in", async () => {
    const view = await render(plate(null));
    expect(screen.queryByTestId("checked-in-stamp")).toBeNull();
    await view.rerender(plate("2026-11-14T09:42:00Z"));
    expect(screen.getByTestId("checked-in-stamp")).toBeTruthy();
    await waitFor(() => expect(withDuration(motion.mark)).toHaveLength(1));
  });

  it("with Reduce Motion: the dots already joined, the stamp and the dimming a 100 fade", async () => {
    reduceMotion();
    await render(plate("2026-11-14T09:42:00Z"));
    await waitFor(() => expect(withDuration(motion.reduced).length).toBeGreaterThanOrEqual(1));
    expect(withDuration(motion.mark)).toHaveLength(0);
    expect(translateX(screen.getByTestId("joining-dot-left", { includeHiddenElements: true }).props.style)).toBeCloseTo(dotsJoinShift(32));
  });
});

describe("JoiningDots", () => {
  it("joins with no fade of its own when what's around it fades (fade off)", async () => {
    await render(<JoiningDots width={32} fade={false} joinDelay={100} reducedMotion={false} />);
    expect(StyleSheet.flatten(screen.getByTestId("joining-dots", { includeHiddenElements: true }).props.style).opacity).toBe(1);
    expect(withDuration(motion.quick)).toHaveLength(0);
    expect(withDuration(motion.mark)).toEqual([expect.objectContaining({ delay: 100 })]);
  });
});

describe("11 sheets slide up", () => {
  function Opener() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel="Filters" onPress={() => setOpen(true)}>
          <Text>Filters</Text>
        </Pressable>
        <Sheet visible={open} title="Filters" onClose={() => setOpen(false)}>
          <Text>Choices</Text>
        </Sheet>
      </>
    );
  }
  // The Modal's host (it's the only element here with onRequestClose), while it's up.
  const modals = () => screen.container.queryAll((node) => typeof node.props.onRequestClose === "function" && node.props.visible === true);

  it("draws the scrim and the panel itself (no system animation), sliding up over 200 as the scrim fades in over 150", async () => {
    await render(inSafeArea(<Opener />));
    // A sheet that was never open runs nothing.
    expect(timing).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    expect(modals()[0]?.props.animationType).toBe("none");
    expect(withDuration(motion.quick)).toEqual([expect.objectContaining({ toValue: 1, useNativeDriver: true })]);
    expect(withDuration(motion.base)).toEqual([expect.objectContaining({ toValue: 1, useNativeDriver: true })]);
    const panel = screen.getByTestId("sheet-panel");
    expect(translateX(panel.props.style)).toBeUndefined();
    expect((StyleSheet.flatten(panel.props.style) as { transform: { translateY: number }[] }).transform[0]?.translateY).toBeGreaterThan(0);
    // Measured: it slides from its own height.
    await fireEvent(panel, "layout", { nativeEvent: { layout: { x: 0, y: 400, width: 390, height: 320 } } });
    expect((StyleSheet.flatten(screen.getByTestId("sheet-panel").props.style) as { transform: { translateY: number }[] }).transform[0]?.translateY).toBe(320);
  });

  it("closes faster (150), gone for touch and screen readers at once and from the screen once it's slid away", async () => {
    await render(inSafeArea(<Opener />));
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    timing.mockClear();
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(withDuration(motion.quick)).toEqual([expect.objectContaining({ toValue: 0 }), expect.objectContaining({ toValue: 0 })]);
    expect(screen.queryByText("Choices")).toBeNull();
    expect(screen.getByText("Choices", { includeHiddenElements: true })).toBeTruthy();
    await waitFor(() => expect(modals()).toHaveLength(0));
  });

  it("with Reduce Motion: only fades (100), never slides", async () => {
    reduceMotion();
    await render(inSafeArea(<Opener />));
    await act(async () => undefined);
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    expect(withDuration(motion.base)).toHaveLength(0);
    expect(withDuration(motion.reduced)).toHaveLength(2);
    expect(StyleSheet.flatten(screen.getByTestId("sheet-panel").props.style).transform).toBeUndefined();
  });
});

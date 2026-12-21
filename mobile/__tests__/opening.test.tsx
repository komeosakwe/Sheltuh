import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import { StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { U_MARK_PATH } from "~/brand/u-mark-path";
import { dark, displayFont } from "~/theme/tokens";
import { Opening, OPENING, OPENING_HEADLINE, OPENING_LINE, OPENING_STILL_MS, OPENING_WAIT_MS } from "~/ui/Opening";
import { DOTS_WINK_DELAY, markParts, valueAt, WINK, WinkingDots } from "~/ui/Wink";

jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn(async () => undefined), preventAutoHideAsync: jest.fn(async () => undefined) }));

// Reanimated's Jest mock (jest.setup.ts), to spy on the timings.
const Reanimated = jest.requireMock<typeof import("react-native-reanimated")>("react-native-reanimated");

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 44, left: 0, right: 0, bottom: 34 } };

function page(onDone: () => void, fontsReady: boolean, appReady: boolean) {
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <Opening fontsReady={fontsReady} appReady={appReady} onDone={onDone} />
    </SafeAreaProvider>
  );
}

/** Opens it as on a phone: on screen (so the splash goes), over an app that's up, a frame on. */
async function open(onDone: () => void, fontsReady = true) {
  await render(page(onDone, fontsReady, true));
  await act(async () => screen.getByTestId("opening").props.onLayout());
  await act(async () => void jest.advanceTimersByTime(16));
}

describe("the wink", () => {
  it("splits the supplied Ü into its U and two dots without changing a character", () => {
    const { body, rightDot, leftDot } = markParts();
    expect(`${body}${rightDot}${leftDot}`).toBe(U_MARK_PATH);
    expect(rightDot.startsWith(" M 425.578125 272.6875")).toBe(true);
    expect(leftDot.startsWith(" M 410.578125 291.90625")).toBe(true);
  });

  it("closes the right dot to a line and opens it again, inside 0.8s", () => {
    expect(valueAt(WINK.eye, 0)).toBe(1);
    expect(valueAt(WINK.eye, 0.47)).toBeCloseTo(0.1);
    expect(valueAt(WINK.eye, 1)).toBe(1);
    expect(WINK.duration).toBe(800);
  });
});

describe("the opening page", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("winks the splash's Ü, then shows A1 (the photo, the wordmark, the headline), and hands over to the map in 2s", async () => {
    // Its run on the UI thread: the Ü first, A1 coming in as the wink ends, the cover fading at the end.
    expect(valueAt(OPENING.mark, 0)).toBe(1);
    expect(valueAt(OPENING.page, 0.3)).toBe(0);
    expect(valueAt(OPENING.wink, 0.4)).toBe(1);
    expect(valueAt(OPENING.page, 0.6)).toBe(1);
    expect(valueAt(OPENING.cover, 0.8)).toBe(1);
    expect(valueAt(OPENING.cover, 1)).toBe(0);
    expect(OPENING.duration).toBe(2000);

    const onDone = jest.fn();
    const timing = jest.spyOn(Reanimated, "withTiming");
    try {
      await open(onDone);
      const cover = screen.getByTestId("opening");
      expect(StyleSheet.flatten(cover.props.style)).toMatchObject({ backgroundColor: "#000000" });
      expect(SplashScreen.hideAsync).toHaveBeenCalled();
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({ duration: OPENING.duration }));
      // White on black: it's outside the fan side's screens, so it brings its own dark palette.
      expect(StyleSheet.flatten(screen.getByText(OPENING_HEADLINE).props.style)).toMatchObject({ color: dark.foreground, fontFamily: displayFont });
      expect(screen.getByText(OPENING_LINE)).toBeTruthy();
      expect(StyleSheet.flatten(screen.getByTestId("opening-words").props.style).opacity).toBeUndefined();
      expect(screen.getByTestId("wink-eye")).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(OPENING.duration - 1));
      expect(onDone).not.toHaveBeenCalled();
      await act(async () => void jest.advanceTimersByTime(1));
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      timing.mockRestore();
    }
  });

  it("holds the splash's Ü, its clock stopped, until the splash has gone and the app underneath is up", async () => {
    // The bug on phones: its 2s started at mount and ran out under the splash while the map was built, so the
    // splash gave straight onto the map.
    const onDone = jest.fn();
    const timing = jest.spyOn(Reanimated, "withTiming");
    let hidden: () => void = () => undefined;
    jest.mocked(SplashScreen.hideAsync).mockImplementationOnce(() => new Promise<void>((resolve) => (hidden = resolve)));
    try {
      await render(page(onDone, true, false));
      await act(async () => screen.getByTestId("opening").props.onLayout());
      await act(async () => void jest.advanceTimersByTime(OPENING.duration));
      expect(timing).not.toHaveBeenCalled();
      expect(onDone).not.toHaveBeenCalled();
      expect(screen.getByTestId("wink-eye")).toBeTruthy();

      // The app is up, but the splash is still hiding: still waiting.
      await screen.rerender(page(onDone, true, true));
      await act(async () => void jest.advanceTimersByTime(100));
      expect(timing).not.toHaveBeenCalled();

      // The splash has gone: a frame on, the 2s starts, and only then.
      await act(async () => hidden());
      await act(async () => void jest.advanceTimersByTime(16));
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({ duration: OPENING.duration }));
      await act(async () => void jest.advanceTimersByTime(OPENING.duration - 1));
      expect(onDone).not.toHaveBeenCalled();
      await act(async () => void jest.advanceTimersByTime(1));
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      timing.mockRestore();
    }
  });

  it("starts anyway if the signals never come, so it can't stay up", async () => {
    const onDone = jest.fn();
    await render(page(onDone, true, false));
    await act(async () => void jest.advanceTimersByTime(OPENING_WAIT_MS));
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => void jest.advanceTimersByTime(16));
    await act(async () => void jest.advanceTimersByTime(OPENING.duration));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("goes to the map at a tap (a screen reader's Skip too), once", async () => {
    const onDone = jest.fn();
    await open(onDone);
    await fireEvent.press(screen.getByRole("button", { name: "Sheltüh. Where are you tonight? Skip to the map" }));
    await act(async () => void jest.advanceTimersByTime(OPENING.duration));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("keeps its words back until the fonts are in", async () => {
    await open(jest.fn(), false);
    expect(StyleSheet.flatten(screen.getByTestId("opening-words").props.style).opacity).toBe(0);
  });

  it("doesn't wink or move with Reduce Motion on: A1, still, then the map", async () => {
    const reduce = jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    const timing = jest.spyOn(Reanimated, "withTiming");
    try {
      const onDone = jest.fn();
      await render(page(onDone, true, false));
      // Not before the splash has gone and the app is up, Reduce Motion or not.
      await act(async () => void jest.advanceTimersByTime(OPENING_STILL_MS));
      expect(onDone).not.toHaveBeenCalled();
      await screen.rerender(page(onDone, true, true));
      await act(async () => screen.getByTestId("opening").props.onLayout());
      await act(async () => void jest.advanceTimersByTime(16));
      expect(screen.queryByTestId("wink-eye")).toBeNull();
      expect(screen.getByText(OPENING_HEADLINE)).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(OPENING_STILL_MS));
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(timing).not.toHaveBeenCalled();
    } finally {
      reduce.mockRestore();
      timing.mockRestore();
    }
  });
});

describe("the sign-in screens' two dots", () => {
  it("wink once as the screen opens: the opening's wink, a moment in", async () => {
    const delay = jest.spyOn(Reanimated, "withDelay");
    const timing = jest.spyOn(Reanimated, "withTiming");
    try {
      await render(<WinkingDots />);
      expect(delay).toHaveBeenCalledWith(DOTS_WINK_DELAY, expect.anything());
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({ duration: WINK.duration }));
      expect(StyleSheet.flatten(screen.getByTestId("two-dots-eye", { includeHiddenElements: true }).props.style)).toMatchObject({
        width: 16,
        height: 16,
        borderRadius: 4,
      });
    } finally {
      delay.mockRestore();
      timing.mockRestore();
    }
  });

  it("don't wink with Reduce Motion on", async () => {
    const reduce = jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    const delay = jest.spyOn(Reanimated, "withDelay");
    try {
      await render(<WinkingDots />);
      await act(async () => undefined);
      expect(delay).not.toHaveBeenCalled();
    } finally {
      reduce.mockRestore();
      delay.mockRestore();
    }
  });
});

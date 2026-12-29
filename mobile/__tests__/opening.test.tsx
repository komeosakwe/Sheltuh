import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import { StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { U_MARK_PATH } from "~/brand/u-mark-path";
import { dark, displayFont } from "~/theme/tokens";
import { Opening, OPENING_HEADLINE, OPENING_LINE, OPENING_RETURNING, OPENING_STILL_MS, OPENING_WAIT_MS, OPENING_WELCOME, type OpeningMode } from "~/ui/Opening";
import { openingMode } from "~/app/_layout";
import { DOTS_WINK_DELAY, markParts, valueAt, WINK, WinkingDots } from "~/ui/Wink";

jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn(async () => undefined), preventAutoHideAsync: jest.fn(async () => undefined) }));

// Reanimated's Jest mock (jest.setup.ts), to spy on the timings.
const Reanimated = jest.requireMock<typeof import("react-native-reanimated")>("react-native-reanimated");

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 44, left: 0, right: 0, bottom: 34 } };

function page(onDone: () => void, fontsReady: boolean, appReady: boolean, mode: OpeningMode | null = "welcome") {
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <Opening fontsReady={fontsReady} appReady={appReady} mode={mode} onDone={onDone} />
    </SafeAreaProvider>
  );
}

/** Opens it as on a phone: on screen (so the splash goes), over an app that's up, a frame on. */
async function open(onDone: () => void, fontsReady = true, mode: OpeningMode = "welcome") {
  await render(page(onDone, fontsReady, true, mode));
  await act(async () => screen.getByTestId("opening").props.onLayout());
  await act(async () => void jest.advanceTimersByTime(16));
}

describe("the wink", () => {
  it("splits the supplied Ü into its U and two dots without changing a character", () => {
    const { body, rightDot, leftDot } = markParts();
    expect(`${body}${rightDot}${leftDot}`).toBe(U_MARK_PATH);
    expect(rightDot.startsWith(" M 539.179688 204.378906")).toBe(true);
    expect(leftDot.startsWith(" M 527.058594 219.449219")).toBe(true);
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

  it("signed out: holds the Ü, winks, holds, then eases A1 in and hands over to Welcome in 2.8s", async () => {
    const at = (ms: number) => ms / OPENING_WELCOME.duration;
    expect(OPENING_WELCOME.duration).toBe(2800);
    // The Ü holds still 0.4s, winks over 0.8s (shut at its middle), and holds 0.4s.
    expect(valueAt(OPENING_WELCOME.wink, at(399))).toBe(0);
    expect(valueAt(WINK.eye, valueAt(OPENING_WELCOME.wink, at(400 + 0.47 * 800)))).toBeCloseTo(0.1);
    expect(valueAt(OPENING_WELCOME.wink, at(1200))).toBe(1);
    expect(valueAt(OPENING_WELCOME.mark, at(1600))).toBe(1);
    expect(valueAt(OPENING_WELCOME.page, at(1600))).toBe(0);
    // Then the Ü goes over 0.3s as A1 comes in over 0.6s, its photo settling from 106% by 2.5s.
    expect(valueAt(OPENING_WELCOME.mark, at(1900))).toBe(0);
    expect(valueAt(OPENING_WELCOME.page, at(2200))).toBe(1);
    expect(valueAt(OPENING_WELCOME.zoom, at(1600))).toBeCloseTo(1.06);
    expect(valueAt(OPENING_WELCOME.zoom, at(1900))).toBeGreaterThan(1.02);
    expect(valueAt(OPENING_WELCOME.zoom, at(2500))).toBe(1);
    // Last, 0.3s onto the welcome screen underneath (the same page, its buttons working).
    expect(valueAt(OPENING_WELCOME.cover, at(2500))).toBe(1);
    expect(valueAt(OPENING_WELCOME.cover, at(2800))).toBe(0);

    const onDone = jest.fn();
    const timing = jest.spyOn(Reanimated, "withTiming");
    try {
      await open(onDone);
      const cover = screen.getByTestId("opening");
      expect(StyleSheet.flatten(cover.props.style)).toMatchObject({ backgroundColor: "#000000" });
      expect(SplashScreen.hideAsync).toHaveBeenCalled();
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({ duration: OPENING_WELCOME.duration }));
      // White on black: it's outside the fan side's screens, so it brings its own dark palette.
      expect(StyleSheet.flatten(screen.getByText(OPENING_HEADLINE).props.style)).toMatchObject({ color: dark.foreground, fontFamily: displayFont });
      expect(screen.getByText(OPENING_LINE)).toBeTruthy();
      expect(StyleSheet.flatten(screen.getByTestId("opening-words").props.style).opacity).toBeUndefined();
      expect(screen.getByTestId("wink-eye")).toBeTruthy();
      // A1's buttons keep their room but aren't there to press or read: the welcome screen's are.
      const placeholder = screen.getByTestId("welcome-actions-placeholder", { includeHiddenElements: true });
      expect(StyleSheet.flatten(placeholder.props.style).opacity).toBe(0);
      expect(placeholder.props.pointerEvents).toBe("none");
      expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();
      await act(async () => void jest.advanceTimersByTime(OPENING_WELCOME.duration - 1));
      expect(onDone).not.toHaveBeenCalled();
      await act(async () => void jest.advanceTimersByTime(1));
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      timing.mockRestore();
    }
  });

  it("signed in: a short wink, then the map in 1.7s, with no A1 page", async () => {
    const at = (ms: number) => ms / OPENING_RETURNING.duration;
    expect(OPENING_RETURNING.duration).toBe(1700);
    expect(valueAt(OPENING_RETURNING.wink, at(299))).toBe(0);
    expect(valueAt(OPENING_RETURNING.wink, at(1100))).toBe(1);
    expect(valueAt(OPENING_RETURNING.cover, at(1300))).toBe(1);
    expect(valueAt(OPENING_RETURNING.cover, at(1700))).toBe(0);
    const onDone = jest.fn();
    const timing = jest.spyOn(Reanimated, "withTiming");
    try {
      await open(onDone, true, "returning");
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({ duration: OPENING_RETURNING.duration }));
      expect(screen.queryByText(OPENING_HEADLINE)).toBeNull();
      expect(screen.getByTestId("wink-eye")).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(OPENING_RETURNING.duration));
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      timing.mockRestore();
    }
  });

  it("waits for the sign-in to be read, and runs the run it started with", async () => {
    const onDone = jest.fn();
    const timing = jest.spyOn(Reanimated, "withTiming");
    try {
      await render(page(onDone, true, true, null));
      await act(async () => screen.getByTestId("opening").props.onLayout());
      await act(async () => void jest.advanceTimersByTime(100));
      expect(timing).not.toHaveBeenCalled();
      await screen.rerender(page(onDone, true, true, "returning"));
      await act(async () => void jest.advanceTimersByTime(16));
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({ duration: OPENING_RETURNING.duration }));
      // A sign-out mid-run doesn't change it.
      await screen.rerender(page(onDone, true, true, "welcome"));
      expect(screen.queryByText(OPENING_HEADLINE)).toBeNull();
      await act(async () => void jest.advanceTimersByTime(OPENING_RETURNING.duration));
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      timing.mockRestore();
    }
  });

  it("runs as Welcome (signed out, loading or offline aside) by the sign-in's status", () => {
    expect(openingMode("loading")).toBeNull();
    expect(openingMode("signed-out")).toBe("welcome");
    expect(openingMode("signed-in")).toBe("returning");
    expect(openingMode("offline")).toBe("returning");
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
      await act(async () => void jest.advanceTimersByTime(OPENING_WELCOME.duration));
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
      expect(timing).toHaveBeenCalledWith(1, expect.objectContaining({ duration: OPENING_WELCOME.duration }));
      await act(async () => void jest.advanceTimersByTime(OPENING_WELCOME.duration - 1));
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
    await act(async () => void jest.advanceTimersByTime(OPENING_WELCOME.duration));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("hurries on to A1 at a tap (a screen reader's Skip too), once, signed out", async () => {
    const onDone = jest.fn();
    await open(onDone);
    await fireEvent.press(screen.getByRole("button", { name: "Sheltüh. Where are you tonight? Skip to log in or sign up" }));
    await act(async () => void jest.advanceTimersByTime(200));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("hurries on to the map at a tap, signed in", async () => {
    const back = jest.fn();
    await open(back, true, "returning");
    await fireEvent.press(screen.getByRole("button", { name: "Sheltüh. Skip to the map" }));
    await act(async () => void jest.advanceTimersByTime(200));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("keeps its words back until the fonts are in", async () => {
    await open(jest.fn(), false);
    expect(StyleSheet.flatten(screen.getByTestId("opening-words").props.style).opacity).toBe(0);
  });

  it("doesn't wink or move with Reduce Motion on: signed out, Welcome at once", async () => {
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
      await act(async () => void jest.advanceTimersByTime(0));
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(timing).not.toHaveBeenCalled();
    } finally {
      reduce.mockRestore();
      timing.mockRestore();
    }
  });

  it("with Reduce Motion on, signed in: the still Ü, then the map", async () => {
    const reduce = jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    const timing = jest.spyOn(Reanimated, "withTiming");
    try {
      const back = jest.fn();
      await open(back, true, "returning");
      await act(async () => void jest.advanceTimersByTime(OPENING_STILL_MS - 1));
      expect(back).not.toHaveBeenCalled();
      await act(async () => void jest.advanceTimersByTime(1));
      expect(back).toHaveBeenCalledTimes(1);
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

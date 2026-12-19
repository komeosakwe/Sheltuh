import { act, render, screen } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import { AccessibilityInfo, Animated, StyleSheet } from "react-native";
import { U_MARK_PATH } from "~/brand/u-mark-path";
import { LaunchWink, markParts, valueAt, WINK_RUNS, WINK_VARIANT, type WinkVariant } from "~/ui/LaunchWink";

jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn(async () => undefined), preventAutoHideAsync: jest.fn(async () => undefined) }));

describe("the launch wink", () => {
  it("splits the supplied Ü into its U and two dots without changing a character", () => {
    const { body, rightDot, leftDot } = markParts();
    expect(`${body}${rightDot}${leftDot}`).toBe(U_MARK_PATH);
    expect(rightDot.startsWith(" M 425.578125 272.6875")).toBe(true);
    expect(leftDot.startsWith(" M 410.578125 291.90625")).toBe(true);
  });

  it.each(Object.keys(WINK_RUNS) as WinkVariant[])("%s: the right dot closes to a line and opens again, then the Ü fades out", (variant) => {
    const run = WINK_RUNS[variant];
    expect(valueAt(run.eye, 0)).toBe(1);
    expect(Math.min(...run.eye.values)).toBeCloseTo(0.1);
    expect(valueAt(run.eye, 1)).toBe(1);
    expect(valueAt(run.fade, 0)).toBe(1);
    expect(valueAt(run.fade, 1)).toBe(0);
    // It starts and ends at the splash's size, so the hand-over never jumps.
    expect(valueAt(run.mark, 0)).toBe(1);
    expect(valueAt(run.mark, 1)).toBe(1);
    expect(run.duration).toBeLessThanOrEqual(1500);
  });

  it("uses the chosen option", () => {
    expect(Object.keys(WINK_RUNS)).toContain(WINK_VARIANT);
  });

  it("hides the splash once it's on screen, plays over the app without taking touches, then hands over", async () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const timing = jest.spyOn(Animated, "timing");
      await render(<LaunchWink variant="wink" onDone={onDone} />);
      const cover = screen.getByTestId("launch-wink", { includeHiddenElements: true });
      expect(cover.props.pointerEvents).toBe("none");
      expect(cover.props.accessibilityElementsHidden).toBe(true);
      expect(StyleSheet.flatten(cover.props.style)).toMatchObject({ backgroundColor: "#000000" });
      await act(async () => cover.props.onLayout());
      expect(SplashScreen.hideAsync).toHaveBeenCalled();
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, duration: WINK_RUNS.wink.duration }));
      await act(async () => jest.advanceTimersByTime(WINK_RUNS.wink.duration + 200));
      expect(onDone).toHaveBeenCalledTimes(1);
      timing.mockRestore();
    } finally {
      jest.useRealTimers();
    }
  });

  it("doesn't wink with Reduce Motion on: the Ü holds a moment, then goes", async () => {
    jest.useFakeTimers();
    const reduce = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    const timing = jest.spyOn(Animated, "timing");
    try {
      const onDone = jest.fn();
      await render(<LaunchWink variant="double" onDone={onDone} />);
      await act(async () => undefined);
      timing.mockClear();
      await act(async () => jest.advanceTimersByTime(400));
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(timing).not.toHaveBeenCalled();
      expect(StyleSheet.flatten(screen.getByTestId("wink-eye", { includeHiddenElements: true }).props.style).transform).toEqual([{ scaleY: 1 }]);
    } finally {
      reduce.mockResolvedValue(false);
      timing.mockRestore();
      jest.useRealTimers();
    }
  });
});

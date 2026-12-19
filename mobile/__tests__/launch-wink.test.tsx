import { act, render, screen } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";
import { AccessibilityInfo, Animated, StyleSheet } from "react-native";
import { U_MARK_PATH } from "~/brand/u-mark-path";
import { LaunchWink, markParts, valueAt, WINK } from "~/ui/LaunchWink";

jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn(async () => undefined), preventAutoHideAsync: jest.fn(async () => undefined) }));

describe("the launch wink", () => {
  it("splits the supplied Ü into its U and two dots without changing a character", () => {
    const { body, rightDot, leftDot } = markParts();
    expect(`${body}${rightDot}${leftDot}`).toBe(U_MARK_PATH);
    expect(rightDot.startsWith(" M 425.578125 272.6875")).toBe(true);
    expect(leftDot.startsWith(" M 410.578125 291.90625")).toBe(true);
  });

  it("closes the right dot to a line and opens it again, then fades the Ü out, inside 1.1s", () => {
    expect(valueAt(WINK.eye, 0)).toBe(1);
    expect(Math.min(...WINK.eye.values)).toBeCloseTo(0.1);
    expect(valueAt(WINK.eye, 1)).toBe(1);
    expect(valueAt(WINK.fade, 0)).toBe(1);
    expect(valueAt(WINK.fade, 1)).toBe(0);
    expect(WINK.duration).toBe(1100);
  });

  it("hides the splash once it's on screen, plays over the app without taking touches, then hands over", async () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const timing = jest.spyOn(Animated, "timing");
      await render(<LaunchWink onDone={onDone} />);
      const cover = screen.getByTestId("launch-wink", { includeHiddenElements: true });
      expect(cover.props.pointerEvents).toBe("none");
      expect(cover.props.accessibilityElementsHidden).toBe(true);
      expect(StyleSheet.flatten(cover.props.style)).toMatchObject({ backgroundColor: "#000000" });
      await act(async () => cover.props.onLayout());
      expect(SplashScreen.hideAsync).toHaveBeenCalled();
      expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, duration: WINK.duration }));
      await act(async () => jest.advanceTimersByTime(WINK.duration + 200));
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
      await render(<LaunchWink onDone={onDone} />);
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

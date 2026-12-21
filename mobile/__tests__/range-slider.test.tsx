import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { PaletteScope } from "~/theme/palette";
import { light } from "~/theme/tokens";
import { moveThumb, RangeSlider, stopAt, type RangeStops } from "~/ui/RangeSlider";

/** 22 stops (Free, A$5 … A$100, A$100+), as the Price sheet's. */
const COUNT = 22;
const LAST = COUNT - 1;
const meetAtStart = (stop: number) => stop === 0;
const words = (stop: number) => (stop === 0 ? "Free" : stop === LAST ? "A$100+" : `A$${stop * 5}`);

function Harness({ initial, onChange = jest.fn() }: { initial: RangeStops; onChange?: (range: RangeStops) => void }) {
  const [range, setRange] = useState(initial);
  return (
    <PaletteScope palette={light}>
      <RangeSlider
        count={COUNT}
        low={range.low}
        high={range.high}
        mayMeet={meetAtStart}
        names={{ low: "Minimum price", high: "Maximum price" }}
        valueText={words}
        onChange={(next) => {
          setRange(next);
          onChange(next);
        }}
      />
    </PaletteScope>
  );
}

const thumb = (name: "Minimum price" | "Maximum price") => screen.getByRole("adjustable", { name });
const swipe = (name: "Minimum price" | "Maximum price", actionName: "increment" | "decrement") =>
  fireEvent(thumb(name), "accessibilityAction", { nativeEvent: { actionName } });

describe("RangeSlider", () => {
  it("keeps the thumbs in order and a stop apart, except where they may meet", () => {
    expect(moveThumb({ low: 2, high: 6 }, "low", 9, LAST, meetAtStart)).toEqual({ low: 5, high: 6 });
    expect(moveThumb({ low: 2, high: 6 }, "high", 0, LAST, meetAtStart)).toEqual({ low: 2, high: 3 });
    expect(moveThumb({ low: 0, high: 6 }, "high", 0, LAST, meetAtStart)).toEqual({ low: 0, high: 0 });
    expect(moveThumb({ low: 0, high: 0 }, "low", 3, LAST, meetAtStart)).toEqual({ low: 0, high: 0 });
    expect(moveThumb({ low: 0, high: 6 }, "high", 40, LAST, meetAtStart)).toEqual({ low: 0, high: LAST });
    expect(moveThumb({ low: 3, high: 6 }, "low", -4, LAST, meetAtStart)).toEqual({ low: 0, high: 6 });
  });

  it("maps a point on the slider to its nearest stop, its ends 24pt in (half a 48pt target)", () => {
    // 342 wide: 294 between the end stops, 14 a stop.
    expect(stopAt(24, 342, COUNT)).toBe(0);
    expect(stopAt(0, 342, COUNT)).toBe(0);
    expect(stopAt(24 + 14 * 6, 342, COUNT)).toBe(6);
    expect(stopAt(318, 342, COUNT)).toBe(LAST);
    expect(stopAt(400, 342, COUNT)).toBe(LAST);
  });

  it("gives screen readers two named adjustable thumbs, each a 48pt target, a swipe moving a stop", async () => {
    const onChange = jest.fn();
    await render(<Harness initial={{ low: 0, high: LAST }} onChange={onChange} />);
    expect(thumb("Minimum price").props.accessibilityValue).toEqual({ text: "Free" });
    expect(thumb("Maximum price").props.accessibilityValue).toEqual({ text: "A$100+" });
    expect(thumb("Maximum price")).toHaveStyle({ width: 48, height: 48 });
    expect(thumb("Minimum price").props.accessibilityActions).toEqual([{ name: "increment" }, { name: "decrement" }]);

    await swipe("Maximum price", "decrement");
    expect(thumb("Maximum price").props.accessibilityValue).toEqual({ text: "A$100" });
    await swipe("Minimum price", "increment");
    expect(thumb("Minimum price").props.accessibilityValue).toEqual({ text: "A$5" });
    expect(onChange).toHaveBeenLastCalledWith({ low: 1, high: LAST - 1 });
    // Already at the end: nothing changes.
    await swipe("Minimum price", "decrement");
    onChange.mockClear();
    await swipe("Minimum price", "decrement");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is drawn in the palette in scope: a grey track, the chosen part and the thumbs black on the light sheet", async () => {
    await render(<Harness initial={{ low: 0, high: 6 }} />);
    expect(screen.getByTestId("range-track")).toHaveStyle({ backgroundColor: light.surfaceBorder });
    expect(screen.getByTestId("range-chosen")).toHaveStyle({ backgroundColor: light.foreground });
    expect(screen.getByTestId("range-thumb-dot-high")).toHaveStyle({ backgroundColor: light.foreground, width: 24, borderRadius: 12 });
  });

  it("moves the nearer thumb to a tap, and drags it stop by stop", async () => {
    const onChange = jest.fn();
    await render(<Harness initial={{ low: 0, high: LAST }} onChange={onChange} />);
    const slider = screen.getByTestId("range-slider");
    await fireEvent(slider, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 48 } } });

    // A tap at stop 15 (A$75) is nearer the right thumb: it moves there.
    await act(async () => {
      slider.props.onResponderGrant({ nativeEvent: { locationX: 24 + 14 * 15, pageX: 250 } });
      slider.props.onResponderRelease({ nativeEvent: { locationX: 24 + 14 * 15, pageX: 250 } });
    });
    expect(thumb("Maximum price").props.accessibilityValue).toEqual({ text: "A$75" });

    // Grab the left thumb at Free and drag it 28pt right: two stops. The move is measured on the page (locationX
    // there is relative to whatever is under the finger: here, nonsense).
    await act(async () => {
      slider.props.onResponderGrant({ nativeEvent: { locationX: 24, pageX: 40 } });
    });
    await act(async () => {
      slider.props.onResponderMove({ nativeEvent: { locationX: 3, pageX: 68 } });
    });
    await act(async () => {
      slider.props.onResponderRelease({ nativeEvent: { locationX: 3, pageX: 68 } });
    });
    expect(thumb("Minimum price").props.accessibilityValue).toEqual({ text: "A$10" });
    expect(onChange).toHaveBeenLastCalledWith({ low: 2, high: 15 });
    // The sheet's scroll view can't take the drag away.
    expect(slider.props.onResponderTerminationRequest()).toBe(false);
  });
});

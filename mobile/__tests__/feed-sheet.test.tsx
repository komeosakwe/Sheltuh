import { act, render, screen } from "@testing-library/react-native";
import { StyleSheet, Text } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { createGestureController, getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import {
  DECELERATION,
  dragTo,
  FeedSheet,
  FLICK,
  PEEK_HEIGHT,
  projected,
  RUBBER,
  settleAt,
  SHEET_SPRING,
  type SheetSnap,
} from "~/fan/map/FeedSheet";

// Reanimated's Jest mock (jest.setup.ts), to spy on the sheet's spring.
const Reanimated = jest.requireMock<typeof import("react-native-reanimated")>("react-native-reanimated");

const HEIGHT = 700;
const PEEK = HEIGHT - PEEK_HEIGHT; // 400 from the top
const NEARBY = 300;

describe("where a release goes", () => {
  it("projects the release with the scroll view's deceleration, as Apple's sheets do", () => {
    // v * 0.998 / 0.002 / 1000: a 1000 pt/s flick coasts 499 pt.
    expect(DECELERATION).toBe(0.998);
    expect(projected(400, -1000)).toBeCloseTo(-99);
    expect(projected(400, 0)).toBe(400);
  });

  it("carries a fast flick up from the peek all the way to the top, over the middle rest", () => {
    expect(settleAt([0, NEARBY, PEEK], PEEK, 380, -1500)).toBe(0);
  });

  it("moves on at least one rest for a flick, even a short one, and never back to where it started", () => {
    // Projected 380 - 0.499 * 350 ≈ 205: nearest is the middle rest.
    expect(settleAt([0, NEARBY, PEEK], PEEK, 395, -FLICK - 50)).toBe(NEARBY);
    // Two rests: a short flick up from the peek still opens it.
    expect(settleAt([0, PEEK], PEEK, 395, -FLICK - 50)).toBe(0);
    // And a short flick down from the top closes it.
    expect(settleAt([0, PEEK], 0, 10, FLICK + 50)).toBe(PEEK);
  });

  it("settles a slow let-go at the nearest rest", () => {
    expect(settleAt([0, PEEK], PEEK, 250, 0)).toBe(PEEK);
    expect(settleAt([0, PEEK], PEEK, 150, -50)).toBe(0);
  });

  it("follows the finger 1:1, stops at the top and rubber-bands below the peek", () => {
    expect(dragTo(200, PEEK)).toBe(200);
    expect(dragTo(-40, PEEK)).toBe(0);
    expect(dragTo(PEEK + 100, PEEK)).toBe(PEEK + 100 * RUBBER);
  });
});

function Sheet({
  snap,
  onSnap,
  reducedMotion = false,
}: {
  snap: SheetSnap;
  onSnap: (snap: SheetSnap) => void;
  reducedMotion?: boolean;
}) {
  return (
    <GestureHandlerRootView>
      <FeedSheet
        snap={snap}
        onSnap={onSnap}
        nearby={false}
        height={HEIGHT}
        above={100}
        reducedMotion={reducedMotion}
        title="For you"
        lines={[]}
      >
        {() => <Text>Feed</Text>}
      </FeedSheet>
    </GestureHandlerRootView>
  );
}

/**
 * The sheet's top as rendered. Reanimated's Jest mock makes a new shared value on each render, so a drag's
 * moves can't be read back from the style: the tests read the spring it asks for and what the screen is told.
 */
const top = () => StyleSheet.flatten(screen.getByTestId("feed-sheet").props.style).transform[0].translateY as number;

describe("the sheet's drag", () => {
  it("follows the finger, then springs on from the flick's own speed and says where it rests once there", async () => {
    const onSnap = jest.fn();
    const spring = jest.spyOn(Reanimated, "withSpring");
    try {
      await render(<Sheet snap="peek" onSnap={onSnap} />);
      expect(top()).toBe(PEEK);
      const pan = createGestureController(getByGestureTestId("feed-sheet-pan"));
      await act(async () => {
        pan.begin();
        pan.activate();
        pan.update({ translationY: -60, velocityY: -1800 });
      });
      // Under the finger (dragTo, above): set straight, no animation in between.
      expect(spring).not.toHaveBeenCalled();
      await act(async () => {
        pan.end({ translationY: -60, velocityY: -1800 });
      });
      // A physical spring from the finger's velocity, no fixed duration.
      expect(spring).toHaveBeenLastCalledWith(
        0,
        expect.objectContaining({ ...SHEET_SPRING, velocity: -1800 }),
        expect.any(Function),
      );
      expect(spring.mock.lastCall?.[1]).not.toHaveProperty("duration");
      expect(onSnap).toHaveBeenCalledWith("full");
    } finally {
      spring.mockRestore();
    }
  });

  it("goes back to the peek from a short slow drag, without telling the screen anything", async () => {
    const onSnap = jest.fn();
    const spring = jest.spyOn(Reanimated, "withSpring");
    try {
      await render(<Sheet snap="peek" onSnap={onSnap} />);
      const pan = createGestureController(getByGestureTestId("feed-sheet-pan"));
      await act(async () => {
        pan.begin();
        pan.activate();
        pan.update({ translationY: -40, velocityY: -20 });
        pan.end({ translationY: -40, velocityY: -20 });
      });
      expect(spring).toHaveBeenLastCalledWith(PEEK, expect.objectContaining({ velocity: -20 }), expect.any(Function));
      expect(onSnap).not.toHaveBeenCalled();
    } finally {
      spring.mockRestore();
    }
  });

  it("jumps with Reduce Motion on: no spring", async () => {
    const onSnap = jest.fn();
    const spring = jest.spyOn(Reanimated, "withSpring");
    try {
      await render(<Sheet snap="peek" onSnap={onSnap} reducedMotion />);
      spring.mockClear();
      const pan = createGestureController(getByGestureTestId("feed-sheet-pan"));
      await act(async () => {
        pan.begin();
        pan.activate();
        pan.update({ translationY: -80, velocityY: -1500 });
        pan.end({ translationY: -80, velocityY: -1500 });
      });
      expect(spring).not.toHaveBeenCalled();
      expect(onSnap).toHaveBeenCalledWith("full");
    } finally {
      spring.mockRestore();
    }
  });

  it("open, drags only from its heading (the feed scrolls and pulls to refresh), and a flick down closes it", async () => {
    const onSnap = jest.fn();
    const spring = jest.spyOn(Reanimated, "withSpring");
    await render(<Sheet snap="full" onSnap={onSnap} />);
    expect(top()).toBe(0);
    expect(getByGestureTestId("feed-sheet-pan").config.enabled).toBe(false);
    const head = createGestureController(getByGestureTestId("feed-sheet-head-pan"));
    await act(async () => {
      head.begin();
      head.activate();
      head.update({ translationY: 50, velocityY: 1600 });
      head.end({ translationY: 50, velocityY: 1600 });
    });
    expect(spring).toHaveBeenLastCalledWith(PEEK, expect.objectContaining({ velocity: 1600 }), expect.any(Function));
    expect(onSnap).toHaveBeenCalledWith("peek");
    spring.mockRestore();
  });
});

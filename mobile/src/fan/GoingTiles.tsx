import { useLayoutEffect, useRef, useState } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { brand, dark, figma, motion, space } from "~/theme/tokens";
import { Icon } from "~/ui/Icon";
import { reducedFade, timing } from "~/ui/motion";
import { UMark } from "~/ui/UMark";
import { useReducedMotion } from "~/ui/useReducedMotion";

/** A tile's side: App v8's avatar stack square (24), each 8 over the last, edged in the page's black. */
export const GOING_TILE_SIZE = 24;
/** One place in the stack: a tile less the 8 it overlaps the last. */
export const GOING_TILE_STEP = GOING_TILE_SIZE - space(1);
/** How far your square comes from as it arrives (the owner's 03 C: 8 from the left). */
const YOU_FROM = -space(1);

type Animatable = Animated.WithAnimatedValue<object>;

/**
 * The going row's three squares as brand tiles (the owner's option B, 21 Dec 2026): the Ü in black on signal orange,
 * plain cream, then the two-dot mark in black on white. They fill the slots that have no real face, which on the
 * event page is all of them: the public going count carries no faces (and below 3 not even a number), so these are
 * never other people, real or made up. `you`: the account's own going, a signal-orange square with a tick (the
 * Going button's) at the front of the stack: the one square that stands for a person, and only ever the person
 * looking. Decoration only: the row's own label says what it means. `motion`: useYouArrive's styles.
 */
export function GoingTiles({ you = false, motion: moving }: { you?: boolean; motion?: { you: Animatable; others: Animatable } }) {
  return (
    <View testID="going-tiles" style={styles.stack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {you ? (
        <Animated.View testID="going-tile-you" style={[styles.tile, { backgroundColor: brand.signal }, moving?.you]}>
          <Icon name="check" size={14} color={brand.signalForeground} />
        </Animated.View>
      ) : null}
      {/* The brand tiles, each shifting the place they've moved as your square arrives. */}
      <Animated.View testID="going-tile-u" style={[styles.tile, you && styles.overlap, { backgroundColor: brand.signal }, moving?.others]}>
        <UMark size={14} color={brand.signalForeground} />
      </Animated.View>
      <Animated.View testID="going-tile-cream" style={[styles.tile, styles.overlap, { backgroundColor: figma.cream }, moving?.others]} />
      <Animated.View testID="going-tile-dots" style={[styles.tile, styles.overlap, styles.dots, { backgroundColor: brand.paper }, moving?.others]}>
        <View style={styles.dot} />
        <View style={styles.dot} />
      </Animated.View>
    </View>
  );
}

/**
 * "I'm going": your square arrives (the owner's 03 C, "the stack slides"). Each new `key` (a tap that made you going)
 * slides your square in from 8 to the left as it fades in, while the tiles behind it and the row's words shift the
 * one place they've moved, over motion.base with ease-settle. Reduce Motion: your square fades in over
 * motion.reduced and nothing slides. Set before the frame is drawn, so nothing shows in its new place first.
 */
export function useYouArrive(key: number): { you: Animatable; others: Animatable } {
  const reducedMotion = useReducedMotion();
  const [arrived] = useState(() => new Animated.Value(1));
  const [shifted] = useState(() => new Animated.Value(1));
  const last = useRef(key);
  useLayoutEffect(() => {
    if (key === last.current) return;
    last.current = key;
    let run: Animated.CompositeAnimation;
    if (reducedMotion) {
      shifted.setValue(1);
      arrived.setValue(0);
      run = reducedFade(arrived, 1);
    } else {
      arrived.setValue(0);
      shifted.setValue(0);
      run = Animated.parallel([timing(arrived, 1, motion.base, "settle"), timing(shifted, 1, motion.base, "settle")]);
    }
    run.start();
    // Cut short (it's undone, or the page goes): straight to the end.
    return () => {
      run.stop();
      arrived.setValue(1);
      shifted.setValue(1);
    };
  }, [key, reducedMotion, arrived, shifted]);
  return {
    you: {
      opacity: arrived,
      transform: [{ translateX: arrived.interpolate({ inputRange: [0, 1], outputRange: [reducedMotion ? 0 : YOU_FROM, 0] }) }],
    },
    others: { transform: [{ translateX: shifted.interpolate({ inputRange: [0, 1], outputRange: [-GOING_TILE_STEP, 0] }) }] },
  };
}

const styles = StyleSheet.create({
  stack: { flexDirection: "row" },
  tile: {
    width: GOING_TILE_SIZE,
    height: GOING_TILE_SIZE,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: dark.background,
    alignItems: "center",
    justifyContent: "center",
  },
  overlap: { marginLeft: -space(1) },
  // The account screens' two-dot mark (two squares a side apart, radius a quarter of the side), at tile size.
  dots: { flexDirection: "row", columnGap: 3 },
  dot: { width: 4, height: 4, borderRadius: 1, backgroundColor: brand.ink },
});

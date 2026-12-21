import { Image } from "expo-image";
import * as SplashScreen from "expo-splash-screen";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useReducedMotion,
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { WORDMARK_PATH, WORDMARK_VIEW_BOX } from "~/brand/wordmark-path";
import { PaletteScope } from "~/theme/palette";
import { brand, dark, radius, space } from "~/theme/tokens";
import { AppText } from "./AppText";
import { valueAt, WINK, WinkMark, type Track } from "./Wink";

/** The owner's street photo, the Ü drawn on its subject's face (public/brand/auth-smileys-street.jpg, A1's photo). */
const PHOTO = require("../../assets/images/opening-street.jpg") as number;

/** A1's headline and line. */
export const OPENING_HEADLINE = "Where are ü tonight?";
export const OPENING_LINE = "Fashion, music, art and culture nights in Melbourne. See who’s going, then go.";

/** The splash draws the Ü 140pt tall (scripts/make-icons.mjs: 560 of a 576 square, at 144): the same here. */
export const OPENING_MARK_HEIGHT = 140;

/**
 * The opening, as fractions of its 2s: the splash's Ü winks (0.1–0.4 of the run is WINK's 0.8s), gives way to A1's
 * page (the photo, the wordmark, the headline) settling in, which holds, then fades to show the map underneath.
 */
const OPENING_MS = 2000;
export const OPENING = {
  duration: OPENING_MS,
  /** The wink's own progress (0 to 1) along the run: WINK's 0.8s from the start. */
  wink: { at: [0, WINK.duration / OPENING_MS], values: [0, 1] },
  mark: { at: [0, 0.4, 0.5], values: [1, 1, 0] },
  page: { at: [0, 0.4, 0.58, 1], values: [0, 0, 1, 1] },
  /** The photo's scale, easing in to 1. */
  zoom: { at: [0.4, 0.7], values: [1.06, 1] },
  cover: { at: [0, 0.84, 1], values: [1, 1, 0] },
} satisfies Record<string, Track | number>;

/** With Reduce Motion on: A1's page, still, for this long, then the map. */
export const OPENING_STILL_MS = 1200;
/** A tap's quick fade to the map. */
const SKIP_MS = 180;
/**
 * The longest it waits for the splash to go and the app underneath to be up before it runs anyway, so a lost
 * signal can never keep it on screen.
 */
export const OPENING_WAIT_MS = 6000;

/**
 * The app's opening page, on each cold start: the static splash hands over to the same Ü in the same place, which
 * winks, then A1's welcome (the owner's photo, the SHELTÜH wordmark, "Where are ü tonight?" in Bootzy) comes in and
 * fades to show the map, already loaded underneath: about 2s in all, and a tap skips it. With Reduce Motion on, no
 * wink or movement: A1's page, still, then the map. It runs on the UI thread (Reanimated), so the map's loading
 * doesn't stutter it. Reduce Motion is read as it starts (Reanimated's own reading), so it never starts a wink.
 *
 * Its clock starts only once the static splash has gone (hideAsync has settled) and the app underneath has
 * rendered (`appReady`), then a frame later: until then it holds its first frame, the splash's own Ü on black.
 * Started at mount, the whole 2s ran out under the splash while the phone built the map, so it never showed.
 */
export function Opening({
  fontsReady,
  appReady,
  onDone,
}: {
  fontsReady: boolean;
  /** The app underneath has rendered its first screen (its heavy first render is over). */
  appReady: boolean;
  onDone: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const t = useSharedValue(reducedMotion ? 0.6 : 0);
  const done = useRef(false);
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  // The splash has gone (or there was none to hide): set from onLayout's hideAsync.
  const [splashGone, setSplashGone] = useState(false);
  const [waitedOut, setWaitedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaitedOut(true), OPENING_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const [started, setStarted] = useState(false);
  const ready = waitedOut || (splashGone && appReady);
  useEffect(() => {
    if (!ready || started) return;
    // A frame on, so its first moving frame is drawn after the app's.
    const frame = requestAnimationFrame(() => setStarted(true));
    return () => cancelAnimationFrame(frame);
  }, [ready, started]);

  useEffect(() => {
    if (!started) return;
    if (reducedMotion) {
      t.set(0.6);
      const timer = setTimeout(finish, OPENING_STILL_MS);
      return () => clearTimeout(timer);
    }
    t.set(withTiming(1, { duration: OPENING.duration, easing: Easing.linear }));
    const timer = setTimeout(finish, OPENING.duration);
    return () => clearTimeout(timer);
  }, [started, t, reducedMotion, finish]);

  const skip = useCallback(() => {
    if (reducedMotion) return finish();
    t.set(withTiming(1, { duration: SKIP_MS }));
    setTimeout(finish, SKIP_MS);
  }, [t, reducedMotion, finish]);

  const wink = useDerivedValue(() => valueAt(OPENING.wink, t.value));
  const cover = useAnimatedStyle(() => ({ opacity: valueAt(OPENING.cover, t.value) }));
  const mark = useAnimatedStyle(() => ({ opacity: valueAt(OPENING.mark, t.value) }));
  const page = useAnimatedStyle(() => ({ opacity: valueAt(OPENING.page, t.value) }));
  const photo = useAnimatedStyle(() => ({ transform: [{ scale: valueAt(OPENING.zoom, t.value) }] }));

  return (
    <Animated.View
      testID="opening"
      style={[styles.cover, cover]}
      // The splash goes once this is on screen, so there's no gap between them.
      onLayout={() => {
        // It rejects only when there's no native splash to hide (Expo Go's own, the web): it's gone either way.
        SplashScreen.hideAsync()
          .catch(() => undefined)
          .then(() => setSplashGone(true));
      }}
    >
      {/* Outside the fan side's screens: its own dark palette (white words on black). */}
      <PaletteScope palette={dark}>
        <Pressable
          testID="opening-skip"
          accessibilityRole="button"
          accessibilityLabel="Sheltüh. Where are you tonight? Skip to the map"
          onPress={skip}
          style={styles.fill}
        >
          <Animated.View
            style={[
              styles.page,
              { paddingTop: insets.top + 4, paddingBottom: Math.max(insets.bottom, space(2)) + space(2) },
              page,
            ]}
          >
            {/* A1's photo, 16 in, from just under the status bar; it takes the room A1's Log in and Sign up have. */}
            <View style={styles.photoFrame}>
              <Animated.View style={[styles.fill, photo]}>
                <Image
                  source={PHOTO}
                  style={styles.fill}
                  contentFit="cover"
                  contentPosition="top"
                  accessibilityIgnoresInvertColors
                />
              </Animated.View>
            </View>
            {/* Its words wait for the fonts (Bootzy), which are in by the time the page shows. */}
            <View testID="opening-words" style={[styles.content, !fontsReady && styles.hidden]}>
              <Svg
                width={120}
                height={(120 * 98.749) / 435.523}
                viewBox={WORDMARK_VIEW_BOX}
                fill={brand.signal}
                style={styles.wordmark}
              >
                <Path d={WORDMARK_PATH} />
              </Svg>
              <AppText variant="fDisplay" maxFontSizeMultiplier={1.2}>
                {OPENING_HEADLINE}
              </AppText>
              <AppText variant="fBodyM" tone="muted" maxFontSizeMultiplier={1.3}>
                {OPENING_LINE}
              </AppText>
            </View>
          </Animated.View>
          {reducedMotion ? null : (
            <Animated.View style={[styles.markLayer, mark]} pointerEvents="none">
              <WinkMark height={OPENING_MARK_HEIGHT} progress={wink} />
            </Animated.View>
          )}
        </Pressable>
      </PaletteScope>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "#000000" },
  fill: { flex: 1 },
  page: { flex: 1, paddingHorizontal: space(2) },
  photoFrame: { flex: 1, borderRadius: radius.control, overflow: "hidden", backgroundColor: dark.surface },
  // A1: 24 under the photo; the wordmark, 16, the headline, 16, the line.
  content: { paddingTop: space(3), rowGap: space(2) },
  wordmark: { marginVertical: 4 },
  hidden: { opacity: 0 },
  markLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
});

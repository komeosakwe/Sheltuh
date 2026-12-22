import * as SplashScreen from "expo-splash-screen";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet } from "react-native";
import Animated, { useReducedMotion, Easing, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { WelcomeActions, WelcomePage } from "./WelcomePage";
import { valueAt, WINK, WinkMark, type Track } from "./Wink";

export { OPENING_HEADLINE, OPENING_LINE } from "./WelcomePage";

/** The splash draws the Ü 140pt tall (scripts/make-icons.mjs: 560 of a 576 square, at 144): the same here. */
export const OPENING_MARK_HEIGHT = 140;

/**
 * Who the opening is for. `welcome`: nobody is signed in, so it ends on A1 Welcome (Log in, Sign up), the only way
 * in (docs/design/app-opening.md). `returning`: an account is signed in, so a short wink and straight to the map.
 */
export type OpeningMode = "welcome" | "returning";

/** A run's keyframes in ms from its start, turned into fractions of its length for the UI thread. */
type Keys = { at: number[]; values: number[] };
export interface OpeningRun {
  duration: number;
  wink: Track;
  mark: Track;
  page: Track;
  zoom: Track;
  cover: Track;
}
function run(duration: number, keys: Record<Exclude<keyof OpeningRun, "duration">, Keys>): OpeningRun {
  const track = ({ at, values }: Keys): Track => ({ at: at.map((ms) => ms / duration), values });
  return { duration, wink: track(keys.wink), mark: track(keys.mark), page: track(keys.page), zoom: track(keys.zoom), cover: track(keys.cover) };
}

/**
 * Signed out, 2.8s (docs/design/app-opening.md has the why): the Ü holds still 0.4s (the hand-over from the splash
 * reads as one mark), winks (WINK's 0.8s), holds 0.4s, then gives way, fading out over 0.3s as A1's page fades in
 * over 0.6s, its photo easing from 106% to rest over 0.9s; then the cover fades over 0.3s onto the welcome screen,
 * the same page, so only Log in and Sign up come in. A1 then stays: no browsing without an account.
 */
export const OPENING_WELCOME = run(2800, {
  wink: { at: [400, 400 + WINK.duration], values: [0, 1] },
  mark: { at: [0, 1600, 1900], values: [1, 1, 0] },
  page: { at: [0, 1600, 2200], values: [0, 0, 1] },
  // An ease-out, in straight pieces: most of the settle early, the last of it slow.
  zoom: { at: [1600, 1900, 2200, 2500], values: [1.06, 1.025, 1.007, 1] },
  cover: { at: [0, 2500, 2800], values: [1, 1, 0] },
});

/** Signed in, 1.7s: the Ü holds 0.3s, winks, holds 0.2s, and the cover fades over 0.4s onto the map. */
export const OPENING_RETURNING = run(1700, {
  wink: { at: [300, 300 + WINK.duration], values: [0, 1] },
  mark: { at: [0, 1700], values: [1, 1] },
  page: { at: [0, 1700], values: [0, 0] },
  zoom: { at: [0, 1700], values: [1, 1] },
  cover: { at: [0, 1300, 1700], values: [1, 1, 0] },
});

export function openingRun(mode: OpeningMode): OpeningRun {
  return mode === "welcome" ? OPENING_WELCOME : OPENING_RETURNING;
}

/** With Reduce Motion on, signed in: the Ü, still, for this long, then the map (signed out: the welcome screen at once). */
export const OPENING_STILL_MS = 600;
/** A tap's quick finish: on to A1, or the map. */
const SKIP_MS = 180;
/**
 * The longest it waits for the splash to go, the app underneath to be up and the sign-in to be read before it runs
 * anyway (as `welcome` if the sign-in still isn't known), so a lost signal can never keep it on screen.
 */
export const OPENING_WAIT_MS = 6000;

/**
 * The app's opening page, on each cold start: the static splash hands over to the same Ü in the same place, which
 * winks; then, signed out, A1 Welcome comes in and the welcome screen underneath (the same page) takes over, or,
 * signed in, the map underneath shows. A tap hurries it on (to A1, or the map). With Reduce Motion on, no wink or
 * movement. It runs on the UI thread (Reanimated), so the app's loading doesn't stutter it.
 *
 * Its clock starts only once the static splash has gone (hideAsync has settled), the app underneath has rendered
 * (`appReady`) and the sign-in is known (`mode`), then a frame later: until then it holds its first frame, the
 * splash's own Ü on black. The run is fixed as it starts: a sign-in landing mid-run doesn't change it.
 */
export function Opening({
  fontsReady,
  appReady,
  mode,
  onDone,
}: {
  fontsReady: boolean;
  /** The app underneath has rendered its first screen (its heavy first render is over). */
  appReady: boolean;
  /** Who it's for, or null while the sign-in is still being read. */
  mode: OpeningMode | null;
  onDone: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const t = useSharedValue(0);
  const done = useRef(false);
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  const [splashGone, setSplashGone] = useState(false);
  const [waitedOut, setWaitedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaitedOut(true), OPENING_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const [started, setStarted] = useState<OpeningMode | null>(null);
  const ready = waitedOut || (splashGone && appReady && mode !== null);
  useEffect(() => {
    if (!ready || started) return;
    // A frame on, so its first moving frame is drawn after the app's.
    const frame = requestAnimationFrame(() => setStarted(mode ?? "welcome"));
    return () => cancelAnimationFrame(frame);
  }, [ready, started, mode]);

  useEffect(() => {
    if (!started) return;
    if (reducedMotion) {
      // Signed out, the welcome screen underneath is A1 itself: nothing to wait for.
      const timer = setTimeout(finish, started === "welcome" ? 0 : OPENING_STILL_MS);
      return () => clearTimeout(timer);
    }
    const { duration } = openingRun(started);
    t.set(withTiming(1, { duration, easing: Easing.linear }));
    const timer = setTimeout(finish, duration);
    return () => clearTimeout(timer);
  }, [started, t, reducedMotion, finish]);

  const skip = useCallback(() => {
    if (reducedMotion || !started) return finish();
    t.set(withTiming(1, { duration: SKIP_MS }));
    setTimeout(finish, SKIP_MS);
  }, [t, reducedMotion, started, finish]);

  const welcome = (started ?? mode ?? "welcome") === "welcome";
  const shown = openingRun(welcome ? "welcome" : "returning");
  const wink = useDerivedValue(() => valueAt(shown.wink, t.value));
  const cover = useAnimatedStyle(() => ({ opacity: valueAt(shown.cover, t.value) }));
  const mark = useAnimatedStyle(() => ({ opacity: valueAt(shown.mark, t.value) }));
  const page = useAnimatedStyle(() => ({ opacity: valueAt(shown.page, t.value) }));
  const photo = useAnimatedStyle(() => ({ transform: [{ scale: valueAt(shown.zoom, t.value) }] }));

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
          accessibilityLabel={welcome ? "Sheltüh. Where are you tonight? Skip to log in or sign up" : "Sheltüh. Skip to the map"}
          onPress={skip}
          style={styles.fill}
        >
          {welcome ? (
            <Animated.View testID="opening-page" style={[styles.fill, page]}>
              <WelcomePage photoStyle={photo} wordsHidden={!fontsReady} actions={<WelcomeActions placeholder onLogIn={finish} onSignUp={finish} onAbout={finish} />} />
            </Animated.View>
          ) : null}
          {/* The Ü: winking, or with Reduce Motion on, still (its clock never runs). */}
          <Animated.View style={[styles.markLayer, mark]} pointerEvents="none">
            <WinkMark height={OPENING_MARK_HEIGHT} progress={wink} />
          </Animated.View>
        </Pressable>
      </PaletteScope>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "#000000" },
  fill: { flex: 1 },
  markLayer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
});

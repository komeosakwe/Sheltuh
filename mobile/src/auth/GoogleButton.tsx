import type { Ref } from "react";
import { Pressable, StyleSheet, Text, View, type PressableInstance } from "react-native";
import Svg, { Path } from "react-native-svg";
import { GOOGLE_G_PATHS, GOOGLE_G_VIEW_BOX } from "~/brand/google-g-paths";
import { useLargeText } from "~/fan/large-text";
import { fonts, googleButton, radius, space, TARGET_MIN } from "~/theme/tokens";

/** Google's G (public/auth/google-g.svg), 24 tall. The same on both palettes; the button's label names it. */
export function GoogleG({ size = 24 }: { size?: number }) {
  return (
    <Svg
      testID="google-g"
      width={size}
      height={size}
      viewBox={GOOGLE_G_VIEW_BOX}
      preserveAspectRatio="xMidYMid meet"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {GOOGLE_G_PATHS.map((path) => (
        <Path key={path.fill} d={path.d} fill={path.fill} />
      ))}
    </Svg>
  );
}

/** Its height at large text (§2.2), as Apple's beside it. */
export const PROVIDER_BUTTON_LARGE_HEIGHT = 56;

interface Props {
  onPress: () => void;
  /** Google's Light colours (the light sheet) or Dark (the fan screens, a dark sheet). */
  scheme: "light" | "dark";
  /** A sign-in is under way: said as busy, still focusable, taps ignored. Never greyed (vendor colours). */
  busy?: boolean;
  /** For moving focus back to it (a cancelled sheet). */
  ref?: Ref<PressableInstance>;
}

/**
 * "Continue with Google" (docs/design/app-fan-b1.md §5.10a): our button with Google's parts (the G, a 1pt stroke,
 * Google's Light or Dark colours), matched to Apple's system button beside it: full width, 48 tall (56 at large
 * text), radius 8, the title in the app's font (Instrument Sans Medium; no Roboto is bundled, §8). Pressed: the
 * title's colour at 12% over the fill, at once. Also for the delete screen's re-authentication.
 */
export function GoogleButton({ onPress, scheme, busy = false, ref }: Props) {
  const colours = googleButton[scheme];
  const large = useLargeText();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      accessibilityState={{ busy }}
      onPress={() => {
        if (!busy) onPress();
      }}
      style={[
        styles.button,
        { minHeight: large ? PROVIDER_BUTTON_LARGE_HEIGHT : TARGET_MIN, backgroundColor: colours.fill, borderColor: colours.stroke },
      ]}
    >
      {({ pressed }) => (
        <>
          {pressed ? <View testID="google-pressed" style={[styles.pressed, { backgroundColor: colours.text }]} /> : null}
          <View style={styles.slot}>
            <GoogleG />
          </View>
          <Text maxFontSizeMultiplier={1.6} style={[styles.title, { color: colours.text }]}>
            Continue with Google
          </Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: "100%",
    borderRadius: radius.control,
    borderWidth: 1,
    // The button's 12, less the 1pt border: the resting box is 48 with the title's one 24pt line.
    paddingVertical: 11,
    paddingLeft: 0,
    paddingRight: space(3),
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
  },
  // Inside the 1pt border, so the stroke stays as it is.
  pressed: { ...StyleSheet.absoluteFill, borderRadius: radius.control - 1, opacity: 0.12 },
  // The web's 2.875rem square's width (48 less the border); the G centred in it, as Apple's logo sits.
  slot: { width: 46, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: fonts.medium, fontSize: 20, lineHeight: 24, letterSpacing: 0, textAlign: "center", flexShrink: 1 },
});

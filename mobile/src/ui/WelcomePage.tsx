import { Image } from "expo-image";
import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { type AnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { WORDMARK_PATH, WORDMARK_VIEW_BOX } from "~/brand/wordmark-path";
import { brand, dark, radius, space } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { ButtonPair } from "./ButtonPair";
import { TextLink } from "./TextLink";

/** The owner's street photo, the Ü drawn on its subject's face (public/brand/auth-smileys-street.jpg, A1's photo). */
const PHOTO = require("../../assets/images/opening-street.jpg") as number;

/** A1's headline and line. */
export const OPENING_HEADLINE = "Where are ü tonight?";
export const OPENING_LINE = "Fashion, music, art and culture nights in Melbourne. See who’s going, then go.";

/**
 * App v8's A1 Welcome, as one layout for both places it shows: the opening page draws it over the app as the Ü's
 * wink ends, and the welcome screen (src/app/(fan)/welcome.tsx) is the same page with its buttons working, so the
 * opening fades onto it without a jump. The photo 16 in from just under the status bar, taking the room left; 24
 * under it the wordmark, the headline (Bootzy) and the line, 16 apart; then Log in and Sign up; 32 over the home bar.
 */
export function WelcomePage({
  actions,
  photoStyle,
  wordsHidden = false,
}: {
  /** Log in and Sign up (WelcomeActions). */
  actions: ReactNode;
  /** The opening's ease of the photo into place. */
  photoStyle?: StyleProp<AnimatedStyle<StyleProp<ViewStyle>>>;
  /** The words wait for the fonts (Bootzy). */
  wordsHidden?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.page, { paddingTop: insets.top + 4, paddingBottom: Math.max(insets.bottom, space(2)) + space(4) }]}>
      <View style={styles.photoFrame}>
        <Animated.View style={[styles.fill, photoStyle]}>
          <Image source={PHOTO} style={styles.fill} contentFit="cover" contentPosition="top" accessibilityIgnoresInvertColors />
        </Animated.View>
      </View>
      <View testID="opening-words" style={[styles.content, wordsHidden && styles.hidden]}>
        <Svg width={120} height={(120 * 98.749) / 435.523} viewBox={WORDMARK_VIEW_BOX} fill={brand.signal} style={styles.wordmark}>
          <Path d={WORDMARK_PATH} />
        </Svg>
        <AppText variant="fDisplay" maxFontSizeMultiplier={1.2}>
          {OPENING_HEADLINE}
        </AppText>
        <AppText variant="fBodyM" tone="muted" maxFontSizeMultiplier={1.3}>
          {OPENING_LINE}
        </AppText>
        {actions}
      </View>
    </View>
  );
}

/**
 * A1's two buttons, side by side: Log in (outline) and Sign up (orange); then About and legal, which A1 doesn't draw:
 * the privacy policy, help and account deletion have to be in reach without signing in (App Store guideline 5.1.1).
 * `placeholder`: the same, unseen and out of reach (the opening page keeps their room so its page lines up with the
 * welcome screen's).
 */
export function WelcomeActions({
  onLogIn,
  onSignUp,
  onAbout,
  placeholder = false,
}: {
  onLogIn: () => void;
  onSignUp: () => void;
  onAbout: () => void;
  placeholder?: boolean;
}) {
  return (
    <View
      testID={placeholder ? "welcome-actions-placeholder" : "welcome-actions"}
      style={[styles.actions, placeholder && styles.hidden]}
      pointerEvents={placeholder ? "none" : "auto"}
      accessibilityElementsHidden={placeholder}
      importantForAccessibility={placeholder ? "no-hide-descendants" : "auto"}
    >
      <ButtonPair>
        <Button paired variant="outline" label="Log in" onPress={onLogIn} />
        <Button paired variant="signal" label="Sign up" onPress={onSignUp} />
      </ButtonPair>
      <View style={styles.about}>
        <TextLink label="About and legal" hint="Privacy, help and deleting your account" onPress={onAbout} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: space(2), backgroundColor: dark.background },
  fill: { flex: 1 },
  photoFrame: { flex: 1, borderRadius: radius.control, overflow: "hidden", backgroundColor: dark.surface },
  content: { paddingTop: space(3), rowGap: space(2) },
  wordmark: { marginVertical: 4 },
  actions: { rowGap: space(1) },
  // Its 48 target takes some of the room under it: the words sit where A1's bottom margin starts.
  about: { alignItems: "center", marginBottom: -space(2) },
  hidden: { opacity: 0 },
});

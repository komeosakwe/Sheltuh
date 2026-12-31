import { stripBottom } from "./Screen";
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Modal, Pressable, StyleSheet, View, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PaletteScope } from "~/theme/palette";
import { dark, figma, radius, space, type Palette } from "~/theme/tokens";
import { focusOn } from "./announce";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { useSheetMotion } from "./sheet-motion";

/** App v8's grey sheet: Dark's colours on the raised `#303030`. */
const raised: Palette = { ...dark, card: figma.raised };

interface Action {
  label: string;
  onPress: () => void;
  hint?: string;
}

interface Props {
  visible: boolean;
  title: string;
  /** The question's or the problem's words, under the title. */
  body?: string;
  /** The way out (outline, at the left): "Leave", "Pay by card". */
  secondary: Action;
  /** The main action (orange, at the right): "Keep buying", "Try again". */
  primary: Action;
  /** The scrim, Android's back button and VoiceOver's escape: the safe choice (usually `primary`'s, staying put). */
  onDismiss: () => void;
  /** What the scrim is called: `primary`'s label unless the safe choice is the other one ("Cancel", not "Block"). */
  dismissLabel?: string;
  /** The main action is on its way: its button says so, and neither can be pressed. */
  busyLabel?: string;
  children?: ReactNode;
}

/**
 * App v8's `App / Bottom sheet · dialog` (E4-X1 "Leave checkout?", E4-AP3): a question at the bottom of the screen over
 * the dimmed page, on the raised grey with its grabber, the title (Mobile/H3), its words (Body/S Strong, muted), then two
 * buttons side by side, the way out (outline) and the main action (orange). Modal to screen readers, focus on its
 * title as it opens.
 */
export function DialogSheet({ visible, title, body, secondary, primary, onDismiss, dismissLabel, busyLabel, children }: Props) {
  const insets = useSafeAreaInsets();
  const moving = useSheetMotion(visible);
  const titleRef = useRef<TextInstance>(null);
  useEffect(() => {
    if (visible) return focusOn(titleRef);
    return undefined;
  }, [visible]);
  return (
    // It slides up as its scrim fades in, as every sheet does (sheet-motion.ts, the owner's 11 B).
    <Modal visible={moving.mounted} transparent statusBarTranslucent animationType="none" onRequestClose={onDismiss}>
      <PaletteScope key={moving.opening} palette={raised}>
        {/* Closing, it's gone already for touch and for screen readers; only the slide is left. */}
        <View
          style={styles.scrim}
          pointerEvents={moving.closing ? "none" : "auto"}
          accessibilityElementsHidden={moving.closing}
          importantForAccessibility={moving.closing ? "no-hide-descendants" : "auto"}
        >
          <Animated.View pointerEvents="none" style={[styles.scrimFill, moving.scrim]} />
          <Pressable style={styles.dismiss} accessibilityRole="button" accessibilityLabel={dismissLabel ?? primary.label} onPress={onDismiss} />
          <Animated.View
            testID="dialog-sheet"
            accessibilityViewIsModal={!moving.closing}
            onAccessibilityEscape={onDismiss}
            onLayout={moving.onPanelLayout}
            style={[styles.panel, { paddingBottom: stripBottom(insets.bottom), paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }, moving.panel]}
          >
            <View style={styles.grabber} />
            <AppText ref={titleRef} variant="fH3" accessibilityRole="header" style={styles.title}>
              {title}
            </AppText>
            {body ? (
              <AppText variant="fBodySStrong" tone="muted" style={styles.body}>
                {body}
              </AppText>
            ) : null}
            {children}
            <View style={styles.actions}>
              <View style={styles.half}>
                <Button variant="outline" label={secondary.label} hint={secondary.hint} disabled={busyLabel !== undefined} onPress={secondary.onPress} />
              </View>
              <View style={styles.half}>
                <Button variant="signal" label={primary.label} hint={primary.hint} busy={busyLabel !== undefined} busyLabel={busyLabel} onPress={primary.onPress} />
              </View>
            </View>
          </Animated.View>
        </View>
      </PaletteScope>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end" },
  scrimFill: { ...StyleSheet.absoluteFill, backgroundColor: figma.dim },
  dismiss: { flex: 1 },
  panel: {
    backgroundColor: figma.raised,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    borderTopWidth: 1,
    borderColor: dark.surfaceBorder,
    paddingTop: 8,
  },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: figma.handle },
  // App v8's dialog (E4-X1), measured against the Figma: the title, its words and the buttons where it puts them.
  title: { marginTop: 17 },
  body: { marginTop: space(1) },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space(2), marginTop: space(2) },
  half: { flexGrow: 1, flexBasis: 136 },
});

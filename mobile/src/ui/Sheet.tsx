import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, View, type HostInstance, type TextInstance } from "react-native";
import { focusOn } from "./announce";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PaletteScope } from "~/theme/palette";
import { dark, fanLook, light, radius, space, TARGET_MIN, type Palette } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Icon } from "./Icon";
import { useReducedMotion } from "./useReducedMotion";

/** Behind the sheet: the web dialog's backdrop (black at 80%). */
const SCRIM = "rgba(0, 0, 0, 0.8)";

/** The sheet's colours: the fan side's dark `card`, or the Figma's white sheet (tokens.ts fanLook.sheet). */
export const sheetPalette = (): Palette => (fanLook.sheet === "light" ? light : dark);

interface Props {
  visible: boolean;
  title: string;
  /** A line under the title (the location sheet's address). */
  subtitle?: string;
  /** The scrim, Android's back button, VoiceOver's escape and the close button all call it. */
  onClose: () => void;
  /** A text button at the header's right ("Reset") in place of the close button. */
  action?: { label: string; onPress: () => void; accessibilityLabel?: string };
  /**
   * The header's close button when there's no `action` (default). False for a sheet whose footer is its Close (the
   * location sheet): the scrim, back and escape still close it.
   */
  headerClose?: boolean;
  /** One centred button under the content. */
  footer?: ReactNode;
  /** The control that opened it: screen-reader focus goes back to it on close. */
  returnFocusTo?: RefObject<HostInstance | null>;
  children: ReactNode;
}

/**
 * A bottom sheet (docs/design/app-fan-b1.md §5.7) on RN's Modal, as the door's UndoSheet builds it: a scrim that
 * closes it, a panel anchored to the bottom that scrolls inside at 90% of the screen, modal to screen readers,
 * with focus moved to its title on open and back to the opener on close. No drag gesture, so no grabber (the
 * Figma's light sheet has one: fanLook.sheet).
 */
export function Sheet({ visible, title, subtitle, onClose, action, headerClose = true, footer, returnFocusTo, children }: Props) {
  const reducedMotion = useReducedMotion();
  const palette = sheetPalette();
  const insets = useSafeAreaInsets();
  const titleRef = useRef<TextInstance>(null);
  const wasVisible = useRef(visible);

  useEffect(() => {
    if (visible && !wasVisible.current) {
      wasVisible.current = true;
      return focusOn(titleRef);
    }
    if (!visible && wasVisible.current) {
      wasVisible.current = false;
      const opener = returnFocusTo?.current;
      if (opener) AccessibilityInfo.sendAccessibilityEvent(opener, "focus");
    }
    return undefined;
  }, [visible, returnFocusTo]);

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType={reducedMotion ? "none" : "fade"}
      onRequestClose={onClose}
    >
      <PaletteScope palette={palette}>
        <View style={styles.scrim}>
          <Pressable style={styles.dismiss} accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} />
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            style={[
              styles.panel,
              { backgroundColor: palette.card, borderColor: palette.surfaceBorder, paddingBottom: insets.bottom + space(2) },
            ]}
          >
            {fanLook.sheet === "light" ? <View style={[styles.grabber, { backgroundColor: palette.surfaceBorder }]} /> : null}
            <View style={styles.header}>
              <AppText ref={titleRef} variant="heading" accessibilityRole="header" style={styles.title}>
                {title}
              </AppText>
              {action ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={action.accessibilityLabel ?? action.label}
                  onPress={action.onPress}
                  style={({ pressed }) => [styles.target, pressed && { backgroundColor: palette.hover }]}
                >
                  <AppText variant="button" style={styles.underline}>
                    {action.label}
                  </AppText>
                </Pressable>
              ) : headerClose ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={onClose}
                  style={({ pressed }) => [styles.target, styles.iconTarget, pressed && { backgroundColor: palette.hover }]}
                >
                  <Icon name="close" color={palette.foreground} />
                </Pressable>
              ) : null}
            </View>
            {subtitle ? (
              <AppText variant="metaM" tone="muted" style={styles.subtitle}>
                {subtitle}
              </AppText>
            ) : null}
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              {children}
              {footer ? <View style={styles.footer}>{footer}</View> : null}
            </ScrollView>
          </View>
        </View>
      </PaletteScope>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: SCRIM, justifyContent: "flex-end" },
  dismiss: { flex: 1 },
  panel: {
    maxHeight: "90%",
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingTop: space(3),
    paddingHorizontal: space(2),
  },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginTop: -space(1.5), marginBottom: space(1.5) },
  header: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  title: { flex: 1 },
  subtitle: { marginTop: space(0.5) },
  target: { minHeight: TARGET_MIN, minWidth: TARGET_MIN, justifyContent: "center", alignItems: "center", borderRadius: radius.control, paddingHorizontal: space(1) },
  iconTarget: { paddingHorizontal: 0 },
  underline: { textDecorationLine: "underline" },
  scroll: { flexGrow: 0 },
  content: { paddingTop: space(2), rowGap: space(3) },
  footer: { alignItems: "center", paddingTop: space(3) },
});

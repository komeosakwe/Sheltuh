import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, View, type HostInstance, type TextInstance } from "react-native";
import { focusOn } from "./announce";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFanLook } from "~/theme/fan-look";
import { PaletteScope } from "~/theme/palette";
import { dark, figma, light, radius, space, TARGET_MIN, type FanLook, type Palette } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { textActionLook } from "./fan-look";
import { Icon } from "./Icon";
import { useReducedMotion } from "./useReducedMotion";

/** Behind the sheet: App v8's `overlay/dim`. */
const SCRIM = figma.dim;

/** App v8's grey sheet: Dark's colours on the raised `#303030`. */
const raisedSheet: Palette = { ...dark, card: figma.raised };

/** The sheet's colours in `look`: the earlier Figma's white sheet, or App v8's grey one (tokens.ts FanLook.sheet). */
export const sheetPalette = (look: FanLook): Palette => (look.sheet === "light" ? light : raisedSheet);

interface SheetAction {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
}

interface Props {
  visible: boolean;
  title: string;
  /** A line under the title (the location sheet's address). */
  subtitle?: string;
  /** The scrim, Android's back button, VoiceOver's escape and the close button all call it. */
  onClose: () => void;
  /**
   * The sheet's secondary action ("Reset", "Clear"). With `primary` and FanLook.sheetFooter `pair` (and not
   * `oneButton`), an outline button beside it; otherwise a text action at the header's right, in place of the
   * close button.
   */
  action?: SheetAction;
  /**
   * A filter sheet's main button ("Show events"): beside `action` in an orange pair (FanLook.sheetFooter `pair`),
   * or one centred button with `action` in the header (`single`). No counts on it: the API gives none.
   */
  primary?: SheetAction;
  /**
   * The header's close button when there's no header action (default). False for a sheet whose footer is its Close
   * (the location sheet): the scrim, back and escape still close it.
   */
  headerClose?: boolean;
  /**
   * One main button, never the pair (the Figma's When and Price sheets, A6 and A7): `action` stays in the header,
   * and `primary` is a full-width solid (black) button in the Figma's look (`pair`), or centred in the brand's
   * (`single`).
   */
  oneButton?: boolean;
  /** Anything else under the content, centred (a location sheet's Close). */
  footer?: ReactNode;
  /** The control that opened it: screen-reader focus goes back to it on close. */
  returnFocusTo?: RefObject<HostInstance | null>;
  children: ReactNode;
}

/**
 * A bottom sheet (docs/design/app-fan-b1.md §5.7) on RN's Modal, as the door's UndoSheet builds it: a scrim that
 * closes it, a panel anchored to the bottom that scrolls inside at 90% of the screen, modal to screen readers,
 * with focus moved to its title on open and back to the opener on close. Its look is the one in scope
 * (`useFanLook()`, which reaches inside the Modal): the Figma's light sheet has a grabber (FanLook.sheet); the dark
 * one has none, as there's no drag gesture.
 */
export function Sheet({
  visible,
  title,
  subtitle,
  onClose,
  action,
  primary,
  oneButton = false,
  headerClose = true,
  footer,
  returnFocusTo,
  children,
}: Props) {
  const reducedMotion = useReducedMotion();
  const look = useFanLook();
  const palette = sheetPalette(look);
  const figmaFooter = look.sheetFooter === "pair";
  const pair = primary !== undefined && figmaFooter && !oneButton;
  const headerAction = pair ? undefined : action;
  const actionLook = textActionLook(look, palette, palette.card);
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
            testID="sheet-panel"
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            style={[
              styles.panel,
              { backgroundColor: palette.card, borderColor: palette.surfaceBorder, paddingBottom: insets.bottom + space(2) },
            ]}
          >
            <View testID="sheet-grabber" style={[styles.grabber, { backgroundColor: look.sheet === "light" ? palette.surfaceBorder : figma.handle }]} />
            <View style={styles.header}>
              <AppText ref={titleRef} variant="fH3" accessibilityRole="header" style={styles.title}>
                {title}
              </AppText>
              {headerAction ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={headerAction.accessibilityLabel ?? headerAction.label}
                  onPress={headerAction.onPress}
                  style={({ pressed }) => [styles.target, pressed && { backgroundColor: palette.hover }]}
                >
                  <AppText variant="fBodySStrong" style={[{ color: look.sheet === "light" ? actionLook.color : palette.foreground }, (actionLook.underline || look.sheet !== "light") && styles.underline]}>
                    {headerAction.label}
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
              {primary ? (
                pair ? (
                  <View style={styles.pair}>
                    {action ? (
                      <View style={styles.half}>
                        <Button variant="outline" label={action.label} accessibilityLabel={action.accessibilityLabel} onPress={action.onPress} />
                      </View>
                    ) : null}
                    <View style={styles.half}>
                      <Button variant="signal" label={primary.label} accessibilityLabel={primary.accessibilityLabel} onPress={primary.onPress} />
                    </View>
                  </View>
                ) : look.sheet === "light" ? (
                  <View style={[styles.footer, oneButton && figmaFooter && styles.wide]}>
                    <Button
                      hug={!(oneButton && figmaFooter)}
                      label={primary.label}
                      accessibilityLabel={primary.accessibilityLabel}
                      onPress={primary.onPress}
                    />
                  </View>
                ) : null
              ) : null}
              {footer ? <View style={styles.footer}>{footer}</View> : null}
            </ScrollView>
            {primary && !pair && look.sheet !== "light" ? (
              // App v8's bottom bar: a hairline, then the one orange button, centred.
              <View style={[styles.bottomBar, { borderTopColor: palette.surfaceBorder }]}>
                <Button hug variant="signal" label={primary.label} accessibilityLabel={primary.accessibilityLabel} onPress={primary.onPress} />
              </View>
            ) : null}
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
    paddingTop: space(1),
    paddingHorizontal: space(2),
  },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: space(1) },
  bottomBar: { borderTopWidth: 1, alignItems: "center", paddingTop: space(1), marginHorizontal: -space(2), marginTop: space(1) },
  header: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  title: { flex: 1 },
  subtitle: { marginTop: space(0.5) },
  target: { minHeight: TARGET_MIN, minWidth: TARGET_MIN, justifyContent: "center", alignItems: "center", borderRadius: radius.control, paddingHorizontal: space(1) },
  iconTarget: { paddingHorizontal: 0 },
  underline: { textDecorationLine: "underline" },
  scroll: { flexGrow: 0 },
  content: { paddingTop: space(1), paddingBottom: space(3), rowGap: space(3) },
  footer: { alignItems: "center", paddingTop: space(3) },
  wide: { alignItems: "stretch" },
  // Half each, side by side (a 320pt phone's column fits two 136s); stacked only on a narrower column. Labels wrap.
  pair: { flexDirection: "row", flexWrap: "wrap", gap: space(1), paddingTop: space(3) },
  half: { flexGrow: 1, flexBasis: 136 },
});

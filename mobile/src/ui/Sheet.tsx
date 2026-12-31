import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, Animated, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, View, type HostInstance } from "react-native";
import { focusOn } from "./announce";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFanLook } from "~/theme/fan-look";
import { PaletteScope } from "~/theme/palette";
import { dark, figma, light, radius, space, TARGET_MIN, type FanLook, type Palette } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { textActionLook } from "./fan-look";
import { IconButton } from "./IconButton";
import { stripBottom } from "./Screen";
import { useSheetMotion } from "./sheet-motion";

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
  /** iOS: the closed sheet has gone from the screen, so another screen can be presented (RN Modal's onDismiss). */
  onClosed?: () => void;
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
  /**
   * App v8's menu sheets (F1b, H1, U3): the grabber, then the rows, with no title or close button drawn. The grabber
   * is the sheet's heading for a screen reader (`title`), and the scrim, back and escape close it.
   */
  menu?: boolean;
  /**
   * `display`: the title in Bootzy with the action at its right edge (D1's Filters). `plain`: the title with the content
   * right under it and no close button (E6). Default: the title, its line and the close button (E3).
   */
  head?: "display" | "plain";
  /** There's a field in it (E3's promo code): the sheet rises above the keyboard. */
  keyboard?: boolean;
  /** The content's end is near: a list in the sheet reads its next page. */
  onEndReached?: () => void;
  /** The control that opened it: screen-reader focus goes back to it on close. */
  returnFocusTo?: RefObject<HostInstance | null>;
  children: ReactNode;
}

/**
 * A bottom sheet (docs/design/app-fan-b1.md §5.7) on RN's Modal, as the door's UndoSheet builds it: it slides up as
 * its scrim fades in (sheet-motion.ts, the owner's 11 B), and a scrim that closes it, a panel anchored to the bottom that scrolls inside at 90% of the screen, modal to screen readers,
 * with focus moved to its title on open and back to the opener on close. Its look is the one in scope
 * (`useFanLook()`, which reaches inside the Modal): App v8's raised dark sheet (FanLook.sheet), or the earlier light
 * one, each with the Figma's grabber (drawn only: the scrim, the close button, back and escape close it).
 */
export function Sheet({
  visible,
  title,
  subtitle,
  onClose,
  onClosed,
  action,
  primary,
  oneButton = false,
  headerClose = true,
  menu = false,
  footer,
  head,
  keyboard = false,
  onEndReached,
  returnFocusTo,
  children,
}: Props) {
  const moving = useSheetMotion(visible);
  const look = useFanLook();
  const palette = sheetPalette(look);
  const figmaFooter = look.sheetFooter === "pair";
  const pair = primary !== undefined && figmaFooter && !oneButton;
  const headerAction = pair ? undefined : action;
  const actionLook = textActionLook(look, palette, palette.card);
  const insets = useSafeAreaInsets();
  const titleRef = useRef<HostInstance | null>(null);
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
      visible={moving.mounted}
      transparent
      statusBarTranslucent
      // Our own motion (sheet-motion.ts): the system's would move or fade the scrim and the panel as one.
      animationType="none"
      onRequestClose={onClose}
      onDismiss={onClosed}
    >
      <PaletteScope key={moving.opening} palette={palette}>
        {/* Closing, it's gone already for touch and for screen readers (focus is back on the opener); only the slide is left. */}
        <KeyboardAvoidingView
          enabled={keyboard}
          behavior="padding"
          style={styles.scrim}
          pointerEvents={moving.closing ? "none" : "auto"}
          accessibilityElementsHidden={moving.closing}
          importantForAccessibility={moving.closing ? "no-hide-descendants" : "auto"}
        >
          <Animated.View testID="sheet-scrim" pointerEvents="none" style={[styles.scrimFill, moving.scrim]} />
          <Pressable style={styles.dismiss} accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} />
          <Animated.View
            testID="sheet-panel"
            accessibilityViewIsModal={!moving.closing}
            onAccessibilityEscape={onClose}
            onLayout={moving.onPanelLayout}
            style={[
              styles.panel,
              { backgroundColor: palette.card, borderColor: palette.surfaceBorder, paddingBottom: menu || head ? stripBottom(insets.bottom) : insets.bottom + space(2) },
              moving.panel,
            ]}
          >
            <View
              testID="sheet-grabber"
              ref={menu ? titleRef : undefined}
              accessible={menu}
              accessibilityRole={menu ? "header" : undefined}
              accessibilityLabel={menu ? title : undefined}
              style={[styles.grabber, { backgroundColor: look.sheet === "light" ? palette.surfaceBorder : figma.handle }, menu && styles.menuGrabber]}
            />
            {/* App v8's sheet header: the title, its line under it (mono, muted), and the close button centred beside both. */}
            {menu ? null : (
            <View style={[styles.header, head === "display" && styles.displayHead, head === "plain" && styles.plainHead]}>
              <View style={styles.title}>
                <AppText
                  ref={(node) => {
                    titleRef.current = node;
                  }}
                  variant={head === "display" ? "fTitleM" : "fH3"}
                  accessibilityRole="header"
                >
                  {title}
                </AppText>
                {subtitle ? (
                  <AppText variant="fMono" tone="muted" style={styles.subtitle}>
                    {subtitle}
                  </AppText>
                ) : null}
              </View>
              {headerAction ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={headerAction.accessibilityLabel ?? headerAction.label}
                  onPress={headerAction.onPress}
                  hitSlop={head === "display" ? { top: 12, bottom: 12, left: 12, right: 12 } : undefined}
                  style={({ pressed }) => [head === "display" ? null : styles.target, pressed && { backgroundColor: palette.hover }]}
                >
                  <AppText variant="fBodySStrong" style={[{ color: look.sheet === "light" ? actionLook.color : palette.foreground }, (actionLook.underline || look.sheet !== "light") && styles.underline]}>
                    {headerAction.label}
                  </AppText>
                </Pressable>
              ) : headerClose && head !== "plain" ? (
                <IconButton glass={32} icon="close" label="Close" onPress={onClose} />
              ) : null}
            </View>
            )}
            <ScrollView style={styles.scroll} contentContainerStyle={menu ? undefined : [styles.content, head === "display" && styles.displayContent, head === "plain" && styles.plainContent]}
              keyboardShouldPersistTaps="handled"
              onScroll={
                onEndReached
                  ? ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
                      if (contentOffset.y > 0 && contentOffset.y + layoutMeasurement.height > contentSize.height - 160) onEndReached();
                    }
                  : undefined
              }
              scrollEventThrottle={onEndReached ? 100 : undefined}
            >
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
          </Animated.View>
        </KeyboardAvoidingView>
      </PaletteScope>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end" },
  scrimFill: { ...StyleSheet.absoluteFill, backgroundColor: SCRIM },
  dismiss: { flex: 1 },
  panel: {
    maxHeight: "90%",
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    paddingTop: space(1),
    paddingHorizontal: space(2),
  },
  // App v8 (E3): the handle 8 from the top, the header 20 under it.
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: space(2) },
  // F1b: the rows start 21 from the sheet's top.
  menuGrabber: { marginBottom: space(1) },
  bottomBar: { borderTopWidth: 1, alignItems: "center", paddingTop: space(1), marginHorizontal: -space(2), marginTop: 4 },
  header: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  // D1: the title 28 from the sheet's top, 24 to the first group. E6: 37 from it, its line right under it.
  displayHead: { minHeight: 29 },
  displayContent: { paddingTop: space(3), paddingBottom: 20 },
  plainHead: { minHeight: 24, marginTop: 9 },
  plainContent: { paddingTop: 0, paddingBottom: 0, rowGap: space(2) },
  title: { flex: 1 },
  subtitle: { marginTop: space(1) },
  target: { minHeight: TARGET_MIN, minWidth: TARGET_MIN, justifyContent: "center", alignItems: "center", borderRadius: radius.control, paddingHorizontal: space(1) },
  underline: { textDecorationLine: "underline" },
  scroll: { flexGrow: 0 },
  content: { paddingTop: space(1), paddingBottom: space(3), rowGap: space(3) },
  footer: { alignItems: "center", paddingTop: space(3) },
  wide: { alignItems: "stretch" },
  // Half each, side by side (a 320pt phone's column fits two 136s); stacked only on a narrower column. Labels wrap.
  pair: { flexDirection: "row", flexWrap: "wrap", gap: space(1), paddingTop: space(3) },
  half: { flexGrow: 1, flexBasis: 136 },
});

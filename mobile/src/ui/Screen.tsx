import type { ReactElement, ReactNode, Ref } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type RefreshControlProps,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";

/**
 * Where a tab screen's top bar starts (App v8: 48 at 390, under a 42 status bar): 6 under the status bar, never
 * less than 48 from the top.
 */
export function topBarTop(insetTop: number): number {
  return Math.max(insetTop + 6, 48);
}

/**
 * The room under what's held at the bottom of the screen (a button's strip, a sheet's last row): App v8 draws 32 at 390 by 844, over
 * a 34 home indicator area; more only where the phone's own bar needs more (Android's three buttons).
 */
export function stripBottom(insetBottom: number): number {
  return insetBottom > 34 ? insetBottom : space(4);
}

/** Where the column starts in the scrolling content: a child's layout `y` plus this is its scroll offset. */
export const SCREEN_CONTENT_TOP = space(3);

/**
 * How a screen keeps the focused field clear of the keyboard. iOS: the scroll view's own keyboard insets, which also
 * scroll the field's caret into view (a padding KeyboardAvoidingView only shrinks the view, and leaves a field low
 * on the screen under the keyboard). Android: the app is edge to edge (Expo always, Android 15 and later anyway),
 * so the window no longer shrinks for the keyboard: the view is padded up by the keyboard's height instead, and
 * Android's scroll view keeps the focused field in sight as it shrinks.
 */
export const keyboardBehaviorFor = (os: string) => (os === "android" ? "padding" : undefined);

/** A drag puts the keyboard away: on iOS it follows the finger down, on Android it closes as the drag starts. */
export const keyboardDismissModeFor = (os: string) => (os === "ios" ? "interactive" : "on-drag");

export const KEYBOARD_BEHAVIOR = keyboardBehaviorFor(Platform.OS);
export const KEYBOARD_DISMISS_MODE = keyboardDismissModeFor(Platform.OS);

interface Props {
  children: ReactNode;
  refreshControl?: ReactElement<RefreshControlProps>;
  /** The scroll view's, for a test. */
  testID?: string;
  /** The scroll view, for a screen that scrolls something back into view (the door, after a typed code). */
  scrollRef?: Ref<ScrollViewInstance>;
  /** The scroll position as it changes (every 50ms at most). */
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** The column fills the screen's height (at least), so a foot line can sit at the bottom (App v8 A2, A3). */
  grow?: boolean;
  /** The space over the content, when a frame draws less than 24 (App v8's settings pages: 8). */
  top?: number;
  /** Edge to edge over the column, scrolling with it (Edit profile's banner). */
  cover?: ReactNode;
}

/**
 * A screen's scrolling content under its header, 16pt margins, clear of the home indicator and the keyboard. A tap
 * outside a field (not on a button) or a drag puts the keyboard away; a button works on the first tap.
 */
export function Screen({ children, refreshControl, testID, scrollRef, onScroll, grow = false, top, cover }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={[styles.fill, { backgroundColor: palette.background }]} behavior={KEYBOARD_BEHAVIOR}>
      <ScrollView
        ref={scrollRef}
        style={styles.fill}
        contentContainerStyle={[
          styles.content,
          grow ? styles.grow : null,
          top === undefined ? null : { paddingTop: top },
          // A foot line sits 48 from the bottom edge at 390 (App v8 A2: the home indicator's 34 and 14).
          { paddingBottom: grow ? Math.max(insets.bottom, space(2)) + space(2) : insets.bottom + space(6) },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={KEYBOARD_DISMISS_MODE}
        automaticallyAdjustKeyboardInsets
        testID={testID}
        refreshControl={refreshControl}
        onScroll={onScroll}
        scrollEventThrottle={onScroll ? 50 : undefined}
      >
        {cover ? <View style={styles.cover}>{cover}</View> : null}
        <View style={[styles.column, grow ? styles.grow : null]}>{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: space(2), paddingTop: SCREEN_CONTENT_TOP },
  cover: { marginHorizontal: -space(2), marginBottom: space(2) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center", rowGap: space(2) },
  grow: { flexGrow: 1 },
});

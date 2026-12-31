import { AccessibilityInfo, type HostInstance } from "react-native";

/** A sheet's or dialog's fade out (DialogSheet, Sheet): until it's over, VoiceOver is still on the closing sheet. */
export const AFTER_SHEET_MS = 350;

/**
 * Moves VoiceOver's (or TalkBack's) focus to an element once a closing sheet has gone (A3: the next message after a
 * delete, the row a time-out came from). `target` is read then, so it's the element as drawn after the change. Returns
 * a cancel.
 */
export function focusSoon(target: () => HostInstance | null, ms: number = AFTER_SHEET_MS): () => void {
  const timer = setTimeout(() => {
    const node = target();
    if (node) AccessibilityInfo.sendAccessibilityEvent(node, "focus");
  }, ms);
  return () => clearTimeout(timer);
}

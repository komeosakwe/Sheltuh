import { useEffect } from "react";
import { AccessibilityInfo, findNodeHandle, type HostInstance } from "react-native";

/**
 * Says `message` with VoiceOver (or TalkBack) whenever it changes to a new non-empty value: field errors after
 * a submit, and states that replace a list. iOS has no live regions, so announcing is how it hears them.
 */
export function useAnnouncement(message: string | null | undefined): void {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
}

/**
 * Says `message` after whatever VoiceOver is saying (counts, back online, an undo, the sync), so it never cuts off
 * a result's announcement. TalkBack has no queue option, so there it's said as usual.
 */
export function announceQueued(message: string): void {
  AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
}

/** Moves VoiceOver's (or TalkBack's) focus to `ref`'s element, when it's on screen. */
export function focusOn(ref: { current: HostInstance | null }): void {
  const tag = ref.current ? findNodeHandle(ref.current) : null;
  if (typeof tag === "number") AccessibilityInfo.setAccessibilityFocus(tag);
}

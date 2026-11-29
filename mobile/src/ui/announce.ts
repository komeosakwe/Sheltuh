import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";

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

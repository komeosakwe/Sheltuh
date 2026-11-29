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

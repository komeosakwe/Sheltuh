import { useEffect } from "react";
import { AccessibilityInfo, type HostInstance } from "react-native";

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

/**
 * useAnnouncement's queued kind (announceQueued): for a line that can land as a system sheet closes (Apple's or
 * Google's sign-in), when VoiceOver is busy saying where its focus went back to and would cut a plain announcement
 * off.
 */
export function useQueuedAnnouncement(message: string | null | undefined): void {
  useEffect(() => {
    if (message) announceQueued(message);
  }, [message]);
}

/**
 * Moves VoiceOver's (or TalkBack's) focus to `ref`'s element a frame from now, so a view that has only just mounted
 * is there to take it, then runs `after` (an announcement, said once focus has moved, so neither cuts the other
 * off). Returns a cancel, for an effect's cleanup.
 */
export function focusOn(ref: { current: HostInstance | null }, after?: () => void): () => void {
  const frame = requestAnimationFrame(() => {
    if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, "focus");
    after?.();
  });
  return () => cancelAnimationFrame(frame);
}

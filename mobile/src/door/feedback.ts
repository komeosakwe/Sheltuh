import { notificationAsync, NotificationFeedbackType } from "expo-haptics";
import type { DoorTone } from "~/shared";

const HAPTIC: Record<DoorTone, NotificationFeedbackType> = {
  admit: NotificationFeedbackType.Success,
  refuse: NotificationFeedbackType.Error,
  hold: NotificationFeedbackType.Warning,
};

/**
 * A result you can feel (docs/design/check-in.md §5.A4, the web's vibration): Let in a single tap, Don't let in a
 * double buzz, Not verified the warning pattern. Best effort: a phone with haptics off, or without a Taptic Engine,
 * simply doesn't buzz, and that must never stop the result showing, so a failure is dropped here on purpose.
 */
export function buzzFor(tone: DoorTone): void {
  notificationAsync(HAPTIC[tone]).catch(() => undefined);
}

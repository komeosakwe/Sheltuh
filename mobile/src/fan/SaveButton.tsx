import { useEffect, useRef } from "react";
import type { PressableInstance } from "react-native";
import { announceQueued } from "~/ui/announce";
import { IconButton } from "~/ui/IconButton";
import { useMember } from "./member/MemberProvider";

/**
 * Save (docs/design/app-fan-b1.md §5.12): a 48pt bookmark, outline or filled (never orange), with a fixed name
 * "Save {title}" and its state said as selected. Signed out, a tap opens the sign-in prompt (focus comes back here
 * when it closes). Signed in, it flips at once (MemberProvider: optimistic, one request at a time, undone and said
 * if it fails) and says "Saved" or "Removed from Saved" once the server agrees.
 */
export function SaveButton({ eventId, title, onPress }: { eventId: string; title: string; onPress?: () => void }) {
  const member = useMember();
  const self = useRef<PressableInstance>(null);
  const saved = member.isSaved(eventId);
  const pending = member.isPending("save", eventId);
  useSettledAnnouncement(pending, saved, saved ? "Saved" : "Removed from Saved");
  return (
    <IconButton
      ref={self}
      icon={saved ? "savedFilled" : "saved"}
      label={`Save ${title}`}
      selected={saved}
      busy={pending || member.status === "loading" || (member.signedIn && !member.loaded)}
      onPress={() => {
        onPress?.();
        member.toggleSave(eventId, self);
      }}
    />
  );
}

/**
 * Says `message` when a toggle's request comes back with the state it asked for (`pending` true → false, `on`
 * unchanged by the answer). A failure is undone (MemberProvider says that), so nothing's said here then.
 */
export function useSettledAnnouncement(pending: boolean, on: boolean, message: string): void {
  const asked = useRef<boolean | null>(null);
  useEffect(() => {
    if (pending) {
      if (asked.current === null) asked.current = on;
      return;
    }
    if (asked.current !== null && asked.current === on) announceQueued(message);
    asked.current = null;
  }, [pending, on, message]);
}

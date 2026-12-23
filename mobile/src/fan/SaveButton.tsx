import { useRef } from "react";
import type { PressableInstance } from "react-native";
import { figma } from "~/theme/tokens";
import { IconButton } from "~/ui/IconButton";
import { useMember, type MemberContextValue } from "./member/MemberProvider";

/**
 * Save (docs/design/app-fan-b1.md §5.12): a 48pt bookmark, outline or filled (never orange), with a fixed name
 * "Save {title}" and its state said as selected. Signed out, a tap opens the sign-in prompt (focus comes back here
 * when it closes). Signed in, it flips at once (MemberProvider: optimistic, one request at a time, undone and said
 * if it fails); MemberProvider says "Saved" or "Removed from Saved" once the server agrees, once however many
 * Saves for the event are on screen. Busy until the saved ids are read, unless that read failed.
 */
export function SaveButton({ eventId, title, onPress, compact = false, glass }: { eventId: string; title: string; onPress?: () => void; compact?: boolean | 16; glass?: 32 | 40 }) {
  const member = useMember();
  const self = useRef<PressableInstance>(null);
  const saved = member.isSaved(eventId);
  const pending = member.isPending("save", eventId);
  return (
    <IconButton
      ref={self}
      // On a tile (S1, U1) it's grey.
      icon={saved ? "savedFilled" : "saved"}
      color={compact === 16 && !saved ? figma.heart : undefined}
      label={`Save ${title}`}
      selected={saved}
      compact={compact}
      glass={glass}
      busy={pending || waitingOnIds(member)}
      onPress={() => {
        onPress?.();
        member.toggleSave(eventId, self);
      }}
    />
  );
}

/** Save and Follow wait on the account (still loading) or its ids (being read; not once a read has failed). */
export function waitingOnIds(member: Pick<MemberContextValue, "status" | "signedIn" | "loaded" | "readFailed">): boolean {
  return member.status === "loading" || (member.signedIn && !member.loaded && !member.readFailed);
}

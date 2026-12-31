import { useLayoutEffect, useRef, useState } from "react";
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
export function SaveButton({ eventId, title, onPress, compact = false, glass, listed = false }: { eventId: string; title: string; onPress?: () => void; compact?: boolean | 16; glass?: 32 | 40; /** On Saved, where everything is saved: the heart is S1's grey outline (still said as selected). */ listed?: boolean }) {
  const member = useMember();
  const self = useRef<PressableInstance>(null);
  const saved = member.isSaved(eventId);
  const pending = member.isPending("save", eventId);
  const filled = saved && !listed;
  // The fill settles in (02 B) only after a tap here that saved: never as saved state loads, so a feed of saved
  // events doesn't all move at once. Unsaving is instant.
  const tapped = useRef(false);
  const wasFilled = useRef(filled);
  const [settleKey, setSettleKey] = useState(0);
  useLayoutEffect(() => {
    if (filled && !wasFilled.current && tapped.current) setSettleKey((key) => key + 1);
    if (filled !== wasFilled.current) tapped.current = false;
    wasFilled.current = filled;
  }, [filled]);
  return (
    <IconButton
      ref={self}
      // On a tile (S1, U1) it's grey.
      icon={filled ? "savedFilled" : "saved"}
      color={compact === 16 && (listed || !saved) ? figma.heart : undefined}
      label={`Save ${title}`}
      selected={saved}
      compact={compact}
      glass={glass}
      busy={pending || waitingOnIds(member)}
      settle={{ key: settleKey, outline: "saved" }}
      onPress={() => {
        tapped.current = true;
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

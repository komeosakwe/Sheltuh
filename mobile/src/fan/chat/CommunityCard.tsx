import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ApiClient } from "~/api/client";
import { useAuth } from "~/auth/AuthProvider";
import { eventChatEnabled } from "~/config/env";
import type { EventChatState } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { chatVisible, ENTRY_TITLE, entryLabel, entryLine } from "./chat-words";
import { useChatState } from "./useChatState";

/**
 * The event's chat for this account, when it has a way in (chat-words.ts chatVisible): read for a signed-in account with
 * a confirmed email (the API's rule) on an event Sheltüh tickets, in a build with event chat on (EXPO_PUBLIC_EVENT_CHAT:
 * without it nothing is asked), and again each time `again` changes to something
 * truthy (the screen back in front: its focus, or a count of its visits), for the unread count. Null otherwise, and for
 * anything the API refuses: the way in is hidden, never dead.
 */
export function useChatEntry(api: ApiClient | null, event: { id: string; ticketingMode?: string } | null, again: boolean | number): EventChatState | null {
  const { state: auth } = useAuth();
  const eligible = eventChatEnabled() && api !== null && event !== null && event.ticketingMode !== "external" && auth.status === "signed-in" && auth.emailConfirmed;
  const { state, refresh } = useChatState(api, eligible ? event.id : null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (again) refresh();
  }, [again, refresh]);
  return eligible && state.status === "ready" && chatVisible(state.chat) ? state.chat : null;
}

/**
 * The event's community rows (docs/design/event-chat.md §5.1): one bordered group, in slice 1 the chat's row only (the
 * photos row comes with the album). A row is a link: the chat icon, "Event chat" over what it holds for this account
 * ("Join to talk with people going", "128 members · 3 new", "Read-only · deleted 14 Feb"), and a chevron.
 */
export function CommunityCard({ chat, zone, onOpenChat }: { chat: EventChatState; zone: string; onOpenChat: () => void }) {
  const palette = usePalette();
  const { line, unread } = entryLine(chat, zone);
  return (
    <View testID="community-card" style={[styles.box, { borderColor: palette.foreground }]}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={entryLabel(chat, zone)}
        accessibilityHint="Opens the chat"
        onPress={onOpenChat}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.hover }]}
      >
        <Icon name="chat" size={24} color={palette.foreground} />
        <View style={styles.words}>
          <AppText variant="itemTitle">{ENTRY_TITLE}</AppText>
          <AppText variant="metaM" tone="muted">
            {line}
            {unread ? <AppText variant="metaM">{` · ${unread}`}</AppText> : null}
          </AppText>
        </View>
        <Icon name="chevronRight" size={24} color={palette.muted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // 1.5 foreground stroke, radius 16, no fill; the pressed fill clipped to it.
  box: { borderWidth: strokeControl, borderRadius: radius.card, overflow: "hidden" },
  row: { minHeight: 72, padding: space(2), flexDirection: "row", alignItems: "center", columnGap: space(2) },
  words: { flex: 1, rowGap: 2 },
});

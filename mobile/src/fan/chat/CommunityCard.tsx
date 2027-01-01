import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ApiClient } from "~/api/client";
import { useAuth } from "~/auth/AuthProvider";
import { eventChatEnabled } from "~/config/env";
import type { EventChatState } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon, type IconName } from "~/ui/Icon";
import { albumVisible, entryPhotosLabel, entryPhotosLine, PHOTOS } from "~/fan/album/album-words";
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
 * The event's community rows (docs/design/event-chat.md §5.1): one bordered group of the chat's row and, when this
 * account can see the event's album (album-words.ts albumVisible), its Photos row, a line between them. A row is a link:
 * its icon, its name over what it holds for this account ("Join to talk with people going", "128 members · 3 new",
 * "Read-only · deleted 14 Feb"; "48 photos", "Add the first photos"), and a chevron. `onOpenPhotos` absent: no Photos row.
 */
export function CommunityCard({ chat, zone, onOpenChat, onOpenPhotos }: { chat: EventChatState; zone: string; onOpenChat: () => void; onOpenPhotos?: () => void }) {
  const palette = usePalette();
  const { line, unread } = entryLine(chat, zone);
  const photos = onOpenPhotos && albumVisible(chat);
  return (
    <View testID="community-card" style={[styles.box, { borderColor: palette.foreground }]}>
      <EntryRow icon="chat" title={ENTRY_TITLE} label={entryLabel(chat, zone)} hint="Opens the chat" onPress={onOpenChat}>
        {line}
        {unread ? <AppText variant="metaM">{` · ${unread}`}</AppText> : null}
      </EntryRow>
      {photos ? (
        <>
          <View style={[styles.line, { backgroundColor: palette.surfaceBorder }]} />
          <EntryRow icon="photos" title={PHOTOS} label={entryPhotosLabel(chat, zone)} hint="Opens the photos" onPress={onOpenPhotos}>
            {entryPhotosLine(chat, zone)}
          </EntryRow>
        </>
      ) : null}
    </View>
  );
}

function EntryRow({ icon, title, label, hint, onPress, children }: { icon: IconName; title: string; label: string; hint: string; onPress: () => void; children: ReactNode }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} size={24} color={palette.foreground} />
      <View style={styles.words}>
        <AppText variant="itemTitle">{title}</AppText>
        <AppText variant="metaM" tone="muted">
          {children}
        </AppText>
      </View>
      <Icon name="chevronRight" size={24} color={palette.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // 1.5 foreground stroke, radius 16, no fill; the pressed fill clipped to it.
  box: { borderWidth: strokeControl, borderRadius: radius.card, overflow: "hidden" },
  row: { minHeight: 72, padding: space(2), flexDirection: "row", alignItems: "center", columnGap: space(2) },
  words: { flex: 1, rowGap: 2 },
  line: { height: 1 },
});

import { useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { setEventAlbumSettings } from "~/api/event-album";
import type { EventChatState } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { ToggleRow } from "~/ui/Toggle";
import { existingAlbum } from "./album-feed";
import { ACTION_FAILED, PHOTOS_ON } from "./album-words";

/**
 * The host's "Photos on" (docs/design/event-chat.md §5.3, §5.9), in Chat settings and Album settings: applied at once,
 * with its own busy line and a role-alert error. Switched, the album on screen follows, and `onChanged` reads the chat's
 * state again. Only for a chat whose state carries the album; can't be switched on (only off) while Sheltüh has locked the chat.
 */
export function PhotosSwitch({ api, chat, onChanged }: { api: ApiClient; chat: EventChatState; onChanged: () => void }) {
  const album = chat.album;
  const [enabled, setEnabled] = useState(album?.enabled ?? false);
  const [shown, setShown] = useState(album?.enabled ?? false);
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // The server's answer since it was drawn (a refresh): what the switch starts from.
  if (album && shown !== album.enabled) {
    setShown(album.enabled);
    setEnabled(album.enabled);
  }
  if (!album) return null;

  const toggle = (next: boolean) => {
    if (switching) return;
    setSwitching(true);
    setFailed(null);
    setEnabled(next);
    setEventAlbumSettings(api, chat.eventId, next).then(
      (settings) => {
        setSwitching(false);
        setEnabled(settings.enabled);
        existingAlbum(chat.eventId)?.feed.setSummary({ enabled: settings.enabled, locked: settings.locked });
        onChanged();
      },
      (error: unknown) => {
        setSwitching(false);
        setEnabled(!next);
        const text = error instanceof ApiError && (error.status === 409 || error.status === 403 || error.status === 429) && error.message ? error.message : ACTION_FAILED;
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };

  return (
    <View style={styles.switch}>
      <ToggleRow title={PHOTOS_ON} value={enabled} onChange={toggle} disabled={(chat.locked || album.locked) && !enabled} />
      {switching ? (
        <AppText variant="metaS" tone="muted">
          Saving…
        </AppText>
      ) : null}
      {failed ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {failed}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  switch: { rowGap: space(1) },
});

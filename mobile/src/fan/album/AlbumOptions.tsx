import { useState, type RefObject } from "react";
import { Pressable, StyleSheet, View, type HostInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { RulesList } from "~/fan/chat/JoinSheet";
import { JOIN_RULES } from "~/fan/chat/chat-words";
import type { EventChatState } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { Sheet } from "~/ui/Sheet";
import { TextLink } from "~/ui/TextLink";
import { ALBUM_OPTIONS, ALBUM_SETTINGS } from "./album-words";
import { PhotosSwitch } from "./PhotosSwitch";

/**
 * Album options (docs/design/event-chat.md §5.9), from the album's ⋯: for the host, Album settings' "Photos on"; for
 * everyone, the community rules (read-only).
 */
export function AlbumOptions({
  visible,
  api,
  chat,
  onClose,
  onChanged,
  returnFocusTo,
}: {
  visible: boolean;
  api: ApiClient;
  chat: EventChatState;
  onClose: () => void;
  onChanged: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const palette = usePalette();
  const [step, setStep] = useState<"menu" | "rules">("menu");
  const close = () => {
    setStep("menu");
    onClose();
  };
  return (
    <>
      <Sheet menu visible={visible && step === "menu"} title={ALBUM_OPTIONS} onClose={close} returnFocusTo={returnFocusTo}>
        {chat.me.isHost && chat.album ? (
          <View style={styles.settings}>
            <AppText variant="label" tone="muted" accessibilityRole="header">
              {ALBUM_SETTINGS}
            </AppText>
            <PhotosSwitch api={api} chat={chat} onChanged={onChanged} />
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={JOIN_RULES}
          onPress={() => setStep("rules")}
          style={({ pressed }) => [styles.row, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
        >
          <Icon name="help" size={24} color={palette.foreground} />
          <AppText>{JOIN_RULES}</AppText>
        </Pressable>
      </Sheet>
      <Sheet visible={visible && step === "rules"} title={JOIN_RULES} onClose={close} returnFocusTo={returnFocusTo}>
        <RulesList />
        <TextLink label="Privacy Policy" hint="Opens our privacy policy" onPress={() => openSitePage(privacyUrl())} />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  settings: { rowGap: space(1), paddingBottom: space(1) },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1, marginHorizontal: -space(1), paddingHorizontal: space(1) },
});

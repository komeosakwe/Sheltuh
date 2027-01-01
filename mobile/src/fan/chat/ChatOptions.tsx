import { useState, type RefObject } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View, type HostInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { eventAlbumEnabled } from "~/config/env";
import { leaveEventChat, setEventChatSettings } from "~/api/event-chat";
import type { EventChatState } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { DialogSheet } from "~/ui/DialogSheet";
import { Icon, type IconName } from "~/ui/Icon";
import { openSitePage, privacyUrl } from "~/ui/legal";
import { Sheet } from "~/ui/Sheet";
import { TextLink } from "~/ui/TextLink";
import { ToggleRow } from "~/ui/Toggle";
import { PhotosSwitch } from "~/fan/album/PhotosSwitch";
import { ACTION_FAILED, CHAT_ON, CHAT_OPTIONS, CHAT_SETTINGS, JOIN_RULES, LEAVE, LEAVE_BODY, LEAVE_CHAT, LEAVE_QUESTION, LEAVING } from "./chat-words";
import { RulesList } from "./JoinSheet";

/**
 * Chat options (docs/design/event-chat.md §5.3), from the header's ⋯: for the host, Chat settings' "Chat on" switch
 * (applied at once, with its own busy state and error) and, with the album (EXPO_PUBLIC_EVENT_ALBUM, a server that has it),
 * "Photos on"; for everyone, the community rules, and Leave chat, which asks first. Notifications come with push (slice 3).
 */
export function ChatOptions({
  visible,
  api,
  chat,
  onClose,
  onChanged,
  onLeft,
  returnFocusTo,
}: {
  visible: boolean;
  api: ApiClient;
  chat: EventChatState;
  onClose: () => void;
  /** The switch changed: the chat's state, read again. */
  onChanged: () => void;
  onLeft: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const [step, setStep] = useState<"menu" | "rules" | "leave">("menu");
  const [switching, setSwitching] = useState(false);
  const [enabled, setEnabled] = useState(chat.enabled);
  const [switchFailed, setSwitchFailed] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [leaveFailed, setLeaveFailed] = useState<string | null>(null);
  const [shown, setShown] = useState(chat.enabled);
  // The server's answer since it was opened (a refresh): what the switch starts from.
  if (shown !== chat.enabled) {
    setShown(chat.enabled);
    setEnabled(chat.enabled);
  }

  const close = () => {
    if (leaving) return;
    setStep("menu");
    setSwitchFailed(null);
    setLeaveFailed(null);
    onClose();
  };
  const toggle = (next: boolean) => {
    if (switching) return;
    setSwitching(true);
    setSwitchFailed(null);
    setEnabled(next);
    setEventChatSettings(api, chat.eventId, next).then(
      (settings) => {
        setSwitching(false);
        setEnabled(settings.enabled);
        onChanged();
      },
      (error: unknown) => {
        setSwitching(false);
        setEnabled(!next);
        const text = error instanceof ApiError && error.status === 409 && error.message ? error.message : ACTION_FAILED;
        setSwitchFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };
  const leave = () => {
    setLeaving(true);
    setLeaveFailed(null);
    leaveEventChat(api, chat.eventId).then(
      () => {
        setLeaving(false);
        setStep("menu");
        onLeft();
      },
      (error: unknown) => {
        setLeaving(false);
        const text = error instanceof ApiError && error.status < 500 && error.message ? error.message : ACTION_FAILED;
        setLeaveFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };

  return (
    <>
      <Sheet menu visible={visible && step === "menu"} title={CHAT_OPTIONS} onClose={close} returnFocusTo={returnFocusTo}>
        {chat.me.isHost ? (
          <View style={styles.settings}>
            <AppText variant="label" tone="muted" accessibilityRole="header">
              {CHAT_SETTINGS}
            </AppText>
            <ToggleRow title={CHAT_ON} value={enabled} onChange={toggle} disabled={chat.locked} />
            {switching ? <AppText variant="metaS" tone="muted">Saving…</AppText> : null}
            {switchFailed ? (
              <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
                {switchFailed}
              </AppText>
            ) : null}
            {chat.album && eventAlbumEnabled() ? <PhotosSwitch api={api} chat={chat} onChanged={onChanged} /> : null}
          </View>
        ) : null}
        <OptionRow icon="help" label={JOIN_RULES} role="link" onPress={() => setStep("rules")} />
        {chat.me.member ? <OptionRow icon="logOut" label={LEAVE_CHAT} danger onPress={() => setStep("leave")} /> : null}
      </Sheet>
      <Sheet visible={visible && step === "rules"} title={JOIN_RULES} onClose={close}>
        <RulesList />
        <TextLink label="Privacy Policy" hint="Opens our privacy policy" onPress={() => openSitePage(privacyUrl())} />
      </Sheet>
      <DialogSheet
        visible={visible && step === "leave"}
        title={LEAVE_QUESTION}
        body={LEAVE_BODY}
        secondary={{ label: "Cancel", onPress: close }}
        primary={{ label: LEAVE, variant: "danger", onPress: leave }}
        dismissLabel="Cancel"
        busyLabel={leaving ? LEAVING : undefined}
        onDismiss={close}
      >
        {leaveFailed ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.failed}>
            {leaveFailed}
          </AppText>
        ) : null}
      </DialogSheet>
    </>
  );
}

function OptionRow({ icon, label, onPress, danger = false, role = "button" }: { icon: IconName; label: string; onPress: () => void; danger?: boolean; role?: "button" | "link" }) {
  const palette = usePalette();
  const colour = danger ? palette.danger : palette.foreground;
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} size={24} color={colour} />
      <AppText style={{ color: colour }}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  settings: { rowGap: space(1), paddingBottom: space(1) },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1, marginHorizontal: -space(1), paddingHorizontal: space(1) },
  failed: { marginTop: space(1) },
});

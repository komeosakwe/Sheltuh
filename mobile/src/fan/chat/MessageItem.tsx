import { selectionAsync } from "expo-haptics";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Pressable, StyleSheet, Text, View, type AccessibilityActionEvent, type HostInstance } from "react-native";
import { formatEventTime, hiddenNote, initialsFor, messageSegments, type EventChatMessage, type PendingMessage, type PendingStatus } from "~/shared";
import { usePalette } from "~/theme/palette";
import { light, radius, space, TARGET_MIN, type } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Dots } from "~/ui/Dots";
import { Icon } from "~/ui/Icon";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { DELETE, EDIT, messageLabel, NOT_SENT, openLinkLabel, SENDING, TRY_AGAIN, UNHIDE, WAITING_CONNECTION, WAITING_TO_SEND } from "./chat-words";
import type { MessageAction, MessageActionId } from "./message-actions";

/** A long press opens the menu after this (§5.8). */
export const LONG_PRESS_MS = 400;
/** Incoming messages fade in over this, at the end of the list only (§8). */
const FADE_MS = 150;
/** The avatar column, and the gap to the bubble. */
const AVATAR = 32;

interface Common {
  first: boolean;
  last: boolean;
  /** The widest a bubble may be (column less the avatar's room, §2.3). */
  maxWidth: number;
  actions: MessageAction[];
  /** A menu row chosen from the screen reader's actions, on this row (`from`: where focus goes back to). */
  onAction: (id: MessageActionId, from: HostInstance | null) => void;
  /** Long press: the menu, opened from this row (focus comes back to it). */
  onMenu: (from: HostInstance | null) => void;
  /** The row's element, for focus to move to it (after a delete, the New messages button). */
  rowRef?: (node: HostInstance | null) => void;
}

/** A link's screen-reader action: its name, and where it goes. */
interface LinkAction {
  name: string;
  label: string;
  href: string;
}

/**
 * The row's whole: one element to a screen reader, its menu's rows as its actions (and an Open link action for each
 * of a host's links, which inside one element can't be reached alone), a long press for the menu. Focusable, so a
 * keyboard reaches it (iOS Full Keyboard Access runs its actions; React Native has no key events on a row to open the
 * menu with).
 */
function MessageRow({
  label,
  actions,
  links = [],
  onAction,
  onMenu,
  onLink,
  rowRef,
  children,
  testID,
}: { label: string; testID?: string; children: ReactNode; links?: LinkAction[]; onLink?: (url: string) => void } & Pick<Common, "actions" | "onAction" | "onMenu" | "rowRef">) {
  const self = useRef<HostInstance | null>(null);
  return (
    <Pressable
      ref={(node) => {
        self.current = node;
        rowRef?.(node);
      }}
      testID={testID}
      accessible
      focusable
      accessibilityLabel={label}
      accessibilityActions={[...actions.map((action) => ({ name: action.id, label: action.label })), ...links.map(({ name, label: linkLabel }) => ({ name, label: linkLabel }))]}
      onAccessibilityAction={(event: AccessibilityActionEvent) => {
        const name = event.nativeEvent.actionName;
        const link = links.find((one) => one.name === name);
        if (link) onLink?.(link.href);
        else if (actions.some((action) => action.id === name)) onAction(name as MessageActionId, self.current);
      }}
      delayLongPress={LONG_PRESS_MS}
      onLongPress={() => {
        selectionAsync().catch(() => undefined);
        onMenu(self.current);
      }}
    >
      {children}
    </Pressable>
  );
}

/** Fades a message in when it arrives at the end of the list (§8); appears at once under Reduce Motion. */
export function FadeIn({ on, children }: { on: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(on ? 0 : 1));
  useEffect(() => {
    if (!on) return;
    if (reduced) {
      opacity.setValue(1);
      return;
    }
    const animation = Animated.timing(opacity, { toValue: 1, duration: FADE_MS, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [on, reduced, opacity]);
  return <Animated.View style={{ opacity }}>{children}</Animated.View>;
}

/** A sender's square: their initials on `surface` (§5.4). Decorative: the row says who. */
function Avatar({ name }: { name: string }) {
  const palette = usePalette();
  return (
    <View style={[styles.avatar, { backgroundColor: palette.surface }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <AppText variant="tag">{initialsFor(name)}</AppText>
    </View>
  );
}

/**
 * A message's text: a host's https links (the web's messageSegments: https only, a plain host, no direction tricks)
 * underlined and opened in the in-app browser (plan D4); everyone else's, and a hidden one's, plain.
 */
function Body({ segments, color, onLink }: { segments: { text: string; href?: string }[]; color: string; onLink: (url: string) => void }) {
  return (
    <Text style={[type.body, { color }]} selectable>
      {segments.map((segment, at) => {
        const { href } = segment;
        return href ? (
          <Text key={at} accessibilityRole="link" style={styles.link} onPress={() => onLink(href)}>
            {segment.text}
          </Text>
        ) : (
          segment.text
        );
      })}
    </Text>
  );
}

/** A host's links as the row's Open link actions (A1). */
function linkActions(segments: { text: string; href?: string }[], hostName: string): LinkAction[] {
  return segments.flatMap((segment, at) => (segment.href ? [{ name: `openLink${at}`, label: openLinkLabel(hostName, segment.href), href: segment.href }] : []));
}

/**
 * A message from the server (docs/design/event-chat.md §5.4). Others': the avatar beside the run's last bubble, the name
 * line on its first (a host's with the two dots and "Host"), a `surface` bubble with the time in it on the last. Yours:
 * right-aligned, white, no name. A message the host hid shows them its words with no fill, "Hidden from members." and
 * Unhide.
 */
export function MessageItem({
  message,
  zone,
  viewerIsHost,
  fadeIn = false,
  onUnhide,
  hiddenBy = null,
  onLink,
  ...common
}: Common & {
  message: EventChatMessage;
  zone: string;
  viewerIsHost: boolean;
  fadeIn?: boolean;
  onUnhide?: () => void;
  /** Who hid it, where that's known (the web's hiddenNote): this host here, or Sheltüh (unhiding it said so). */
  hiddenBy?: "you" | "sheltuh" | null;
  onLink: (url: string) => void;
}) {
  const palette = usePalette();
  const { first, last, maxWidth } = common;
  const time = formatEventTime(message.sentAt, zone);
  const hidden = viewerIsHost && message.hidden === true;
  const segments = messageSegments(message);
  const links = linkActions(segments, message.sender.displayName);
  if (message.fromYou) {
    return (
      <View style={[styles.mine, first ? styles.runStart : styles.inRun]}>
        <MessageRow testID="message" label={messageLabel(message, zone)} links={links} onLink={onLink} {...common}>
          <View style={[styles.bubble, { maxWidth, backgroundColor: palette.foreground }]}>
            <Body segments={segments} color={palette.background} onLink={onLink} />
            {last ? (
              <AppText variant="metaS" style={[styles.time, styles.end, { color: light.muted }]}>
                {time}
              </AppText>
            ) : null}
          </View>
        </MessageRow>
      </View>
    );
  }
  return (
    <FadeIn on={fadeIn}>
      <View style={[styles.theirs, first ? styles.runStart : styles.inRun]}>
        <View style={styles.avatarColumn}>{last ? <Avatar name={message.sender.displayName} /> : null}</View>
        <View style={styles.column}>
          {first ? (
            <View style={styles.nameLine} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <AppText variant="tag" tone={message.sender.isHost ? "foreground" : "muted"}>
                {message.sender.displayName}
              </AppText>
              {message.sender.isHost ? (
                <View style={styles.hostMark}>
                  <Dots />
                  <AppText variant="tag">Host</AppText>
                </View>
              ) : null}
            </View>
          ) : null}
          <MessageRow testID="message" label={messageLabel(message, zone)} links={links} onLink={onLink} {...common}>
            <View
              style={[
                styles.bubble,
                { maxWidth },
                hidden ? [styles.hidden, { borderColor: palette.surfaceBorder }] : { backgroundColor: palette.surface },
              ]}
            >
              <Body segments={segments} color={hidden ? palette.muted : palette.foreground} onLink={onLink} />
              {last ? (
                <AppText variant="metaS" tone="muted" style={styles.time}>
                  {time}
                </AppText>
              ) : null}
            </View>
          </MessageRow>
        </View>
      </View>
      {/* Under the bubble, past the initials (which stay level with the bubble's foot). */}
      {hidden ? (
        <View style={[styles.under, styles.pastAvatar]}>
          <AppText variant="metaS" tone="muted">
            {hiddenNote(hiddenBy)}
          </AppText>
          {onUnhide ? <TextAction label={UNHIDE} onPress={onUnhide} /> : null}
        </View>
      ) : null}
    </FadeIn>
  );
}

/** In the time's place: sending, offline (waiting for the connection), a busy room's or a new sign-in's wait. */
const PENDING_WORDS: Record<PendingStatus, string> = {
  sending: SENDING,
  offline: WAITING_CONNECTION,
  waiting: WAITING_TO_SEND,
  session: WAITING_TO_SEND,
  failed: "",
  refused: "",
};
const PENDING_SAID: Record<PendingStatus, string> = {
  sending: "sending",
  offline: "waiting to send",
  waiting: "waiting to send",
  session: "waiting to send",
  failed: "not sent",
  refused: "not sent",
};

/** One of yours the server hasn't taken (§5.4): its state in the time slot, and under it what failed and what to do. */
export function PendingItem({ pending, onRetry, onEdit, onDiscard, ...common }: Common & { pending: PendingMessage; onRetry: () => void; onEdit: () => void; onDiscard: () => void }) {
  const palette = usePalette();
  const { first, maxWidth } = common;
  const words = PENDING_WORDS[pending.status];
  const failed = pending.status === "failed" || pending.status === "refused";
  return (
    <View style={[styles.mine, first ? styles.runStart : styles.inRun]}>
      <MessageRow testID="pending-message" label={`You: ${pending.body}, ${PENDING_SAID[pending.status]}`} {...common}>
        <View style={[styles.bubble, { maxWidth, backgroundColor: palette.foreground }]}>
          <Body segments={[{ text: pending.body }]} color={palette.background} onLink={() => undefined} />
          {words ? (
            <AppText variant="metaS" style={[styles.time, styles.end, { color: light.muted }]}>
              {words}
            </AppText>
          ) : null}
        </View>
      </MessageRow>
      {failed ? (
        <View style={[styles.under, styles.underMine]}>
          <View style={styles.failed}>
            <Icon name="alert" size={16} color={palette.danger} />
            <AppText variant="bodyS" tone="danger">
              {pending.status === "refused" && pending.error ? pending.error : NOT_SENT}
            </AppText>
          </View>
          {pending.status === "failed" ? <TextAction label={TRY_AGAIN} onPress={onRetry} /> : <TextAction label={EDIT} onPress={onEdit} />}
          <TextAction label={DELETE} onPress={onDiscard} />
        </View>
      ) : null}
    </View>
  );
}

/** A text button in a 48 target (Try again, Delete, Unhide). */
function TextAction({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <AppText variant="label">{label}</AppText>
    </Pressable>
  );
}

/** A day, or the event's start or end, between two lines (§5.5). Text, read in order, never focusable alone. */
export function DayBreak({ label }: { label: string }) {
  const palette = usePalette();
  return (
    <View style={styles.break}>
      <View style={[styles.rule, { backgroundColor: palette.surfaceBorder }]} />
      <AppText variant="metaS" tone="muted">
        {label}
      </AppText>
      <View style={[styles.rule, { backgroundColor: palette.surfaceBorder }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  runStart: { marginTop: space(2) },
  inRun: { marginTop: space(0.5) },
  theirs: { flexDirection: "row", alignItems: "flex-end", columnGap: space(1) },
  mine: { alignItems: "flex-end" },
  avatarColumn: { width: AVATAR, alignSelf: "stretch", justifyContent: "flex-end" },
  avatar: { width: AVATAR, height: AVATAR, borderRadius: radius.control, alignItems: "center", justifyContent: "center" },
  column: { flexShrink: 1, rowGap: space(0.5) },
  nameLine: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: space(1) },
  hostMark: { flexDirection: "row", alignItems: "center", columnGap: space(0.5) },
  bubble: { borderRadius: radius.card, paddingVertical: space(1.5), paddingHorizontal: space(2), alignSelf: "flex-start" },
  hidden: { borderWidth: 1, backgroundColor: "transparent" },
  time: { marginTop: space(0.5) },
  end: { textAlign: "right" },
  link: { textDecorationLine: "underline" },
  under: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: space(2) },
  pastAvatar: { marginLeft: AVATAR + space(1), marginTop: space(0.5) },
  underMine: { justifyContent: "flex-end", marginTop: space(0.5) },
  failed: { flexDirection: "row", alignItems: "center", columnGap: space(0.5) },
  action: { minHeight: TARGET_MIN, minWidth: TARGET_MIN, justifyContent: "center", alignItems: "center" },
  pressed: { opacity: 0.7 },
  break: { flexDirection: "row", alignItems: "center", columnGap: space(1.5), marginTop: space(3), marginBottom: space(1) },
  rule: { flex: 1, height: 1 },
});

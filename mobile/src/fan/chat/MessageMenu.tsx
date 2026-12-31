import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View, type HostInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { deleteEventChatMessage, hideEventChatMessage, muteEventChatMember, unhideEventChatMessage } from "~/api/event-chat";
import { NotFoundError } from "~/api/events";
import { blockMember } from "~/api/people";
import { peopleStore } from "~/fan/people/people-store";
import { EVENT_CHAT_MAX_MUTE_MINUTES, firstLine, formatEventTime, type ChatFeed, type EventChatMessage, type PendingMessage } from "~/shared";
import { usePalette } from "~/theme/palette";
import { brand, space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { DialogSheet } from "~/ui/DialogSheet";
import { Icon } from "~/ui/Icon";
import { Sheet } from "~/ui/Sheet";
import {
  ACTION_FAILED,
  BLOCK_BODY,
  BLOCK_TOO_MANY,
  COPIED,
  DELETE,
  DELETE_BODY,
  DELETE_QUESTION,
  DELETED,
  HIDDEN,
  TIME_OUT,
  TIME_OUT_BODY,
  TIMING_OUT,
  UNHIDDEN,
} from "./chat-words";
import { focusSoon } from "./focus-soon";
import { messageActions, pendingActions, type MessageAction, type MessageActionId } from "./message-actions";

/** What a menu is about: a message from the server, or one of yours it hasn't taken. */
export type MenuTarget = { kind: "message"; message: EventChatMessage } | { kind: "pending"; pending: PendingMessage };

const TIME_OUT_CHOICES = [
  { minutes: 10, label: "10 minutes" },
  { minutes: 60, label: "1 hour" },
] as const;
const UNTIL_END = "Until the event ends";

/** Minutes from `now` to the event's end, within what a timeout can be; null once it's over (or unknown). */
export function minutesToEnd(endsAt: string | null, now: number): number | null {
  if (!endsAt) return null;
  const minutes = Math.ceil((Date.parse(endsAt) - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return null;
  return Math.min(minutes, EVENT_CHAT_MAX_MUTE_MINUTES);
}

interface Options {
  api: ApiClient;
  eventId: string;
  feed: ChatFeed;
  viewerIsHost: boolean;
  /** The event's end (Time out's "Until the event ends"); null when it isn't read. */
  endsAt: string | null;
  zone: string;
  /** The time now (ms), for how long "until the event ends" is. */
  now: number;
  /** Edit: the unsent message's words back in the composer. */
  onEdit: (text: string) => void;
  /**
   * Called just before `message` goes from the screen (deleted, or blocked with everything else `gone` says): focus
   * moves to the next message that stays, else the composer, once the dialog has closed (A3).
   */
  onRemoving: (message: EventChatMessage, gone: (other: EventChatMessage) => boolean) => void;
  /** Unhiding was refused because Sheltüh hid it (409 `hidden_by_sheltuh`): the note under it says so from now on. */
  onHiddenBySheltuh: (messageId: string) => void;
}

/**
 * A message's menu and what its rows do (docs/design/event-chat.md §5.8): `open` from a long press, `run` from a
 * screen reader's action (the same rows). Copy, Hide and Unhide act at once; Delete and Block ask first; Time out asks
 * how long; Report opens the app's report page. `sheets` is what to render. Focus goes back to the row a sheet came
 * from when it closes (and after a time-out); after a delete or a block, to the next message (onRemoving).
 */
export function useMessageMenu(options: Options | null): {
  open: (target: MenuTarget, from: HostInstance | null) => void;
  run: (id: MessageActionId, target: MenuTarget, from?: HostInstance | null) => void;
  sheets: ReactNode;
} {
  const router = useRouter();
  const { api, eventId, feed, viewerIsHost = false, endsAt = null, zone = "", now = 0, onEdit, onRemoving, onHiddenBySheltuh } = options ?? {};
  const [target, setTarget] = useState<MenuTarget | null>(null);
  const [step, setStep] = useState<"menu" | "delete" | "block" | "timeOut" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<number | "end">(10);
  const opener = useRef<HostInstance | null>(null);

  const say = (text: string) => {
    setFailed(text);
    AccessibilityInfo.announceForAccessibility(text);
  };
  const close = () => {
    if (busy) return;
    // A dialog cancelled: back to the row it came from (the menu sheet and Time out do that themselves).
    if (step === "delete" || step === "block") {
      const from = opener.current;
      focusSoon(() => from);
    }
    setStep(null);
    setFailed(null);
  };
  const message = target?.kind === "message" ? target.message : null;
  const name = message?.sender.displayName ?? "";

  const run = (id: MessageActionId, chosen: MenuTarget, from?: HostInstance | null) => {
    if (!api || !eventId || !feed) return;
    // From a screen reader's action on the row: that row is where focus comes back to.
    if (from !== undefined) opener.current = from;
    setTarget(chosen);
    setFailed(null);
    if (chosen.kind === "pending") {
      setStep(null);
      if (id === "retry") feed.retry(chosen.pending.clientId);
      else if (id === "edit") {
        const text = feed.take(chosen.pending.clientId);
        if (text !== null) onEdit?.(text);
      } else if (id === "discard") feed.discard(chosen.pending.clientId);
      return;
    }
    const picked = chosen.message;
    switch (id) {
      case "copy":
        setStep(null);
        Clipboard.setStringAsync(picked.body).then(
          () => announceQueued(COPIED),
          () => announceQueued(ACTION_FAILED),
        );
        return;
      case "report":
        setStep(null);
        peopleStore.reportOn({ chatMessage: { messageId: picked.messageId, name: picked.sender.displayName } });
        router.push("/people/report");
        return;
      case "hide":
      case "unhide":
        setStep(null);
        (id === "hide" ? hideEventChatMessage(api, eventId, picked.messageId) : unhideEventChatMessage(api, eventId, picked.messageId)).then(
          (changed) => {
            if (id === "hide") feed.keepHidden(changed);
            else feed.unhidden(changed);
            announceQueued(id === "hide" ? HIDDEN : UNHIDDEN);
          },
          (error: unknown) => {
            const conflict = error instanceof ApiError && error.status === 409;
            if (conflict && error.body?.code === "hidden_by_sheltuh") onHiddenBySheltuh?.(picked.messageId);
            AccessibilityInfo.announceForAccessibility(conflict && error.message ? error.message : ACTION_FAILED);
          },
        );
        return;
      case "delete":
        setStep("delete");
        return;
      case "block":
        // Never the host's own (messageActions offers none): blocking would hide nothing from them here.
        setStep(viewerIsHost ? null : "block");
        return;
      case "timeOut":
        setMinutes(10);
        setStep("timeOut");
        return;
      default:
        setStep(null);
    }
  };

  const open = (chosen: MenuTarget, from: HostInstance | null) => {
    if (!feed) return;
    opener.current = from;
    setTarget(chosen);
    setFailed(null);
    setStep("menu");
  };

  const act = (request: () => Promise<void>) => {
    setBusy(true);
    setFailed(null);
    request().then(
      () => {
        setBusy(false);
        setStep(null);
      },
      (error: unknown) => {
        setBusy(false);
        if (error instanceof NotFoundError || (error instanceof ApiError && error.status === 404)) return setStep(null);
        say(error instanceof ApiError && error.status === 429 && step === "block" ? BLOCK_TOO_MANY : error instanceof ApiError && error.status < 500 && error.message ? error.message : ACTION_FAILED);
      },
    );
  };

  const untilEnd = minutesToEnd(endsAt, now);
  const actions: MessageAction[] = !target ? [] : target.kind === "message" ? messageActions(target.message, viewerIsHost) : pendingActions(target.pending);
  const quote = target ? (target.kind === "message" ? { who: target.message.fromYou ? "You" : name, text: target.message.body } : { who: "You", text: target.pending.body }) : null;

  const sheets = (
    <>
      <Sheet menu visible={step === "menu" && target !== null} title={quote ? `${quote.who}: ${firstLine(quote.text)}` : ""} onClose={close} returnFocusTo={opener}>
        {quote ? (
          <View style={styles.quote}>
            <AppText variant="tag">{quote.who}</AppText>
            <AppText variant="bodyS" tone="muted" numberOfLines={2}>
              {quote.text}
            </AppText>
          </View>
        ) : null}
        {target
          ? actions.map((action) => <MenuRowButton key={action.id} action={action} onPress={() => run(action.id, target)} />)
          : null}
      </Sheet>
      <DialogSheet
        visible={step === "delete" && message !== null}
        title={DELETE_QUESTION}
        body={DELETE_BODY}
        secondary={{ label: "Cancel", onPress: close }}
        primary={{
          label: DELETE,
          variant: "danger",
          onPress: () =>
            message &&
            api &&
            eventId &&
            feed &&
            act(async () => {
              await deleteEventChatMessage(api, eventId, message.messageId);
              onRemoving?.(message, (other) => other.messageId === message.messageId);
              feed.remove((other) => other.messageId === message.messageId);
              announceQueued(DELETED);
            }),
        }}
        dismissLabel="Cancel"
        busyLabel={busy ? "Deleting…" : undefined}
        onDismiss={close}
      >
        <Failure text={failed} />
      </DialogSheet>
      <DialogSheet
        visible={step === "block" && message !== null}
        title={`Block ${name}?`}
        body={BLOCK_BODY}
        secondary={{ label: "Cancel", onPress: close }}
        primary={{
          label: "Block",
          variant: "danger",
          hint: `Blocks ${name}`,
          onPress: () =>
            message &&
            api &&
            feed &&
            !viewerIsHost &&
            act(async () => {
              await blockMember(api, { chatMemberId: message.sender.chatMemberId });
              const gone = (other: EventChatMessage) => !other.fromYou && other.sender.chatMemberId === message.sender.chatMemberId;
              onRemoving?.(message, gone);
              feed.remove(gone);
              announceQueued(`${name} blocked.`);
            }),
        }}
        dismissLabel="Cancel"
        busyLabel={busy ? "Blocking…" : undefined}
        onDismiss={close}
      >
        <Failure text={failed} />
      </DialogSheet>
      <Sheet
        visible={step === "timeOut" && message !== null}
        title={`Time out ${name}?`}
        onClose={close}
        returnFocusTo={opener}
        primary={{
          label: TIME_OUT,
          busy,
          busyLabel: TIMING_OUT,
          onPress: () => {
            const chosen = minutes === "end" ? untilEnd : minutes;
            if (!message || !api || !eventId || chosen === null || busy) return;
            act(async () => {
              const result = await muteEventChatMember(api, eventId, message.sender.chatMemberId, { minutes: chosen });
              const until = result.mutedUntil ? formatEventTime(result.mutedUntil, zone) : null;
              announceQueued(until ? `${name} is timed out until ${until}.` : `${name} is timed out.`);
            });
          },
        }}
        primaryFull
      >
        <AppText variant="bodyS" tone="muted">
          {TIME_OUT_BODY}
        </AppText>
        <View accessibilityRole="radiogroup" accessibilityLabel={`How long to time out ${name}`}>
          {TIME_OUT_CHOICES.map((choice) => (
            <Radio key={choice.minutes} label={choice.label} checked={minutes === choice.minutes} onPress={() => setMinutes(choice.minutes)} />
          ))}
          {untilEnd !== null ? <Radio label={UNTIL_END} checked={minutes === "end"} onPress={() => setMinutes("end")} /> : null}
        </View>
        <Failure text={failed} />
      </Sheet>
    </>
  );

  return { open, run, sheets };
}

function Failure({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.failure}>
      {text}
    </AppText>
  );
}

/** A menu row (§5.8): 56 tall, a 24 icon, the label, a line under it; Delete's in `danger`. A button: it acts here. */
function MenuRowButton({ action, onPress }: { action: MessageAction; onPress: () => void }) {
  const palette = usePalette();
  const colour = action.danger ? palette.danger : palette.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={action.icon} size={24} color={colour} />
      <AppText style={{ color: colour }}>{action.label}</AppText>
    </Pressable>
  );
}

/** One choice of a radio group: its ring at the right, filled orange when chosen. */
function Radio({ label, checked, onPress }: { label: string; checked: boolean; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={({ pressed }) => [styles.radio, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      <AppText style={styles.radioLabel}>{label}</AppText>
      <View style={[styles.ring, { borderColor: checked ? brand.signal : palette.muted }, checked && { backgroundColor: brand.signal }]}>
        {checked ? <View style={[styles.hole, { backgroundColor: palette.card }]} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  quote: { rowGap: space(0.5), paddingBottom: space(1) },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1, marginHorizontal: -space(1), paddingHorizontal: space(1) },
  radio: { minHeight: 56, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1 },
  radioLabel: { flex: 1 },
  ring: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  hole: { width: 10, height: 10, borderRadius: 5 },
  failure: { marginTop: space(1) },
});

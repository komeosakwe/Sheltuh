import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type HostInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type PressableInstance,
  type TextInputInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type ApiClient } from "~/api/client";
import { markEventChatRead } from "~/api/event-chat";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { eventChatEnabled } from "~/config/env";
import { useScreenReader } from "~/door/useScreenReader";
import { useBackTo } from "~/fan/back-to";
import { useLargeText } from "~/fan/large-text";
import { albumVisible } from "~/fan/album/album-words";
import { useOpenLink } from "~/fan/open-link";
import { useEvent } from "~/fan/useEvent";
import {
  ArrivalAnnouncer,
  buildChatRows,
  CHAT_FEED_WORDS,
  closedReason,
  closedText,
  eventZone,
  formatEventDateShort,
  newMessagesButtonLabel,
  type ChatFeedSnapshot,
  type ChatRow,
  type ClosedReason,
  type EventChatMessage,
  type EventChatState,
  type SheltuhEvent,
} from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { announceQueued, focusOn, useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { refusedReason } from "./chat-errors";
import {
  BACK_TO_EVENT,
  BUSY_LOAD,
  BUSY_YOU,
  busyRoomLine,
  CODE_FAILED,
  counterLine,
  DELETED_BODY,
  DELETED_TITLE,
  EARLIER_FAILED,
  EMPTY_TITLE,
  emptyBody,
  headerStatus,
  JOIN_SUSPENDED,
  JOINED,
  LEFT,
  LOAD_EARLIER,
  LOAD_FAILED,
  LOADING_EARLIER,
  messageLength,
  NOT_AVAILABLE,
  NOT_AVAILABLE_BODY,
  OFF_BODY,
  OFF_TITLE,
  OFFLINE_NOTICE,
  POLL_FAILED,
  SEND_CODE,
  SENDING_CODE,
  SESSION_NOTICE,
  WRITE_FIRST,
} from "./chat-words";
import { ChatClosedBar, ChatComposer, ComposerBar, NoticeLine } from "./ChatComposer";
import { ChatHeader } from "./ChatHeader";
import { ChatOptions } from "./ChatOptions";
import { ChatSkeleton } from "./ChatSkeleton";
import { focusSoon } from "./focus-soon";
import { JoinSheet } from "./JoinSheet";
import { messageActions, pendingActions } from "./message-actions";
import { DayBreak, FadeIn, MessageItem, PendingItem } from "./MessageItem";
import { useMessageMenu, type MenuTarget } from "./MessageMenu";
import { useChatState } from "./useChatState";
import { useEventChat } from "./useEventChat";

/** The reader is "at the end" within this of it: new messages scroll in; further up, the New messages button says so. */
const NEAR_END = 200;
/** Read marks wait this long, so a burst of messages is one request. */
const MARK_READ_AFTER_MS = 1_000;
/** The chat's state (on or off, read-only, timed out, still in it) is read again this often while it's in front. */
const STATE_REFRESH_MS = 60_000;
/** The longest a timer can wait (setTimeout's limit): a moment further off is caught by the minute's re-read. */
const MAX_TIMER_MS = 2_147_483_647;
/** After the New messages button scrolls: the row is drawn there before focus moves to it. */
const AFTER_SCROLL_MS = 300;

/**
 * An event's chat (docs/design/event-chat.md §3.1, §5): the header, the messages (oldest at the top, the newest in view
 * on open) and the composer, or the line that says why there isn't one. Someone not in it yet gets the join sheet; the
 * entry points (CommunityCard) only show when there's a way in, so what a link opens otherwise is "This chat isn't
 * available", as it is in a build without event chat (EXPO_PUBLIC_EVENT_CHAT), which never asks for it. Opened with the
 * event's slug (`/chat/{eventId}?slug=`), so the event's title and times come from the event page's copy.
 */
export function ChatScreen() {
  const params = useLocalSearchParams<{ eventId: string; slug?: string }>();
  const eventId = typeof params.eventId === "string" ? params.eventId : "";
  const slug = typeof params.slug === "string" ? params.slug : "";
  const chatOn = eventChatEnabled();
  const api = useApiClient();
  const router = useRouter();
  const backTo = useBackTo();
  const { state: eventLoad } = useEvent(api, chatOn ? slug : "");
  const event = eventLoad.status === "ready" ? eventLoad.event : null;
  const { state, reload, refresh, set } = useChatState(api, chatOn && eventId ? eventId : null);
  const titleRef = useRef<HostInstance | null>(null);
  const palette = usePalette();

  const back = () => {
    if (router.canGoBack()) router.back();
    else if (slug) router.replace({ pathname: "/events/[slug]", params: { slug } });
    else router.replace("/");
  };
  const toEvent = slug
    ? () => {
        if (!backTo("events/[slug]", { slug })) router.push({ pathname: "/events/[slug]", params: { slug } });
      }
    : null;
  const title = event?.title ?? "Event chat";
  const unavailable = <StateMessage title={NOT_AVAILABLE} body={NOT_AVAILABLE_BODY} action={{ label: slug ? BACK_TO_EVENT : "Back", onPress: toEvent ?? back }} />;

  let body: ReactNode;
  if (!chatOn || !api || !eventId || state.status === "not-found" || state.status === "unavailable") body = unavailable;
  else if (state.status === "loading") body = <ChatSkeleton />;
  else if (state.status === "error") {
    body = <StateMessage alert title={state.busy ? BUSY_LOAD : LOAD_FAILED} body={state.busy ? undefined : state.message} action={{ label: "Try again", onPress: reload }} />;
  } else {
    const chat = state.chat;
    if (chat.phase === "deleted") body = <StateMessage title={DELETED_TITLE} body={DELETED_BODY} />;
    else {
      return (
        <View style={[styles.fill, { backgroundColor: palette.background }]}>
          <ChatOpen
            api={api}
            chat={chat}
            event={event}
            title={title}
            titleRef={titleRef}
            onBack={back}
            onEvent={toEvent}
            unavailable={unavailable}
            onJoined={(joined) => {
              set(joined);
              focusOn(titleRef, () => announceQueued(JOINED));
            }}
            onRefresh={refresh}
            onLeft={() => {
              announceQueued(LEFT);
              back();
            }}
          />
        </View>
      );
    }
  }
  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <ChatHeader title={title} meta={null} onBack={back} onEvent={toEvent} onOptions={null} titleRef={titleRef} />
      <View style={styles.fill}>{body}</View>
    </View>
  );
}

/** The list's rows (the web's buildChatRows), made again only when what they're made from changes. */
function useChatRows(
  messages: readonly EventChatMessage[],
  pending: ChatFeedSnapshot["pending"],
  now: Date,
  timeZone: string,
  startsAt: string | null,
  endsAt: string | null,
): ChatRow[] {
  return useMemo(
    // No end (an event without one): no "Event ended" line.
    () => buildChatRows(messages, pending, { now, timeZone, event: startsAt ? { startsAt, endsAt: endsAt ?? "" } : null }),
    [messages, pending, now, timeZone, startsAt, endsAt],
  );
}

/** Whether the reader is at the end of the list. */
function nearEnd({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>): boolean {
  return contentSize.height - (contentOffset.y + layoutMeasurement.height) < NEAR_END;
}

function ChatOpen({
  api,
  chat,
  event,
  title,
  titleRef,
  onBack,
  onEvent,
  unavailable,
  onJoined,
  onRefresh,
  onLeft,
}: {
  api: ApiClient;
  chat: EventChatState;
  event: SheltuhEvent | null;
  title: string;
  titleRef: React.RefObject<HostInstance | null>;
  onBack: () => void;
  onEvent: (() => void) | null;
  unavailable: ReactNode;
  onJoined: (chat: EventChatState) => void;
  onRefresh: () => void;
  onLeft: () => void;
}) {
  const router = useRouter();
  const palette = usePalette();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const large = useLargeText();
  const reducedMotion = useReducedMotion();
  const screenReader = useScreenReader();
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const zone = eventZone(event?.timeZone);
  const member = chat.me.member;
  const link = useOpenLink();
  const endsAt = event?.endsAt ?? null;

  // What a refused send has just said (timed out, no ticket, an email to confirm), until the state says otherwise.
  const [localClosed, setLocalClosed] = useState<ClosedReason | null>(null);

  // The chat's state changes underneath (switched off, read-only, a timeout over): read again every minute while
  // it's in front, and as posting closes.
  useEffect(() => {
    if (!focused) return;
    const timer = setInterval(onRefresh, STATE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [focused, onRefresh]);
  const closesAt = Date.parse(chat.postingClosesAt);
  useEffect(() => {
    const wait = closesAt - Date.now();
    if (!focused || !Number.isFinite(wait) || wait <= 0 || wait > MAX_TIMER_MS) return;
    const timer = setTimeout(onRefresh, wait + 1_000);
    return () => clearTimeout(timer);
  }, [closesAt, focused, onRefresh]);

  // Arrivals: faded in and said (at most every 10 s, names only) at the end; counted on the New messages button further
  // up, which goes to the first of them.
  const atEnd = useRef(true);
  const [newCount, setNewCount] = useState(0);
  const firstNewId = useRef<string | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const announcer = useRef<ArrivalAnnouncer | null>(null);
  useEffect(() => {
    const said = new ArrivalAnnouncer(announceQueued);
    announcer.current = said;
    return () => {
      said.dispose();
      announcer.current = null;
    };
  }, []);

  /** The closed bar, for focus after a refused send. */
  const closedRef = useRef<HostInstance | null>(null);
  const input = useRef<TextInputInstance>(null);

  const {
    load,
    snap,
    online,
    feed,
    retry: retryLoad,
    loadEarlier,
    earlier,
  } = useEventChat({
    api,
    eventId: chat.eventId,
    member,
    focused,
    onArrived: (added, info) => {
      const incoming = added.filter((message) => !message.fromYou);
      if (atEnd.current || info.reload) {
        setFresh(new Set(added.map((message) => message.messageId)));
        announcer.current?.queue(incoming.map((message) => message.sender));
        return;
      }
      if (incoming.length === 0) return;
      firstNewId.current ??= incoming[0]?.messageId ?? null;
      setNewCount((n) => n + incoming.length);
    },
    onSent: () => setLocalClosed((local) => (local?.kind === "unverified" ? null : local)),
    onSendRefused: (failure) => {
      if (failure.kind === "conflict") {
        // Posting closed, or the chat switched off: the state says which.
        AccessibilityInfo.announceForAccessibility(CHAT_FEED_WORDS.notSent);
        onRefresh();
        return;
      }
      const reason = refusedReason(failure, endsAt);
      setLocalClosed(reason);
      // The closed bar takes focus once it's drawn, and says why.
      focusSoon(() => closedRef.current, 100);
      AccessibilityInfo.announceForAccessibility(`${CHAT_FEED_WORDS.notSent} ${closedText(reason, new Date(), zone)}`);
    },
    // Gone from the chat (left on another phone, a ticket refunded): the state says what now.
    onGone: onRefresh,
  });
  useEffect(() => {
    if (load.status === "not-found") onRefresh();
  }, [load.status, onRefresh]);

  const closed = closedReason(chat, { now, eventEndsAt: endsAt ?? undefined, local: localClosed });

  // A timeout ends by itself: the state is read again then, and the composer comes back.
  const mutedUntil = closed?.kind === "muted" ? Date.parse(closed.until) : null;
  useEffect(() => {
    if (mutedUntil === null) return;
    const wait = mutedUntil - Date.now();
    if (!Number.isFinite(wait) || wait > MAX_TIMER_MS) return;
    const timer = setTimeout(
      () => {
        setLocalClosed((local) => (local?.kind === "muted" ? null : local));
        onRefresh();
      },
      Math.max(0, wait) + 1_000,
    );
    return () => clearTimeout(timer);
  }, [mutedUntil, onRefresh]);

  // Read up to the newest, while it's in view.
  const marked = useRef(chat.me.lastReadSeq);
  const newest = snap.messages[snap.messages.length - 1]?.seq ?? 0;
  const [inView, setInView] = useState(true);
  useEffect(() => {
    if (!member || !focused || !inView || newest <= marked.current) return;
    const timer = setTimeout(() => {
      marked.current = newest;
      markEventChatRead(api, chat.eventId, newest).catch(() => undefined);
    }, MARK_READ_AFTER_MS);
    return () => clearTimeout(timer);
  }, [api, chat.eventId, member, focused, inView, newest]);

  // The composer.
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const list = useRef<FlatList<ChatRow>>(null);
  // To the list's real end. FlatList's own scrollToEnd works from its measured rows, a layout behind when the last
  // row has just grown (a message's time, a "Not sent." line); the scroll view's goes to the end of its content.
  const toEnd = (animated: boolean) => {
    const scroller = list.current?.getNativeScrollRef();
    if (scroller) scroller.scrollToEnd({ animated });
    else list.current?.scrollToEnd({ animated });
  };
  const send = () => {
    const words = text.trim();
    if (!words) return AccessibilityInfo.announceForAccessibility(WRITE_FIRST);
    const counter = counterLine(messageLength(words));
    if (counter?.over) {
      setFieldError(counter.text);
      return AccessibilityInfo.announceForAccessibility(counter.text);
    }
    setFieldError(null);
    setText("");
    // To the end with it: the list's content grows (the message, then its state), and each growth scrolls there
    // (onContentSizeChange). An animated scroll here would race those and could stop short of a "Not sent." row.
    atEnd.current = true;
    feed?.send(words);
  };

  // Messages Sheltüh hid (unhiding one said so): the note under each says who.
  const [sheltuhHidden, setSheltuhHidden] = useState<ReadonlySet<string>>(() => new Set());

  // Each message's row, for focus to move to (after a delete or a block, the New messages button).
  const rowNodes = useRef(new Map<string, HostInstance>());
  const rowRef = useCallback(
    (messageId: string) => (node: HostInstance | null) => {
      if (node) rowNodes.current.set(messageId, node);
      else rowNodes.current.delete(messageId);
    },
    [],
  );
  /** Where focus goes when a message goes: the next one that stays, else the composer (else the title). */
  const onRemoving = (message: EventChatMessage, gone: (other: EventChatMessage) => boolean) => {
    const messages = feed?.getSnapshot().messages ?? [];
    const at = messages.findIndex((other) => other.messageId === message.messageId);
    const next = at === -1 ? undefined : messages.slice(at + 1).find((other) => !gone(other));
    focusSoon(() => (next ? (rowNodes.current.get(next.messageId) ?? null) : (input.current ?? titleRef.current)));
  };

  const menu = useMessageMenu(
    feed
      ? {
          api,
          eventId: chat.eventId,
          feed,
          viewerIsHost: chat.me.isHost,
          endsAt,
          zone,
          now: nowMs,
          onEdit: (words) => {
            setText(words);
            input.current?.focus();
          },
          onRemoving,
          onHiddenBySheltuh: (messageId) => setSheltuhHidden((ids) => new Set(ids).add(messageId)),
        }
      : null,
  );

  // The join sheet, which makes way for the profile editor or the email code and is back on the way back here.
  const [away, setAway] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [gone, setGone] = useState(false);
  const shownBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      setAway(false);
      setSheetKey((n) => n + 1);
      // Back from confirming an email (or anywhere): the state says again whether they can post.
      if (shownBefore.current) {
        setLocalClosed(null);
        onRefresh();
      }
      shownBefore.current = true;
    }, [setAway, setSheetKey, onRefresh]),
  );
  const { state: auth, resendSignUpCode } = useAuth();
  const [sendingCode, setSendingCode] = useState(false);
  /** The app's confirm-email flow: a code to the account's email, then the code screen. */
  const confirmEmail = (from: "join" | "bar") => {
    const email = auth.status === "signed-in" ? auth.email : undefined;
    if (!email || sendingCode) return;
    if (from === "join") setAway(true);
    setSendingCode(true);
    resendSignUpCode(email).then(
      () => {
        setSendingCode(false);
        router.push({ pathname: "/account/verify-email", params: { email, confirming: "1" } });
      },
      () => {
        setSendingCode(false);
        if (from === "join") setAway(false);
        else AccessibilityInfo.announceForAccessibility(CODE_FAILED);
      },
    );
  };

  const [options, setOptions] = useState(false);
  const optionsButton = useRef<PressableInstance>(null);

  // The keyboard: the composer sits on it, 8 above, instead of above the home indicator.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setKeyboard(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboard(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  // Screen reader focus on the header's title once the chat is open.
  useEffect(() => focusOn(titleRef), [titleRef]);

  const statusWords = headerStatus(chat, event, now, zone);
  const meta = [chat.memberCount !== null ? `${chat.memberCount.toLocaleString("en-AU")} members` : null, statusWords].filter(Boolean).join(" · ") || null;
  const column = Math.min(width - space(4), 560);
  const theirsMax = large ? column - 48 : column - 88;
  const mineMax = large ? column - 48 : column - 64;

  const rows = useChatRows(snap.messages, snap.pending, now, zone, event?.startsAt ?? null, event?.endsAt ?? null);

  /** The New messages button: to the first of them, and focus on it. A row not yet drawn is scrolled near, then to. */
  const scrollRetried = useRef(false);
  const toFirstNew = () => {
    scrollRetried.current = false;
    const id = firstNewId.current;
    firstNewId.current = null;
    setNewCount(0);
    const index = id ? rows.findIndex((row) => row.kind === "message" && row.message.messageId === id) : -1;
    if (index === -1 || !id) {
      atEnd.current = true;
      toEnd(!reducedMotion);
      return;
    }
    list.current?.scrollToIndex({ index, viewPosition: 0.3, animated: !reducedMotion });
    focusSoon(() => rowNodes.current.get(id) ?? null, AFTER_SCROLL_MS);
  };

  const joinable = !member && (chat.me.canJoin || chat.me.joinBlocked === "no_profile");
  let content: ReactNode;
  let foot: ReactNode = null;
  if (gone) content = unavailable;
  else if (!member) {
    if (joinable) content = <ChatSkeleton />;
    else if (chat.me.joinBlocked === "chat_off") content = <StateMessage title={OFF_TITLE} body={OFF_BODY} />;
    else if (chat.me.joinBlocked === "suspended") content = <StateMessage title={NOT_AVAILABLE} body={JOIN_SUSPENDED} />;
    else content = unavailable;
  } else if (load.status === "loading") content = <ChatSkeleton />;
  else if (load.status === "not-found" || load.status === "unavailable") content = unavailable;
  else if (load.status === "error") {
    content = <StateMessage alert title={load.busy ? BUSY_LOAD : LOAD_FAILED} body={load.busy ? undefined : load.message} action={{ label: "Try again", onPress: retryLoad }} />;
  } else if (!chat.enabled && snap.messages.length === 0 && snap.pending.length === 0) {
    content = <StateMessage title={OFF_TITLE} body={OFF_BODY} />;
  } else {
    content = (
      <View style={styles.fill}>
        <FlatList
          ref={list}
          testID="chat-messages"
          data={rows}
          keyExtractor={(row) => row.key}
          style={styles.fill}
          contentContainerStyle={[styles.listContent, rows.length === 0 && styles.grow]}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            if (atEnd.current) toEnd(false);
          }}
          // The list got shorter (a notice over the composer, the keyboard): the newest message stays in view.
          onLayout={() => {
            if (atEnd.current) toEnd(false);
          }}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
            if (scrollRetried.current) return;
            scrollRetried.current = true;
            setTimeout(() => list.current?.scrollToIndex({ index, viewPosition: 0.3, animated: false }), 50);
          }}
          onScroll={(scroll) => {
            const end = nearEnd(scroll);
            atEnd.current = end;
            setInView(end);
            if (end && newCount > 0) {
              setNewCount(0);
              firstNewId.current = null;
            }
            if (!screenReader && scroll.nativeEvent.contentOffset.y < NEAR_END && snap.hasEarlier && !earlier.failed) loadEarlier();
          }}
          scrollEventThrottle={100}
          ListHeaderComponent={
            snap.hasEarlier ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={earlier.loading ? LOADING_EARLIER : LOAD_EARLIER}
                accessibilityState={{ busy: earlier.loading }}
                onPress={loadEarlier}
                style={styles.earlier}
              >
                <AppText variant="metaS" tone={earlier.failed ? "danger" : "muted"}>
                  {earlier.failed ? EARLIER_FAILED : earlier.loading ? LOADING_EARLIER : LOAD_EARLIER}
                </AppText>
              </Pressable>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <AppText variant="heading" accessibilityRole="header" style={styles.centred}>
                {EMPTY_TITLE}
              </AppText>
              <AppText variant="bodyS" tone="muted" style={styles.centred}>
                {emptyBody(event?.title ?? null)}
              </AppText>
            </View>
          }
          renderItem={({ item: row }) => {
            if (row.kind === "day" || row.kind === "moment") return <DayBreak label={row.label} />;
            if (row.kind === "pending") {
              const target: MenuTarget = { kind: "pending", pending: row.pending };
              return (
                <PendingItem
                  pending={row.pending}
                  first={row.first}
                  last={row.last}
                  maxWidth={mineMax}
                  actions={pendingActions(row.pending)}
                  onAction={(id, from) => menu.run(id, target, from)}
                  onMenu={(from) => menu.open(target, from)}
                  onRetry={() => menu.run("retry", target)}
                  onEdit={() => menu.run("edit", target)}
                  onDiscard={() => menu.run("discard", target)}
                />
              );
            }
            const target: MenuTarget = { kind: "message", message: row.message };
            return (
              <MessageItem
                message={row.message}
                zone={zone}
                viewerIsHost={chat.me.isHost}
                fadeIn={fresh.has(row.message.messageId)}
                first={row.first}
                last={row.last}
                maxWidth={row.message.fromYou ? mineMax : theirsMax}
                actions={messageActions(row.message, chat.me.isHost)}
                onAction={(id, from) => menu.run(id, target, from)}
                onMenu={(from) => menu.open(target, from)}
                rowRef={rowRef(row.message.messageId)}
                onUnhide={chat.me.isHost ? () => menu.run("unhide", target) : undefined}
                hiddenBy={sheltuhHidden.has(row.message.messageId) ? "sheltuh" : feed?.hidHere(row.message.messageId) ? "you" : null}
                onLink={link.open}
              />
            );
          }}
        />
        {newCount > 0 ? (
          <View style={styles.newWrap} pointerEvents="box-none">
            <FadeIn on>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={newMessagesButtonLabel(newCount)}
                hitSlop={4}
                onPress={toFirstNew}
                style={({ pressed }) => [styles.newButton, { backgroundColor: palette.accent }, pressed && styles.pressed]}
              >
                <AppText variant="button" style={{ color: palette.accentForeground }}>
                  {newMessagesButtonLabel(newCount)}
                </AppText>
                <Icon name="chevronDown" size={16} color={palette.accentForeground} />
              </Pressable>
            </FadeIn>
          </View>
        ) : null}
      </View>
    );
    foot = closed ? (
      <ChatClosedBar
        text={closedText(closed, now, zone)}
        barRef={closedRef}
        action={closed.kind === "unverified" ? { label: sendingCode ? SENDING_CODE : SEND_CODE, onPress: () => confirmEmail("bar"), busy: sendingCode } : undefined}
      />
    ) : (
      <ChatComposer
        value={text}
        onChange={(next) => {
          setText(next);
          if (fieldError && !counterLine(messageLength(next.trim()))?.over) setFieldError(null);
        }}
        onSend={send}
        eventTitle={event?.title ?? null}
        error={fieldError}
        inputRef={input}
        notice={
          <Notice
            busyUntil={snap.busyUntil}
            sendingFast={snap.sendingFast}
            offline={!online || snap.offline}
            pollProblem={snap.pollProblem}
            sessionExpired={snap.sessionExpired}
          />
        }
      />
    );
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior="padding">
      <ChatHeader
        title={title}
        meta={meta}
        onBack={onBack}
        onEvent={onEvent}
        onPhotos={albumVisible(chat) ? () => router.push({ pathname: "/album/[eventId]", params: { eventId: chat.eventId, ...(event ? { slug: event.slug } : {}) } }) : null}
        onOptions={member || chat.me.isHost ? () => setOptions(true) : null}
        titleRef={titleRef}
        optionsRef={optionsButton}
      />
      <View style={styles.fill}>{content}</View>
      {foot ? <ComposerBar bottom={keyboard ? space(1) : insets.bottom + space(1)}>{foot}</ComposerBar> : null}
      {menu.sheets}
      {member || chat.me.isHost ? (
        <ChatOptions visible={options} api={api} chat={chat} onClose={() => setOptions(false)} onChanged={onRefresh} onLeft={onLeft} returnFocusTo={optionsButton} />
      ) : null}
      {joinable && !gone ? (
        <JoinSheet
          key={sheetKey}
          visible={!away}
          api={api}
          chat={chat}
          subtitle={event ? `${event.title} · ${formatEventDateShort(event.startsAt, zone)}` : null}
          hostName={event?.organiserName?.trim() || null}
          now={now}
          zone={zone}
          onClose={onBack}
          onJoined={onJoined}
          onNotFound={() => setGone(true)}
          onEditProfile={() => {
            setAway(true);
            router.push("/settings/profile");
          }}
          onConfirmEmail={() => confirmEmail("join")}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

/**
 * The composer's notice slot (§5.7, §5.14): one line at most, the busy room's countdown first. The feed says its own
 * (a busy room, Can't reach Sheltüh, Too many requests, offline); what only the screen knows is said here.
 */
function Notice({
  busyUntil,
  sendingFast,
  offline,
  pollProblem,
  sessionExpired,
}: {
  busyUntil: number | null;
  sendingFast: boolean;
  offline: boolean;
  pollProblem: "unreachable" | "rate_limited" | "offline" | null;
  sessionExpired: boolean;
}) {
  useAnnouncement(sessionExpired ? SESSION_NOTICE : sendingFast ? BUSY_YOU : null);
  if (sessionExpired) return <NoticeLine icon="alert" text={SESSION_NOTICE} strong />;
  if (busyUntil !== null) return <BusyCountdown until={busyUntil} />;
  if (sendingFast) return <NoticeLine icon="recent" text={BUSY_YOU} strong />;
  if (offline) return <NoticeLine icon="offline" text={OFFLINE_NOTICE} />;
  if (pollProblem === "rate_limited") return <NoticeLine icon="recent" text={CHAT_FEED_WORDS.rateLimited} />;
  if (pollProblem === "unreachable") return <NoticeLine icon="recent" text={POLL_FAILED} />;
  return null;
}

/** "Lots of messages right now. Try again in 12 s.", counting down (the feed said it once, as it began). */
function BusyCountdown({ until }: { until: number }) {
  const now = useNow(1_000);
  const seconds = Math.max(0, Math.ceil((until - now) / 1_000));
  return <NoticeLine icon="recent" text={busyRoomLine(seconds)} strong />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  listContent: { paddingHorizontal: space(2), paddingVertical: space(2), width: "100%", maxWidth: 560 + space(4), alignSelf: "center" },
  empty: { flex: 1, justifyContent: "flex-start", alignItems: "center", paddingTop: space(8), rowGap: space(1) },
  centred: { textAlign: "center" },
  earlier: { minHeight: 48, alignItems: "center", justifyContent: "center" },
  newWrap: { position: "absolute", left: 0, right: 0, bottom: space(1), alignItems: "center" },
  newButton: { minHeight: 44, flexDirection: "row", alignItems: "center", columnGap: space(1), paddingHorizontal: space(2), borderRadius: radius.control },
  pressed: { opacity: 0.8 },
});

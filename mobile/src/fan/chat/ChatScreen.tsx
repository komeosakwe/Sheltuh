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
import { useScreenReader } from "~/door/useScreenReader";
import { useBackTo } from "~/fan/back-to";
import { useLargeText } from "~/fan/large-text";
import { useOpenLink } from "~/fan/open-link";
import { useEvent } from "~/fan/useEvent";
import { eventZone, formatEventDateShort, type EventChatMessage, type EventChatState, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { announceQueued, focusOn, useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { StateMessage } from "~/ui/StateMessage";
import { useNow } from "~/ui/useNow";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { chatRows, type ChatRow } from "./chat-model";
import {
  arrivalsLine,
  BACK_TO_EVENT,
  BAR_LOCKED,
  BAR_NO_TICKET,
  BAR_OFF,
  BUSY_LOAD,
  BUSY_YOU,
  busyRoomLine,
  closedLine,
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
  mutedLine,
  newMessagesLabel,
  NOT_AVAILABLE,
  NOT_AVAILABLE_BODY,
  OFF_BODY,
  OFF_TITLE,
  OFFLINE_NOTICE,
  POLL_FAILED,
  WRITE_FIRST,
} from "./chat-words";
import { ChatClosedBar, ChatComposer, ComposerBar, NoticeLine } from "./ChatComposer";
import { ChatHeader } from "./ChatHeader";
import { ChatOptions } from "./ChatOptions";
import { ChatSkeleton } from "./ChatSkeleton";
import { JoinSheet } from "./JoinSheet";
import { messageActions, pendingActions } from "./message-actions";
import { DayBreak, FadeIn, MessageItem, PendingItem } from "./MessageItem";
import { useMessageMenu, type MenuTarget } from "./MessageMenu";
import { useChatState } from "./useChatState";
import { useEventChat } from "./useEventChat";

/** The reader is "at the end" within this of it: new messages scroll in; further up, the New messages button says so. */
const NEAR_END = 200;
/** New messages are said at most this often (§7). */
const ANNOUNCE_EVERY_MS = 10_000;
/** Read marks wait this long, so a burst of messages is one request. */
const MARK_READ_AFTER_MS = 1_000;

/**
 * An event's chat (docs/design/event-chat.md §3.1, §5): the header, the messages (oldest at the top, the newest in view
 * on open) and the composer, or the line that says why there isn't one. Someone not in it yet gets the join sheet; the
 * entry points (CommunityCard) only show when there's a way in, so what a link opens otherwise is "This chat isn't
 * available". Opened with the event's slug (`/chat/{eventId}?slug=`), so the event's title and times come from the
 * event page's copy.
 */
export function ChatScreen() {
  const params = useLocalSearchParams<{ eventId: string; slug?: string }>();
  const eventId = typeof params.eventId === "string" ? params.eventId : "";
  const slug = typeof params.slug === "string" ? params.slug : "";
  const api = useApiClient();
  const router = useRouter();
  const backTo = useBackTo();
  const { state: eventLoad } = useEvent(api, slug);
  const event = eventLoad.status === "ready" ? eventLoad.event : null;
  const { state, reload, refresh, set } = useChatState(api, eventId || null);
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
  if (!api || !eventId || state.status === "not-found" || state.status === "unavailable") body = unavailable;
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

/** Whether the reader is at the end of the list. */
function nearEnd({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>): boolean {
  return contentSize.height - (contentOffset.y + layoutMeasurement.height) < NEAR_END;
}

/** Why this account can't post, in the composer's place (§5.7); null when it can. */
function closedText(chat: EventChatState, now: number, zone: string, endsAt: string | null): string | null {
  if (chat.phase === "read_only") return closedLine(chat, new Date(now), zone);
  if (chat.locked) return BAR_LOCKED;
  if (!chat.enabled) return BAR_OFF;
  if (chat.me.mutedUntil && Date.parse(chat.me.mutedUntil) > now) return mutedLine(chat.me.mutedUntil, endsAt, zone);
  if (!chat.me.canPost) return BAR_NO_TICKET;
  return null;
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

  // Arrivals: faded in and said (at most every 10 s) at the end; counted on the New messages button further up.
  const atEnd = useRef(true);
  const [newCount, setNewCount] = useState(0);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const heard = useRef<{ name: string; isHost: boolean }[]>([]);
  const lastSaid = useRef(0);
  const sayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (sayTimer.current) clearTimeout(sayTimer.current);
  }, []);
  const onArrive = useCallback((messages: EventChatMessage[]) => {
    if (!atEnd.current) {
      setNewCount((n) => n + messages.length);
      return;
    }
    setFresh(new Set(messages.map((message) => message.messageId)));
    heard.current.push(...messages.map((message) => ({ name: message.sender.displayName, isHost: message.sender.isHost })));
    const say = () => {
      sayTimer.current = null;
      if (heard.current.length === 0) return;
      lastSaid.current = Date.now();
      announceQueued(arrivalsLine(heard.current));
      heard.current = [];
    };
    if (sayTimer.current) return;
    const wait = lastSaid.current + ANNOUNCE_EVERY_MS - Date.now();
    if (wait <= 0) say();
    else sayTimer.current = setTimeout(say, wait);
  }, [setNewCount, setFresh]);

  const { state: feed, online, engine } = useEventChat({ api, eventId: chat.eventId, member, focused, onArrive, onStateChanged: onRefresh });
  // Gone from the chat (left on another phone, a ticket refunded): the state says what now.
  useEffect(() => {
    if (feed.status === "not-found") onRefresh();
  }, [feed.status, onRefresh]);

  // A timeout ends by itself: the state is read again then, and the composer comes back.
  const mutedUntil = chat.me.mutedUntil ? Date.parse(chat.me.mutedUntil) : null;
  useEffect(() => {
    if (mutedUntil === null) return;
    const wait = mutedUntil - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(onRefresh, wait + 1_000);
    return () => clearTimeout(timer);
  }, [mutedUntil, onRefresh]);

  // Read up to the newest, while it's in view.
  const marked = useRef(chat.me.lastReadSeq);
  const newest = feed.items[feed.items.length - 1]?.seq ?? 0;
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
  const input = useRef<TextInputInstance>(null);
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
    engine?.send(words);
  };

  const menu = useMessageMenu(
    engine
      ? {
          api,
          eventId: chat.eventId,
          engine,
          viewerIsHost: chat.me.isHost,
          endsAt: event?.endsAt ?? null,
          zone,
          now: nowMs,
          onEdit: (words) => {
            setText(words);
            input.current?.focus();
          },
        }
      : null,
  );

  // The join sheet, which makes way for the profile editor or the email code and is back on the way back here.
  const [away, setAway] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [gone, setGone] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setAway(false);
      setSheetKey((n) => n + 1);
    }, [setAway, setSheetKey]),
  );
  const { state: auth, resendSignUpCode } = useAuth();
  const confirmEmail = () => {
    const email = auth.status === "signed-in" ? auth.email : undefined;
    if (!email) return;
    setAway(true);
    resendSignUpCode(email).then(
      () => router.push({ pathname: "/account/verify-email", params: { email, confirming: "1" } }),
      () => setAway(false),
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

  const rows = useMemo(
    () => chatRows(feed.items, feed.pending, { now, zone, startsAt: event?.startsAt ?? null, endsAt: event?.endsAt ?? null }),
    [feed.items, feed.pending, now, zone, event?.startsAt, event?.endsAt],
  );

  const joinable = !member && (chat.me.canJoin || chat.me.joinBlocked === "no_profile");
  let content: ReactNode;
  let foot: ReactNode = null;
  if (gone) content = unavailable;
  else if (!member) {
    if (joinable) content = <ChatSkeleton />;
    else if (chat.me.joinBlocked === "chat_off") content = <StateMessage title={OFF_TITLE} body={OFF_BODY} />;
    else if (chat.me.joinBlocked === "suspended") content = <StateMessage title={NOT_AVAILABLE} body={JOIN_SUSPENDED} />;
    else content = unavailable;
  } else if (feed.status === "loading") content = <ChatSkeleton />;
  else if (feed.status === "not-found" || feed.status === "unavailable") content = unavailable;
  else if (feed.status === "error") {
    content = <StateMessage alert title={feed.busy ? BUSY_LOAD : LOAD_FAILED} body={feed.busy ? undefined : feed.message} action={{ label: "Try again", onPress: () => engine?.load() }} />;
  } else if (!chat.enabled && feed.items.length === 0 && feed.pending.length === 0) {
    content = <StateMessage title={OFF_TITLE} body={OFF_BODY} />;
  } else {
    content = (
      <View style={styles.fill}>
        <FlatList
          ref={list}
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
          onScroll={(scroll) => {
            const end = nearEnd(scroll);
            atEnd.current = end;
            setInView(end);
            if (end && newCount > 0) setNewCount(0);
            if (!screenReader && scroll.nativeEvent.contentOffset.y < NEAR_END && feed.hasOlder && !feed.olderFailed) engine?.loadOlder();
          }}
          scrollEventThrottle={100}
          ListHeaderComponent={
            feed.hasOlder ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={feed.loadingOlder ? LOADING_EARLIER : LOAD_EARLIER}
                accessibilityState={{ busy: feed.loadingOlder }}
                onPress={() => engine?.loadOlder()}
                style={styles.earlier}
              >
                <AppText variant="metaS" tone={feed.olderFailed ? "danger" : "muted"}>
                  {feed.olderFailed ? EARLIER_FAILED : feed.loadingOlder ? LOADING_EARLIER : LOAD_EARLIER}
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
            if (row.kind === "break") return <DayBreak label={row.label} />;
            if (row.kind === "pending") {
              const target: MenuTarget = { kind: "pending", pending: row.pending };
              return (
                <PendingItem
                  pending={row.pending}
                  first={row.first}
                  last={row.last}
                  maxWidth={mineMax}
                  actions={pendingActions(row.pending)}
                  onAction={(id) => menu.run(id, target)}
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
                onAction={(id) => menu.run(id, target)}
                onMenu={(from) => menu.open(target, from)}
                onUnhide={chat.me.isHost ? () => menu.run("unhide", target) : undefined}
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
                accessibilityLabel={newMessagesLabel(newCount)}
                hitSlop={4}
                onPress={() => {
                  setNewCount(0);
                  atEnd.current = true;
                  toEnd(!reducedMotion);
                }}
                style={({ pressed }) => [styles.newButton, { backgroundColor: palette.accent }, pressed && styles.pressed]}
              >
                <AppText variant="button" style={{ color: palette.accentForeground }}>
                  {newMessagesLabel(newCount)}
                </AppText>
                <Icon name="chevronDown" size={16} color={palette.accentForeground} />
              </Pressable>
            </FadeIn>
          </View>
        ) : null}
      </View>
    );
    const closed = closedText(chat, nowMs, zone, event?.endsAt ?? null);
    foot = closed ? (
      <ChatClosedBar text={closed} />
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
        notice={<Notice busyUntil={feed.busyUntil} sendingFast={feed.sendingFast} online={online} pollFailed={feed.pollFailed} />}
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
          onConfirmEmail={confirmEmail}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

/** The composer's notice slot (§5.7, §5.14): one line at most, the busy room's countdown first. */
function Notice({ busyUntil, sendingFast, online, pollFailed }: { busyUntil: number | null; sendingFast: boolean; online: boolean; pollFailed: boolean }) {
  useAnnouncement(sendingFast ? BUSY_YOU : !online ? OFFLINE_NOTICE : pollFailed ? POLL_FAILED : null);
  if (busyUntil !== null) return <BusyCountdown until={busyUntil} />;
  if (sendingFast) return <NoticeLine icon="recent" text={BUSY_YOU} strong />;
  if (!online) return <NoticeLine icon="offline" text={OFFLINE_NOTICE} />;
  if (pollFailed) return <NoticeLine icon="recent" text={POLL_FAILED} />;
  return null;
}

/** "Lots of messages right now. Try again in 12 s.", counting down; said once, not every second. */
function BusyCountdown({ until }: { until: number }) {
  const now = useNow(1_000);
  const seconds = Math.max(0, Math.ceil((until - now) / 1_000));
  const [first] = useState(seconds);
  useAnnouncement(busyRoomLine(first));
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
  newButton: { minHeight: 40, flexDirection: "row", alignItems: "center", columnGap: space(1), paddingHorizontal: space(2), borderRadius: radius.control },
  pressed: { opacity: 0.8 },
});

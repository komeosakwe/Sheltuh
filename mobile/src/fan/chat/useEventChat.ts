import { randomUUID } from "expo-crypto";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { getEventChatMessages, isEventChatUnavailable, sendEventChatMessage } from "~/api/event-chat";
import { NotFoundError } from "~/api/events";
import { useAuth } from "~/auth/AuthProvider";
import { useOnline } from "~/door/useOnline";
import { loadErrorMessage } from "~/fan/load-errors";
import { ChatFeed, EMPTY_CHAT_FEED_SNAPSHOT, type ChatFailure, type ChatFeedSnapshot, type EventChatMessage, type PendingMessage } from "~/shared";
import { announceQueued } from "~/ui/announce";
import { classifyChatError } from "./chat-errors";

/** The first page: loading, shown, or why not. `not-found`: not in the chat (any more). `unavailable`: no chat for now. */
export type ChatFeedLoad =
  | { status: "loading" }
  | { status: "ready" }
  | { status: "error"; message: string; busy: boolean }
  | { status: "not-found" }
  | { status: "unavailable" };

/** What the screen hears from the feed (lib/event-chat-feed.ts ChatFeedOptions), read afresh each render. */
export interface ChatFeedEvents {
  /** Messages a poll or a reload brought (yours from another phone included), for the New messages button and what's said. */
  onArrived?: (added: EventChatMessage[], info: { reload: boolean }) => void;
  onSent?: (message: EventChatMessage, pending: PendingMessage) => void;
  /** A send refused by a 403 (timed out, no ticket, an email to confirm) or a 409 (closed, off). */
  onSendRefused?: (failure: Extract<ChatFailure, { kind: "forbidden" | "conflict" }>, pending: PendingMessage) => void;
  /** A poll or a send said they're not in the chat any more: read its state again. */
  onGone?: () => void;
}

export interface EventChatFeed {
  load: ChatFeedLoad;
  snap: ChatFeedSnapshot;
  /** The phone says it's online (NetInfo). */
  online: boolean;
  /** Null until there's a client and a chat to read (demo mode, not a member yet). */
  feed: ChatFeed | null;
  /** The first page again (Try again). */
  retry: () => void;
  /** The 50 before the first shown, one request at a time. */
  loadEarlier: () => void;
  earlier: { loading: boolean; failed: boolean };
}

interface Options extends ChatFeedEvents {
  api: ApiClient | null;
  eventId: string;
  /** In the chat: until then nothing is read. */
  member: boolean;
  /** The screen is the one in front: polling stops while it isn't. */
  focused: boolean;
  /** A fresh uuid per message (expo-crypto's: Hermes has no crypto.randomUUID). */
  newId?: () => string;
}

/** Back in front or online, a poll this recent isn't repeated: the next one is waited for instead. */
const FRESH_MS = 1_000;

/** Whether the app is in front: false in the background, where nothing is polled. */
function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => setActive(next !== "background"));
    return () => subscription.remove();
  }, []);
  return active;
}

const noFeed = () => () => undefined;
const noSnapshot = (): ChatFeedSnapshot => EMPTY_CHAT_FEED_SNAPSHOT;

/** Said at once (the feed's "Message not sent."): announced, since iOS has no live regions. */
function sayNow(text: string) {
  AccessibilityInfo.announceForAccessibility(text);
}

/**
 * An event chat's messages for a screen: the web's shared feed (lib/event-chat-feed.ts: polling, sends that keep their
 * clientId through every retry, a fresh start on `reload: true` or a 400 `since_out_of_range`, a busy room's wait)
 * with the phone's own parts (src/fan/chat/chat-errors.ts reads its errors). It reads the newest page once the account
 * is in the chat, then polls every `pollDelay` (3 s while messages arrive, 8 s, 15 s when quiet; longer while the
 * server asked us to wait) only while the screen and the app are in front and the phone is online, and at once when
 * that comes back. A 401 asks Supabase for the session again: still signed in, and the messages that waited are sent.
 */
export function useEventChat({ api, eventId, member, focused, newId = randomUUID, ...events }: Options): EventChatFeed {
  const online = useOnline();
  const appActive = useAppActive();
  const { recheckSession } = useAuth();
  const onlineRef = useRef(online);
  const heard = useRef<ChatFeedEvents>(events);
  useLayoutEffect(() => {
    onlineRef.current = online;
    heard.current = events;
  });

  // The feed, made afresh for each chat and each Try again (so nothing of a failed one carries over), and handed to the
  // screen once its first page is in. Made in the effect, so a development double run never keeps a disposed one.
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; feed: ChatFeed | null; load: ChatFeedLoad } | null>(null);
  const key = `${eventId}:${attempt}`;
  const lastPoll = useRef(0);
  useEffect(() => {
    if (!api || !member) return;
    const next = new ChatFeed({
      api: {
        getMessages: (page) => getEventChatMessages(api, eventId, page),
        send: (input) => sendEventChatMessage(api, eventId, input),
      },
      classify: (error) => classifyChatError(error, () => onlineRef.current),
      newId,
      isOnline: () => onlineRef.current,
      announce: announceQueued,
      alert: sayNow,
      onArrived: (added, info) => heard.current.onArrived?.(added, info),
      onSent: (message, pending) => heard.current.onSent?.(message, pending),
      onSendRefused: (failure, pending) => heard.current.onSendRefused?.(failure, pending),
      onGone: () => heard.current.onGone?.(),
    });
    let live = true;
    next.load().then(
      () => {
        if (!live) return;
        lastPoll.current = Date.now();
        setLoaded({ key, feed: next, load: { status: "ready" } });
      },
      (error: unknown) => {
        if (!live) return;
        const load: ChatFeedLoad =
          error instanceof NotFoundError
            ? { status: "not-found" }
            : isEventChatUnavailable(error)
              ? { status: "unavailable" }
              : { status: "error", message: loadErrorMessage(error), busy: error instanceof ApiError && error.status === 429 };
        setLoaded({ key, feed: null, load });
      },
    );
    return () => {
      live = false;
      next.dispose();
    };
  }, [api, eventId, member, newId, key]);
  const current = api && member && loaded?.key === key ? loaded : null;
  const feed = current?.feed ?? null;
  const load: ChatFeedLoad = current?.load ?? { status: "loading" };
  const snap = useSyncExternalStore(feed?.subscribe ?? noFeed, feed?.getSnapshot ?? noSnapshot);

  // Polling, while it's in view.
  const running = feed !== null && load.status === "ready" && focused && appActive && online && !snap.sessionExpired;
  useEffect(() => {
    if (!feed || !running) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      timer = null;
      lastPoll.current = Date.now();
      void feed.poll().finally(() => {
        if (!stopped) timer = setTimeout(run, feed.getSnapshot().pollDelay);
      });
    };
    if (Date.now() - lastPoll.current < FRESH_MS) timer = setTimeout(run, feed.getSnapshot().pollDelay);
    else run();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [feed, running]);

  // The phone's connection: offline, sends wait; back, they go.
  useEffect(() => {
    feed?.setOnline(online);
  }, [feed, online]);

  // The session ran out (a 401): ask for it again. Still signed in, and polling and the waiting sends carry on;
  // offline, it's asked again once the phone is back. Signed out, the app's sign-in takes over.
  useEffect(() => {
    if (!feed || !snap.sessionExpired || !online) return;
    let live = true;
    recheckSession().then(
      (result) => {
        if (live && result === "signed-in") feed.signedIn();
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [feed, snap.sessionExpired, online, recheckSession]);

  // Earlier messages.
  const [earlierState, setEarlier] = useState<{ feed: ChatFeed | null; loading: boolean; failed: boolean }>({ feed: null, loading: false, failed: false });
  const earlier = feed && earlierState.feed === feed ? { loading: earlierState.loading, failed: earlierState.failed } : { loading: false, failed: false };
  const loadingEarlier = earlier.loading;
  const loadEarlier = useCallback(() => {
    if (!feed || loadingEarlier || !feed.getSnapshot().hasEarlier) return;
    setEarlier({ feed, loading: true, failed: false });
    feed.loadEarlier().then(
      () => setEarlier({ feed, loading: false, failed: false }),
      (error: unknown) => {
        setEarlier({ feed, loading: false, failed: true });
        if (error instanceof NotFoundError) heard.current.onGone?.();
      },
    );
  }, [feed, loadingEarlier]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { load, snap, online, feed, retry, loadEarlier, earlier };
}

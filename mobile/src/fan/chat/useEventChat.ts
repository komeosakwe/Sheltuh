import { randomUUID } from "expo-crypto";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { ApiClient } from "~/api/client";
import { useOnline } from "~/door/useOnline";
import type { EventChatMessage } from "~/shared";
import { ChatFeedEngine, INITIAL_FEED, type ChatFeedState } from "./chat-feed";

export type { ChatFeedState } from "./chat-feed";

export interface ChatFeed {
  state: ChatFeedState;
  /** The phone says it's online (NetInfo). */
  online: boolean;
  /** Null until there's a client and a chat to read (demo mode, not a member yet). */
  engine: ChatFeedEngine | null;
}

interface Options {
  api: ApiClient | null;
  eventId: string;
  /** In the chat: until then nothing is read. */
  member: boolean;
  /** The screen is the one in front: polling stops while it isn't. */
  focused: boolean;
  /** Messages from others that a poll brought. */
  onArrive?: (messages: EventChatMessage[]) => void;
  /** A send was refused for a reason the chat's state carries: read it again. */
  onStateChanged?: () => void;
  /** A fresh uuid per message (expo-crypto's: Hermes has no crypto.randomUUID). */
  newId?: () => string;
}

/** Whether the app is in front: false in the background, where nothing is polled. */
function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => setActive(next !== "background"));
    return () => subscription.remove();
  }, []);
  return active;
}

const noEngine = () => () => undefined;
const initial = () => INITIAL_FEED;

/**
 * An event chat's messages for a screen (ChatFeedEngine, chat-feed.ts): read once the account is in the chat, polled
 * while the screen and the app are in front and the phone is online.
 */
export function useEventChat({ api, eventId, member, focused, onArrive, onStateChanged, newId = randomUUID }: Options): ChatFeed {
  const engine = useMemo(() => (api && member ? new ChatFeedEngine(api, eventId, newId) : null), [api, eventId, member, newId]);
  const state = useSyncExternalStore(engine?.subscribe ?? noEngine, engine?.getState ?? initial);
  const appActive = useAppActive();
  const online = useOnline();

  useEffect(() => {
    engine?.setHooks({ onArrive, onStateChanged });
  }, [engine, onArrive, onStateChanged]);
  useEffect(() => {
    if (!engine) return;
    engine.load();
    return () => engine.dispose();
  }, [engine]);
  useEffect(() => {
    engine?.setOnline(online);
  }, [engine, online]);
  const running = focused && appActive && online && state.status === "ready";
  useEffect(() => {
    engine?.setRunning(running);
  }, [engine, running]);

  return { state, online, engine };
}

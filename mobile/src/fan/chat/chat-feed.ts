import { AccessibilityInfo } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { getEventChatMessages, isEventChatUnavailable, sendEventChatMessage } from "~/api/event-chat";
import { NotFoundError } from "~/api/events";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import { eventChatPollInterval, type EventChatMessage } from "~/shared";
import { dropRemoved, mergeMessages, type PendingMessage } from "./chat-model";
import { MESSAGE_NOT_SENT } from "./chat-words";

export interface ChatFeedState {
  /** `not-found`: not in the chat (any more). `unavailable`: the server has no chat for now. */
  status: "loading" | "ready" | "error" | "not-found" | "unavailable";
  /** The error's words (`error`). */
  message?: string;
  /** The error was a 429: "Lots of people are here right now". */
  busy?: boolean;
  /** Oldest first. */
  items: EventChatMessage[];
  /** The account's messages the server hasn't taken yet, oldest first. */
  pending: PendingMessage[];
  hasOlder: boolean;
  loadingOlder: boolean;
  olderFailed: boolean;
  /** The last poll failed while messages show: "Can't reach Sheltüh. Trying again." until one works. */
  pollFailed: boolean;
  /** The room is busy (429 `busy`) until then (ms): waiting sends go by themselves at that time. */
  busyUntil: number | null;
  /** The account's own send allowance ran out (429): "You're sending fast." */
  sendingFast: boolean;
}

export const INITIAL_FEED: ChatFeedState = {
  status: "loading",
  items: [],
  pending: [],
  hasOlder: false,
  loadingOlder: false,
  olderFailed: false,
  pollFailed: false,
  busyUntil: null,
  sendingFast: false,
};

/** How long a room that's busy waits when its 429 didn't say. */
const BUSY_DEFAULT_MS = 60_000;
/** Back in front or online, a poll this recent isn't repeated: the next one is waited for instead. */
const FRESH_MS = 1_000;

export interface ChatFeedHooks {
  /** Messages from others that a poll brought (for the New messages button and what a screen reader is told). */
  onArrive?: (messages: EventChatMessage[]) => void;
  /** A send was refused for a reason the chat's state carries (timed out, closed, no ticket): read it again. */
  onStateChanged?: () => void;
}

/**
 * An event chat's messages, outside React (docs/architecture.md, "Event chat"; docs/design/event-chat.md §5.4, §5.7):
 * the newest page, then polls for what's after it at `eventChatPollInterval` (3 s while messages are arriving, 8 s,
 * 15 s when quiet), dropping what was hidden or deleted (`removedSince`). It polls only while `setRunning(true)` (the
 * screen in front, the app in front, the phone online), and polls at once when that comes back. Sends show at once;
 * each keeps the clientId it was made with through every retry, so the server never posts one twice. Offline they wait
 * for the connection (`setOnline`); when the room is busy, they wait out its Retry-After and go by themselves.
 */
export class ChatFeedEngine {
  private state: ChatFeedState = INITIAL_FEED;
  private listeners = new Set<() => void>();
  private hooks: ChatFeedHooks = {};
  private cursor: { after?: number; since?: string } = {};
  private lastArrival = 0;
  private lastRead = 0;
  private running = false;
  private online = true;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busyTimer: ReturnType<typeof setTimeout> | null = null;
  private poller: AbortController | null = null;
  private loader: AbortController | null = null;
  /** Messages this account hid as host: a poll lists them as removed, but the host still sees them (marked). */
  private kept = new Set<string>();

  constructor(
    private readonly api: ApiClient,
    private readonly eventId: string,
    private readonly newId: () => string,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): ChatFeedState => this.state;

  setHooks(hooks: ChatFeedHooks): void {
    this.hooks = hooks;
  }

  /** Reads the newest page (again, for Try again), keeping what's waiting to be sent. */
  load(): void {
    // Mounted again (React's development double run): back in use.
    this.disposed = false;
    this.stopPolling();
    this.loader?.abort();
    const controller = new AbortController();
    this.loader = controller;
    this.cursor = {};
    this.kept = new Set();
    this.commit({ ...INITIAL_FEED, pending: this.state.pending, sendingFast: this.state.sendingFast, busyUntil: this.state.busyUntil });
    if (this.state.busyUntil !== null && !this.busyTimer) this.armBusy(this.state.busyUntil - Date.now());
    getEventChatMessages(this.api, this.eventId, {}, controller.signal).then(
      (page) => {
        if (controller.signal.aborted || this.disposed) return;
        this.loader = null;
        this.cursor = { after: page.nextAfter, since: page.serverTime };
        const newest = page.items[page.items.length - 1];
        this.lastArrival = newest ? Date.parse(newest.sentAt) || 0 : 0;
        this.lastRead = Date.now();
        this.commit({ status: "ready", items: page.items, hasOlder: page.hasMore });
        if (this.running) this.schedule(this.interval());
      },
      (error: unknown) => {
        if (controller.signal.aborted || this.disposed || isAbort(error)) return;
        this.loader = null;
        if (error instanceof NotFoundError) this.commit({ status: "not-found" });
        else if (isEventChatUnavailable(error)) this.commit({ status: "unavailable" });
        else this.commit({ status: "error", message: loadErrorMessage(error), busy: error instanceof ApiError && error.status === 429 });
      },
    );
  }

  /** Whether to poll now: on at once (unless it has only just read), off with the request in flight dropped. */
  setRunning(running: boolean): void {
    if (running === this.running) return;
    this.running = running;
    if (!running) return this.stopPolling();
    if (this.state.status !== "ready") return;
    if (Date.now() - this.lastRead < FRESH_MS) this.schedule(this.interval());
    else this.poll();
  }

  /** The phone's connection: back online, what waited for it is sent. */
  setOnline(online: boolean): void {
    const back = online && !this.online;
    this.online = online;
    if (back) for (const item of this.state.pending) if (item.state === "waiting") this.deliver(item.clientId);
  }

  dispose(): void {
    this.disposed = true;
    this.stopPolling();
    this.loader?.abort();
    if (this.busyTimer) clearTimeout(this.busyTimer);
    this.busyTimer = null;
  }

  /** Shows the message at once and sends it (or keeps it until it can be sent). */
  send(body: string): void {
    const clientId = this.newId();
    const state: PendingMessage["state"] = this.state.busyUntil !== null ? "busy" : this.online ? "sending" : "waiting";
    this.commit({ pending: [...this.state.pending, { clientId, body, state }], sendingFast: false });
    if (state === "sending") this.deliver(clientId);
  }

  /** Sends a failed one again, with the same clientId. */
  retry(clientId: string): void {
    if (this.state.busyUntil !== null) return this.setPending(clientId, { state: "busy" });
    if (!this.online) return this.setPending(clientId, { state: "waiting" });
    this.deliver(clientId);
  }

  /** Drops an unsent one. */
  discard(clientId: string): void {
    this.commit({ pending: this.state.pending.filter((item) => item.clientId !== clientId) });
  }

  /** Drops an unsent one, giving back its words for the composer. */
  edit(clientId: string): string | null {
    const item = this.state.pending.find((one) => one.clientId === clientId);
    this.discard(clientId);
    return item?.body ?? null;
  }

  /** A message the API gave back changed (a host's hide or unhide). */
  replace(message: EventChatMessage): void {
    if (message.hidden) this.kept.add(message.messageId);
    else this.kept.delete(message.messageId);
    this.commit({ items: this.state.items.map((item) => (item.messageId === message.messageId ? message : item)) });
  }

  /** A message gone (the account deleted it). */
  remove(messageId: string): void {
    this.commit({ items: this.state.items.filter((item) => item.messageId !== messageId) });
  }

  /** Everything from a sender gone (blocked). */
  dropSender(chatMemberId: string): void {
    this.commit({ items: this.state.items.filter((item) => item.fromYou || item.sender.chatMemberId !== chatMemberId) });
  }

  /** The page before the oldest shown. */
  loadOlder(): void {
    const oldest = this.state.items[0];
    if (!oldest || this.state.loadingOlder || !this.state.hasOlder) return;
    this.commit({ loadingOlder: true, olderFailed: false });
    getEventChatMessages(this.api, this.eventId, { before: oldest.seq }).then(
      (page) => {
        if (!this.disposed) this.commit({ items: mergeMessages(this.state.items, page.items), hasOlder: page.hasMore, loadingOlder: false });
      },
      () => {
        if (!this.disposed) this.commit({ loadingOlder: false, olderFailed: true });
      },
    );
  }

  private commit(patch: Partial<ChatFeedState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private interval(): number {
    return eventChatPollInterval(Date.now() - this.lastArrival);
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.poll(), ms);
  }

  private stopPolling(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.poller?.abort();
    this.poller = null;
  }

  private poll(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.running || this.disposed || this.state.status !== "ready") return;
    this.poller?.abort();
    const controller = new AbortController();
    this.poller = controller;
    const { after, since } = this.cursor;
    getEventChatMessages(this.api, this.eventId, { ...(after !== undefined ? { after } : {}), ...(since ? { since } : {}) }, controller.signal).then(
      (page) => {
        if (controller.signal.aborted || this.disposed) return;
        this.poller = null;
        this.lastRead = Date.now();
        this.cursor = { after: page.nextAfter ?? after, since: page.serverTime };
        const known = new Set(this.state.items.map((message) => message.messageId));
        const fresh = page.items.filter((message) => !known.has(message.messageId));
        if (fresh.length > 0) this.lastArrival = Date.now();
        const items = dropRemoved(mergeMessages(this.state.items, page.items), page.removedSince, (message) => this.kept.has(message.messageId));
        this.commit({ items, pollFailed: false });
        const shown = new Set(items.map((message) => message.messageId));
        const theirs = fresh.filter((message) => !message.fromYou && shown.has(message.messageId));
        if (theirs.length > 0) this.hooks.onArrive?.(theirs);
        if (this.running) this.schedule(page.hasMore ? 0 : this.interval());
      },
      (error: unknown) => {
        if (controller.signal.aborted || this.disposed || isAbort(error)) return;
        this.poller = null;
        if (error instanceof NotFoundError) return this.commit({ status: "not-found" });
        if (isEventChatUnavailable(error)) return this.commit({ status: "unavailable" });
        if (error instanceof ApiError && error.status === 403) return this.commit({ status: "error", message: error.message, busy: false });
        this.commit({ pollFailed: true });
        const wait = error instanceof ApiError && error.retryAfterMs !== null ? error.retryAfterMs : 0;
        if (this.running) this.schedule(Math.max(this.interval(), wait));
      },
    );
  }

  private setPending(clientId: string, patch: Partial<PendingMessage>): void {
    this.commit({ pending: this.state.pending.map((item) => (item.clientId === clientId ? { ...item, ...patch } : item)) });
  }

  private deliver(clientId: string): void {
    const item = this.state.pending.find((one) => one.clientId === clientId);
    if (!item || this.disposed) return;
    this.setPending(clientId, { state: "sending", error: undefined });
    sendEventChatMessage(this.api, this.eventId, { body: item.body, clientId }).then(
      (message) => {
        if (this.disposed) return;
        this.lastArrival = Date.now();
        this.commit({
          pending: this.state.pending.filter((one) => one.clientId !== clientId),
          items: mergeMessages(this.state.items, [message]),
          sendingFast: false,
        });
      },
      (error: unknown) => {
        if (this.disposed || !this.state.pending.some((one) => one.clientId === clientId)) return;
        if (error instanceof ApiError) {
          if (error.status === 0 && !this.online) return this.setPending(clientId, { state: "waiting" });
          if (error.status === 429 && error.body?.code === "busy") {
            this.waitOutBusy(error.retryAfterMs ?? BUSY_DEFAULT_MS);
            return this.setPending(clientId, { state: "busy" });
          }
          if (error.status === 400 && error.fieldErrors?.body) return this.setPending(clientId, { state: "refused", error: error.fieldErrors.body });
          if (error.status === 429) this.commit({ sendingFast: true });
          else if (error.status === 403 || error.status === 409) this.hooks.onStateChanged?.();
        } else if (error instanceof NotFoundError) {
          this.hooks.onStateChanged?.();
        }
        this.setPending(clientId, { state: "failed" });
        AccessibilityInfo.announceForAccessibility(MESSAGE_NOT_SENT);
      },
    );
  }

  /** The room's countdown: when it ends, what waited on it goes, oldest first, each with its own clientId. */
  private waitOutBusy(ms: number): void {
    const until = Date.now() + ms;
    if (this.state.busyUntil !== null && this.state.busyUntil >= until) return;
    this.commit({ busyUntil: until });
    this.armBusy(ms);
  }

  private armBusy(ms: number): void {
    if (this.busyTimer) clearTimeout(this.busyTimer);
    this.busyTimer = setTimeout(() => {
      this.busyTimer = null;
      this.commit({ busyUntil: null });
      for (const item of this.state.pending) if (item.state === "busy") this.deliver(item.clientId);
    }, Math.max(0, ms));
  }
}

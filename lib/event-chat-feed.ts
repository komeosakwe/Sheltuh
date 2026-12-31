/**
 * One event chat's feed (docs/architecture.md, "Event chat"): the messages on
 * screen and your unsent ones, kept up to date by polling and sending. No
 * React, no fetch, no platform: the API, the clock and timers, what counts as
 * online, how an error is read and how things are said are all handed in, so
 * the website (components/event-chat/EventChat.tsx) and the app share it
 * (mobile/shared-modules.json). Tests: tests/event-chat-feed.test.ts.
 *
 * - **Polling.** `poll()` asks for what's after `nextAfter` with `since` the
 *   last answer's `serverTime`, and follows `hasMore` (at most MAX_POLL_PAGES
 *   pages a time). New messages are merged by id in `seq` order; the ids in
 *   `removedSince` are dropped, except messages this host hid here
 *   (`keepHidden`), which stay on their screen, marked. Only one poll runs at a
 *   time (a second call shares the first's promise). The caller schedules it,
 *   every `pollDelay` ms while the screen is in view (eventChatPollInterval;
 *   longer while the server asked us to wait).
 * - **Starting again.** A page with `reload: true`, or a 400
 *   `since_out_of_range` (a `since` over 2 days old), loads the newest page
 *   again, replacing what's shown (your unsent messages stay). Anything that
 *   started before it and lands after it is dropped (a "generation").
 * - **Sending.** `send(body)` shows the message at once with a uuid
 *   `clientId` made once and reused by every retry, so it's never saved twice.
 *   Offline, it waits for `setOnline(true)`; in a busy room (429 `busy`) it
 *   waits out the Retry-After (a minute when not said) and sends by itself;
 *   with the session gone it waits for `signedIn()`.
 * - **Your message seen in a poll before its send answers.** The server
 *   doesn't echo `clientId`, so a polled message of yours with exactly the same
 *   text, saved after the bubble was made (its `seq` past the newest the screen
 *   had then, and its `sentAt` no earlier than PENDING_MATCH_SKEW_MS before the
 *   bubble's time), takes that bubble's place: the oldest such bubble, one per
 *   message (dropEchoed). The send's own answer then merges by id, so it shows
 *   once. The cost: the same words sent at the same moment from another tab or
 *   device take this bubble's place; if this one then fails, it isn't shown
 *   (it would be a duplicate in every other case).
 * - **Problems** are read by `classify` (each platform knows its own errors)
 *   and said through `announce` (polite) and `alert` (assertive) at most once
 *   per spell: "Can't reach Sheltüh", "Too many requests, waiting" (a 429 on a
 *   poll, waiting out its Retry-After), "You're offline". A 404 (left, or their
 *   ticket has gone) is `onGone`: read the chat's state again. A 401 is
 *   `onSessionExpired`: polling stops and sends queue until `signedIn()`.
 */
import type { EventChatMessage, EventChatMessagePage } from "@/lib/api/types";
import { eventChatPollInterval } from "@/lib/event-chat-rules";
import { ANNOUNCE_EVERY_MS, newMessagesAnnouncement, type PendingMessage } from "@/lib/event-chat-view";

/** Polling follows `hasMore` at most this many pages in one go (50 each); the next poll carries on. */
export const MAX_POLL_PAGES = 3;
/** A busy room's wait when the answer doesn't say (the API's Retry-After for `busy` is a minute). */
export const BUSY_WAIT_MS = 60_000;
/** A poll's 429 wait when the answer doesn't say. */
export const RATE_LIMIT_WAIT_MS = 60_000;
/** How far before a bubble's own time its polled copy may say it was saved (the phone's clock may be ahead). */
export const PENDING_MATCH_SKEW_MS = 5 * 60_000;

/** What the feed says (the design spec's words, §5.6, §7). */
export const CHAT_FEED_WORDS = {
  unreachable: "Can’t reach Sheltüh. Trying again.",
  rateLimited: "Too many requests, waiting.",
  offline: "You’re offline. Messages send when you’re back.",
  notSent: "Message not sent.",
  busy: (seconds: number) => `Lots of messages right now. Try again in ${seconds} s.`,
} as const;

/**
 * A failed chat request, as the feed acts on it. Each platform reads its own errors into one of these (`classify`).
 * - `gone`: 404, not in the chat (any more).
 * - `since_out_of_range`: 400 with that code.
 * - `busy` / `rate_limited`: 429 (`busy`: the whole chat), with the Retry-After in ms when it was sent.
 * - `offline`: no connection on this device. `unreachable`: no answer, or a 5xx.
 * - `session`: 401, or no token to be had.
 * - `invalid`: 400 about the message itself (fieldErrors.body): its sentence.
 * - `forbidden`: 403 (`code` muted, no_ticket, suspended, or an unconfirmed email), `mutedUntil` with muted.
 * - `conflict`: 409 (`chat_closed`, `posting_closed`).
 */
export type ChatFailure =
  | { kind: "gone" }
  | { kind: "since_out_of_range" }
  | { kind: "busy"; retryAfterMs: number | null }
  | { kind: "rate_limited"; retryAfterMs: number | null }
  | { kind: "offline" }
  | { kind: "unreachable" }
  | { kind: "session" }
  | { kind: "invalid"; message: string }
  | { kind: "forbidden"; code?: string; message: string; mutedUntil?: string }
  | { kind: "conflict"; code?: string; message: string }
  | { kind: "other"; message?: string };

/** The chat API the feed needs, bound to one event and the account's token. */
export interface ChatFeedApi {
  getMessages: (page: { after?: number; before?: number; since?: string }) => Promise<EventChatMessagePage>;
  send: (input: { body: string; clientId: string }) => Promise<EventChatMessage>;
}

/** The clock and timers (tests and the app pass their own). */
export interface ChatFeedTimers {
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export const defaultTimers: ChatFeedTimers = {
  now: () => Date.now(),
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

export interface ChatFeedOptions {
  api: ChatFeedApi;
  classify: (error: unknown) => ChatFailure;
  /** A new uuid for a message's `clientId`. */
  newId: () => string;
  timers?: ChatFeedTimers;
  /** Whether the device thinks it's online (`navigator.onLine`, NetInfo). Default: online. */
  isOnline?: () => boolean;
  /** Said politely (a status region). */
  announce?: (text: string) => void;
  /** Said at once (an alert). */
  alert?: (text: string) => void;
  /** Messages a poll or a reload added (not your sends' own answers). `reload`: the newest page was loaded again. */
  onArrived?: (added: EventChatMessage[], info: { reload: boolean }) => void;
  /** A send was saved (`pending` is the bubble it replaced). */
  onSent?: (message: EventChatMessage, pending: PendingMessage) => void;
  /** A send was refused by a 403 or 409 (the bubble says Not sent; nothing is said: the caller says why). */
  onSendRefused?: (failure: Extract<ChatFailure, { kind: "forbidden" | "conflict" }>, pending: PendingMessage) => void;
  /** A send came back 400 for the message itself, or failed: said "Message not sent." already. */
  onSendFailed?: (pending: PendingMessage) => void;
  /** A 404 on a poll or a send: they're not in the chat any more. Read its state again. */
  onGone?: () => void;
  /** A 401: sign in again (then `signedIn()`). */
  onSessionExpired?: () => void;
}

/** What's on screen, as one value (a new object whenever anything changes). */
export interface ChatFeedSnapshot {
  /** The first page has arrived. */
  loaded: boolean;
  /** Oldest first, by `seq`. */
  messages: readonly EventChatMessage[];
  /** Your messages the server doesn't have yet, in the order written. */
  pending: readonly PendingMessage[];
  /** Older messages exist before the first one shown. */
  hasEarlier: boolean;
  nextAfter?: number;
  serverTime?: string;
  /** How long to wait before the next poll, in ms. */
  pollDelay: number;
  /** Why the last poll failed, until one works. */
  pollProblem: "unreachable" | "rate_limited" | "offline" | null;
  /** A poll's 429: no polling until then (epoch ms). */
  pollWaitUntil: number | null;
  /** A busy room: waiting messages send by themselves then (epoch ms). */
  busyUntil: number | null;
  /** A send's own 429 (not `busy`): "You're sending fast". */
  sendingFast: boolean;
  /** The device is offline (setOnline). */
  offline: boolean;
  /** A 401: polling stopped and sends wait until `signedIn()`. */
  sessionExpired: boolean;
}

/** Messages merged by id (the newer copy wins), in `seq` order. */
export function mergeMessages(existing: readonly EventChatMessage[], incoming: readonly EventChatMessage[]): EventChatMessage[] {
  const byId = new Map(existing.map((m) => [m.messageId, m]));
  for (const m of incoming) byId.set(m.messageId, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** Statuses whose message the server may have saved already (a refused one it hasn't). */
const MAY_BE_SAVED: ReadonlySet<PendingMessage["status"]> = new Set(["sending", "failed", "waiting", "offline", "session"]);

/**
 * Your bubbles less those whose server copy has arrived (see the header): for each of your messages, oldest first,
 * the oldest bubble with exactly its text, written before it was saved. Each message takes at most one bubble.
 */
export function dropEchoed(pending: readonly PendingMessage[], arrived: readonly EventChatMessage[]): PendingMessage[] {
  const left = [...pending];
  for (const message of [...arrived].sort((a, b) => a.seq - b.seq)) {
    if (!message.fromYou) continue;
    const sentAt = Date.parse(message.sentAt);
    const index = left.findIndex(
      (p) =>
        MAY_BE_SAVED.has(p.status) &&
        p.body === message.body &&
        message.seq > p.afterSeq &&
        !(sentAt < Date.parse(p.createdAt) - PENDING_MATCH_SKEW_MS),
    );
    if (index !== -1) left.splice(index, 1);
  }
  return left;
}

/** "New message from Mia T." at most once every ANNOUNCE_EVERY_MS: senders that arrive in between are said together. */
export class ArrivalAnnouncer {
  private queued: { displayName: string; isHost: boolean }[] = [];
  private last = Number.NEGATIVE_INFINITY;
  private timer: unknown = null;

  constructor(
    private readonly say: (text: string) => void,
    private readonly timers: ChatFeedTimers = defaultTimers,
    private readonly everyMs: number = ANNOUNCE_EVERY_MS,
  ) {}

  queue(senders: readonly { displayName: string; isHost: boolean }[]) {
    if (senders.length === 0) return;
    this.queued.push(...senders);
    const wait = this.last + this.everyMs - this.timers.now();
    if (wait <= 0) this.flush();
    else if (this.timer === null) this.timer = this.timers.setTimeout(() => this.flush(), wait);
  }

  dispose() {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    this.queued = [];
  }

  private flush() {
    this.timer = null;
    const queued = this.queued;
    this.queued = [];
    if (queued.length === 0) return;
    this.last = this.timers.now();
    this.say(newMessagesAnnouncement(queued));
  }
}

/** Nothing loaded yet (also what a screen without a feed shows). */
export const EMPTY_CHAT_FEED_SNAPSHOT: ChatFeedSnapshot = {
  loaded: false,
  messages: [],
  pending: [],
  hasEarlier: false,
  pollDelay: eventChatPollInterval(Number.POSITIVE_INFINITY),
  pollProblem: null,
  pollWaitUntil: null,
  busyUntil: null,
  sendingFast: false,
  offline: false,
  sessionExpired: false,
};

export class ChatFeed {
  private snap: ChatFeedSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly timers: ChatFeedTimers;
  /** Bumped by a reload and by dispose: answers to requests made before it are dropped. */
  private generation = 0;
  private polling: Promise<void> | null = null;
  private readonly sending = new Set<string>();
  /** Messages this host hid here: a poll's removals list them too, but they stay on the host's screen. */
  private readonly keptHidden = new Set<string>();
  private lastArrival = 0;
  private busyTimer: unknown = null;
  private disposed = false;

  constructor(private readonly options: ChatFeedOptions) {
    this.timers = options.timers ?? defaultTimers;
    this.snap = { ...EMPTY_CHAT_FEED_SNAPSHOT, offline: options.isOnline ? !options.isOnline() : false };
  }

  // The store (React's useSyncExternalStore, or any subscriber).

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ChatFeedSnapshot => this.snap;

  private set(patch: Partial<ChatFeedSnapshot>) {
    if (this.disposed) return;
    this.snap = { ...this.snap, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  private now() {
    return this.timers.now();
  }

  private interval(): number {
    const normal = eventChatPollInterval(this.now() - this.lastArrival);
    const wait = this.snap.pollWaitUntil === null ? 0 : this.snap.pollWaitUntil - this.now();
    return Math.max(normal, wait);
  }

  /** The newest message number on screen (0 for none). */
  private newestSeq(): number {
    return Math.max(this.snap.nextAfter ?? 0, this.snap.messages.at(-1)?.seq ?? 0);
  }

  /** Stops everything: timers cleared, answers still on their way dropped, nothing more said. */
  dispose() {
    this.generation += 1;
    if (this.busyTimer !== null) this.timers.clearTimeout(this.busyTimer);
    this.busyTimer = null;
    this.disposed = true;
    this.listeners.clear();
  }

  // Reading.

  /** The newest page, replacing what's shown (your unsent messages stay). Throws the API's error as it came. */
  async load(): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    const page = await this.options.api.getMessages({});
    if (generation !== this.generation || this.disposed) return;
    this.showNewest(page, false);
  }

  private showNewest(page: EventChatMessagePage, reload: boolean) {
    const before = new Set(this.snap.messages.map((m) => m.messageId));
    const items = page.items;
    const last = items.at(-1);
    this.lastArrival = last ? Date.parse(last.sentAt) : 0;
    this.set({
      loaded: true,
      messages: items,
      pending: dropEchoed(this.snap.pending, items),
      hasEarlier: page.hasMore,
      nextAfter: page.nextAfter ?? last?.seq ?? this.snap.nextAfter,
      serverTime: page.serverTime,
      pollProblem: null,
      pollWaitUntil: null,
    });
    this.set({ pollDelay: this.interval() });
    if (reload) {
      const added = items.filter((m) => !before.has(m.messageId));
      this.options.onArrived?.(added, { reload: true });
    }
  }

  /**
   * Checks for newer messages and removals. Never overlaps: while one runs, a call shares it. Does nothing before the
   * first page, with the session gone, or while a 429's wait lasts. Never throws.
   */
  poll(): Promise<void> {
    if (!this.snap.loaded || this.disposed || this.snap.sessionExpired) return Promise.resolve();
    if (this.polling) return this.polling;
    if (this.snap.pollWaitUntil !== null && this.now() < this.snap.pollWaitUntil) return Promise.resolve();
    const run = this.runPoll().finally(() => {
      if (this.polling === run) this.polling = null;
    });
    this.polling = run;
    return run;
  }

  /** Loads the newest page again (reload: true, since_out_of_range). Shares the poll's slot. Never throws. */
  reload(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.polling) return this.polling.then(() => this.reload());
    const run = this.runReload().finally(() => {
      if (this.polling === run) this.polling = null;
    });
    this.polling = run;
    return run;
  }

  private async runPoll(): Promise<void> {
    const generation = this.generation;
    const since = this.snap.serverTime;
    let after = this.snap.nextAfter;
    let serverTime = since;
    const fresh: EventChatMessage[] = [];
    const removed: string[] = [];
    try {
      for (let i = 0; i < MAX_POLL_PAGES; i++) {
        const page = await this.options.api.getMessages({ after, since });
        if (generation !== this.generation) return;
        if (page.reload) return await this.runReload();
        fresh.push(...page.items);
        removed.push(...page.removedSince);
        after = page.nextAfter ?? page.items.at(-1)?.seq ?? after;
        serverTime = page.serverTime;
        if (!page.hasMore) break;
      }
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = this.options.classify(error);
      if (failure.kind === "since_out_of_range") return await this.runReload();
      this.pollFailed(failure);
      return;
    }
    this.applyPoll(fresh, removed, after, serverTime);
  }

  private async runReload(): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    let page: EventChatMessagePage;
    try {
      page = await this.options.api.getMessages({});
    } catch (error) {
      if (generation !== this.generation) return;
      this.pollFailed(this.options.classify(error));
      return;
    }
    if (generation !== this.generation || this.disposed) return;
    this.showNewest(page, true);
  }

  private pollFailed(failure: ChatFailure) {
    switch (failure.kind) {
      case "gone":
        this.options.onGone?.();
        return;
      case "session":
        this.expire();
        return;
      case "busy":
      case "rate_limited": {
        const until = this.now() + (failure.retryAfterMs ?? RATE_LIMIT_WAIT_MS);
        if (this.snap.pollProblem !== "rate_limited") this.options.announce?.(CHAT_FEED_WORDS.rateLimited);
        this.set({ pollProblem: "rate_limited", pollWaitUntil: until });
        this.set({ pollDelay: this.interval() });
        return;
      }
      case "offline":
        this.goOffline();
        this.set({ pollProblem: "offline" });
        return;
      default:
        if (this.snap.pollProblem !== "unreachable") this.options.announce?.(CHAT_FEED_WORDS.unreachable);
        this.set({ pollProblem: "unreachable" });
    }
  }

  private applyPoll(fresh: EventChatMessage[], removed: string[], nextAfter: number | undefined, serverTime: string | undefined) {
    const gone = new Set(removed.filter((id) => !this.keptHidden.has(id)));
    const known = new Set(this.snap.messages.map((m) => m.messageId));
    const added: EventChatMessage[] = [];
    for (const m of fresh) {
      if (known.has(m.messageId) || gone.has(m.messageId)) continue;
      known.add(m.messageId);
      added.push(m);
    }
    if (added.some((m) => !m.fromYou)) this.lastArrival = this.now();
    this.set({
      messages: mergeMessages(this.snap.messages, fresh).filter((m) => !gone.has(m.messageId)),
      pending: dropEchoed(this.snap.pending, added),
      nextAfter,
      serverTime,
      pollProblem: null,
      pollWaitUntil: null,
    });
    this.set({ pollDelay: this.interval() });
    this.options.onArrived?.(added, { reload: false });
  }

  /**
   * The 50 before the first shown. `added`: the ones that weren't shown; null when a reload overtook it. Throws the
   * API's error as it came (the caller says it).
   */
  async loadEarlier(): Promise<{ added: EventChatMessage[]; hasEarlier: boolean } | null> {
    const first = this.snap.messages[0]?.seq;
    if (first === undefined) return { added: [], hasEarlier: false };
    const generation = this.generation;
    const page = await this.options.api.getMessages({ before: first });
    if (generation !== this.generation || this.disposed) return null;
    const known = new Set(this.snap.messages.map((m) => m.messageId));
    const added = page.items.filter((m) => !known.has(m.messageId));
    this.set({ messages: mergeMessages(this.snap.messages, page.items), hasEarlier: page.hasMore });
    return { added, hasEarlier: page.hasMore };
  }

  // Sending.

  /** Shows `body` (already checked and normalised) at once and sends it when it can. */
  send(body: string): PendingMessage {
    const status: PendingMessage["status"] = this.snap.offline
      ? "offline"
      : this.snap.sessionExpired
        ? "session"
        : this.snap.busyUntil !== null
          ? "waiting"
          : "sending";
    const pending: PendingMessage = {
      clientId: this.options.newId(),
      body,
      createdAt: new Date(this.now()).toISOString(),
      status,
      afterSeq: this.newestSeq(),
    };
    this.set({ pending: [...this.snap.pending, pending] });
    if (status === "sending") void this.deliver(pending.clientId);
    return pending;
  }

  /** Sends a failed (or waiting) message again, with its own clientId. */
  retry(clientId: string) {
    void this.deliver(clientId);
  }

  /** Drops an unsent message. */
  discard(clientId: string) {
    this.set({ pending: this.snap.pending.filter((p) => p.clientId !== clientId) });
  }

  /** Takes an unsent message out to edit it: its text. */
  take(clientId: string): string | null {
    const found = this.snap.pending.find((p) => p.clientId === clientId);
    if (!found) return null;
    this.discard(clientId);
    return found.body;
  }

  /** The device's connection changed: back online, waiting messages go. */
  setOnline(online: boolean) {
    if (!online) {
      this.goOffline();
      return;
    }
    if (!this.snap.offline) return;
    this.set({ offline: false, pollProblem: this.snap.pollProblem === "offline" ? null : this.snap.pollProblem });
    for (const p of this.snap.pending) if (p.status === "offline") void this.deliver(p.clientId);
  }

  /** Signed in again after a 401: polling goes on and the messages that waited are sent. */
  signedIn() {
    if (!this.snap.sessionExpired) return;
    this.set({ sessionExpired: false });
    for (const p of this.snap.pending) if (p.status === "session") void this.deliver(p.clientId);
  }

  private goOffline() {
    if (this.snap.offline) return;
    this.options.announce?.(CHAT_FEED_WORDS.offline);
    this.set({ offline: true });
  }

  private expire() {
    if (this.snap.sessionExpired) return;
    this.set({ sessionExpired: true });
    this.options.onSessionExpired?.();
  }

  private patchPending(clientId: string, patch: Partial<PendingMessage>) {
    this.set({ pending: this.snap.pending.map((p) => (p.clientId === clientId ? { ...p, ...patch } : p)) });
  }

  private async deliver(clientId: string) {
    const pending = this.snap.pending.find((p) => p.clientId === clientId);
    // Never two sends of one message at once (a double tap on Try again).
    if (!pending || this.sending.has(clientId) || this.disposed) return;
    this.sending.add(clientId);
    this.patchPending(clientId, { status: "sending", error: undefined });
    try {
      const message = await this.options.api.send({ body: pending.body, clientId });
      if (this.disposed) return;
      this.lastArrival = this.now();
      this.set({
        pending: this.snap.pending.filter((p) => p.clientId !== clientId),
        messages: mergeMessages(this.snap.messages, [message]),
        sendingFast: false,
      });
      this.set({ pollDelay: this.interval() });
      this.options.onSent?.(message, pending);
    } catch (error) {
      if (this.disposed) return;
      this.sendFailed(pending, this.options.classify(error));
    } finally {
      this.sending.delete(clientId);
    }
  }

  private sendFailed(pending: PendingMessage, failure: ChatFailure) {
    const { clientId } = pending;
    // Its bubble went meanwhile (its copy arrived in a poll, or it was deleted): nothing to show.
    if (!this.snap.pending.some((p) => p.clientId === clientId)) return;
    const notSent = (patch: Partial<PendingMessage>) => {
      this.patchPending(clientId, patch);
      this.options.alert?.(CHAT_FEED_WORDS.notSent);
      this.options.onSendFailed?.(pending);
    };
    switch (failure.kind) {
      case "offline":
        this.goOffline();
        this.patchPending(clientId, { status: "offline" });
        return;
      case "session":
        this.patchPending(clientId, { status: "session" });
        this.expire();
        return;
      case "busy": {
        this.patchPending(clientId, { status: "waiting" });
        if (this.snap.busyUntil === null) {
          const wait = failure.retryAfterMs ?? BUSY_WAIT_MS;
          this.options.announce?.(CHAT_FEED_WORDS.busy(Math.ceil(wait / 1000)));
          this.set({ busyUntil: this.now() + wait });
          this.busyTimer = this.timers.setTimeout(() => this.busyOver(), wait);
        }
        return;
      }
      case "rate_limited":
        this.set({ sendingFast: true });
        return notSent({ status: "failed" });
      case "invalid":
        return notSent({ status: "refused", error: failure.message });
      case "gone":
        this.patchPending(clientId, { status: "failed" });
        this.options.onGone?.();
        return;
      case "forbidden":
      case "conflict":
        this.patchPending(clientId, { status: "failed" });
        this.options.onSendRefused?.(failure, pending);
        return;
      default:
        return notSent({ status: "failed" });
    }
  }

  private busyOver() {
    this.busyTimer = null;
    this.set({ busyUntil: null });
    for (const p of this.snap.pending) if (p.status === "waiting") void this.deliver(p.clientId);
  }

  // The host's and the member's own changes, made here.

  /** Puts in (or replaces) a message the API has just answered with. */
  upsert(message: EventChatMessage) {
    this.set({ messages: mergeMessages(this.snap.messages, [message]) });
  }

  /** Takes messages off the screen (deleted, or a blocked member's). */
  remove(predicate: (message: EventChatMessage) => boolean) {
    this.set({ messages: this.snap.messages.filter((m) => !predicate(m)) });
  }

  /** This host hid it here: it stays on their screen, marked, whatever polls say. */
  keepHidden(message: EventChatMessage) {
    this.keptHidden.add(message.messageId);
    this.upsert({ ...message, hidden: true });
  }

  /** Shown again: an ordinary message (and a later removal of it is dropped as any other). */
  unhidden(message: EventChatMessage) {
    this.keptHidden.delete(message.messageId);
    this.upsert({ ...message, hidden: undefined });
  }

  /** Whether this host hid it here. */
  hidHere(messageId: string): boolean {
    return this.keptHidden.has(messageId);
  }
}

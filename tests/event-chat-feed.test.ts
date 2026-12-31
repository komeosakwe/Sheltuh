import { describe, expect, it, vi } from "vitest";
import type { EventChatMessage, EventChatMessagePage } from "@/lib/api/types";
import {
  ArrivalAnnouncer,
  CHAT_FEED_WORDS,
  ChatFeed,
  dropEchoed,
  type ChatFailure,
  type ChatFeedApi,
  type ChatFeedOptions,
  type ChatFeedTimers,
} from "@/lib/event-chat-feed";
import { EVENT_CHAT_POLL_MS } from "@/lib/event-chat-rules";
import type { PendingMessage } from "@/lib/event-chat-view";

const START = Date.parse("2026-11-14T10:00:00.000Z");

/** A clock and timers the test moves by hand. */
function manualTimers() {
  let now = START;
  let next = 1;
  const queue = new Map<number, { at: number; run: () => void }>();
  const timers: ChatFeedTimers = {
    now: () => now,
    setTimeout: (run, ms) => {
      const id = next++;
      queue.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout: (handle) => {
      queue.delete(handle as number);
    },
  };
  async function advance(ms: number) {
    const until = now + ms;
    for (;;) {
      const due = [...queue.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      queue.delete(due[0]);
      now = due[1].at;
      due[1].run();
      await flush();
    }
    now = until;
    await flush();
  }
  return { timers, advance };
}

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const MIA = { chatMemberId: "mia", displayName: "Mia T.", isHost: false };
const ME = { chatMemberId: "me", displayName: "Sam", isHost: false };

function msg(seq: number, { sender = MIA, body = `Message ${seq}`, fromYou = false, at = START - 60_000 } = {}): EventChatMessage {
  return { messageId: `m${seq}`, seq, body, sentAt: new Date(at).toISOString(), sender, fromYou };
}

function page(items: EventChatMessage[], extra: Partial<EventChatMessagePage> = {}): EventChatMessagePage {
  return { items, nextAfter: items.at(-1)?.seq, hasMore: false, removedSince: [], serverTime: new Date(START).toISOString(), ...extra };
}

/** An ApiError-like failure, read by the test's classify. */
class Fail extends Error {
  constructor(readonly failure: ChatFailure) {
    super(failure.kind);
  }
}

function setup(options: Partial<ChatFeedOptions> = {}) {
  const { timers, advance } = manualTimers();
  const getMessages = vi.fn<ChatFeedApi["getMessages"]>();
  const send = vi.fn<ChatFeedApi["send"]>();
  const announce = vi.fn<(text: string) => void>();
  const alert = vi.fn<(text: string) => void>();
  let ids = 0;
  const feed = new ChatFeed({
    api: { getMessages, send },
    classify: (err) => (err instanceof Fail ? err.failure : { kind: "other" }),
    newId: () => `c${++ids}`,
    timers,
    announce,
    alert,
    ...options,
  });
  return { feed, getMessages, send, announce, alert, advance };
}

async function loaded(items: EventChatMessage[] = [msg(1), msg(2)], extra: Partial<ChatFeedOptions> = {}) {
  const s = setup(extra);
  s.getMessages.mockResolvedValueOnce(page(items));
  await s.feed.load();
  return s;
}

const ids = (messages: readonly EventChatMessage[]) => messages.map((m) => m.messageId);

describe("the chat feed: loading and polling", () => {
  it("loads the newest page, then polls with after (nextAfter) and since (serverTime)", async () => {
    const { feed, getMessages } = await loaded();
    expect(getMessages).toHaveBeenLastCalledWith({});
    expect(feed.getSnapshot()).toMatchObject({ loaded: true, nextAfter: 2, hasEarlier: false });
    getMessages.mockResolvedValueOnce(page([msg(3)], { serverTime: "2026-11-14T10:00:08.000Z" }));
    await feed.poll();
    expect(getMessages).toHaveBeenLastCalledWith({ after: 2, since: "2026-11-14T10:00:00.000Z" });
    expect(ids(feed.getSnapshot().messages)).toEqual(["m1", "m2", "m3"]);
    expect(feed.getSnapshot()).toMatchObject({ nextAfter: 3, serverTime: "2026-11-14T10:00:08.000Z" });
  });

  it("follows hasMore, at most 3 pages a poll", async () => {
    const { feed, getMessages } = await loaded();
    getMessages
      .mockResolvedValueOnce(page([msg(3)], { hasMore: true }))
      .mockResolvedValueOnce(page([msg(4)], { hasMore: true }))
      .mockResolvedValueOnce(page([msg(5)], { hasMore: true }));
    await feed.poll();
    expect(getMessages.mock.calls.slice(1).map(([p]) => p.after)).toEqual([2, 3, 4]);
    expect(ids(feed.getSnapshot().messages)).toEqual(["m1", "m2", "m3", "m4", "m5"]);
  });

  it("polls at the busy pace after new messages, then slower", async () => {
    const { feed, getMessages, advance } = await loaded([msg(1, { at: START - 10 * 60_000 })]);
    expect(feed.getSnapshot().pollDelay).toBe(EVENT_CHAT_POLL_MS.idle);
    getMessages.mockResolvedValueOnce(page([msg(2)]));
    await feed.poll();
    expect(feed.getSnapshot().pollDelay).toBe(EVENT_CHAT_POLL_MS.active);
    await advance(2 * 60_000);
    getMessages.mockResolvedValueOnce(page([]));
    await feed.poll();
    expect(feed.getSnapshot().pollDelay).toBe(EVENT_CHAT_POLL_MS.quiet);
  });

  it("never runs two polls at once: a second call shares the first", async () => {
    const { feed, getMessages } = await loaded();
    const slow = deferred<EventChatMessagePage>();
    getMessages.mockReturnValueOnce(slow.promise);
    const first = feed.poll();
    const second = feed.poll();
    expect(second).toBe(first);
    slow.resolve(page([msg(3)]));
    await first;
    expect(getMessages).toHaveBeenCalledTimes(2);
  });

  it("drops what the poll says was removed", async () => {
    const { feed, getMessages } = await loaded();
    getMessages.mockResolvedValueOnce(page([msg(3)], { removedSince: ["m1", "m3"] }));
    await feed.poll();
    expect(ids(feed.getSnapshot().messages)).toEqual(["m2"]);
  });

  it("keeps a message this host hid here, marked, whatever polls say; once unhidden, a removal drops it", async () => {
    const { feed, getMessages } = await loaded();
    feed.keepHidden({ ...msg(1), hidden: true });
    getMessages.mockResolvedValueOnce(page([], { removedSince: ["m1"] }));
    await feed.poll();
    expect(feed.getSnapshot().messages[0]).toMatchObject({ messageId: "m1", hidden: true });
    expect(feed.hidHere("m1")).toBe(true);
    feed.unhidden(msg(1));
    expect(feed.getSnapshot().messages[0].hidden).toBeUndefined();
    getMessages.mockResolvedValueOnce(page([], { removedSince: ["m1"] }));
    await feed.poll();
    expect(ids(feed.getSnapshot().messages)).toEqual(["m2"]);
  });

  it("tells the owner what arrived", async () => {
    const onArrived = vi.fn();
    const { feed, getMessages } = await loaded(undefined, { onArrived });
    getMessages.mockResolvedValueOnce(page([msg(2), msg(3)]));
    await feed.poll();
    expect(onArrived).toHaveBeenLastCalledWith([msg(3)], { reload: false });
  });
});

describe("the chat feed: starting again", () => {
  it("reload: true loads the newest page again, replacing what's shown, and keeps unsent messages", async () => {
    const { feed, getMessages, send } = await loaded();
    send.mockReturnValueOnce(new Promise(() => undefined));
    feed.send("Still mine");
    getMessages.mockResolvedValueOnce(page([], { reload: true })).mockResolvedValueOnce(page([msg(40), msg(41)], { hasMore: true }));
    await feed.poll();
    expect(getMessages).toHaveBeenLastCalledWith({});
    expect(ids(feed.getSnapshot().messages)).toEqual(["m40", "m41"]);
    expect(feed.getSnapshot()).toMatchObject({ hasEarlier: true, nextAfter: 41 });
    expect(feed.getSnapshot().pending.map((p) => p.body)).toEqual(["Still mine"]);
  });

  it("a 400 since_out_of_range loads the newest page again, without after or since", async () => {
    const { feed, getMessages } = await loaded();
    getMessages.mockRejectedValueOnce(new Fail({ kind: "since_out_of_range" })).mockResolvedValueOnce(page([msg(7)]));
    await feed.poll();
    expect(getMessages).toHaveBeenLastCalledWith({});
    expect(ids(feed.getSnapshot().messages)).toEqual(["m7"]);
    expect(feed.getSnapshot().pollProblem).toBeNull();
  });

  it("drops a poll's answer that lands after a reload started", async () => {
    const { feed, getMessages } = await loaded();
    const late = deferred<EventChatMessagePage>();
    getMessages.mockReturnValueOnce(late.promise);
    const poll = feed.poll();
    getMessages.mockResolvedValueOnce(page([msg(9)]));
    await feed.load();
    late.resolve(page([msg(3)], { removedSince: ["m9"] }));
    await poll;
    expect(ids(feed.getSnapshot().messages)).toEqual(["m9"]);
  });
});

describe("the chat feed: problems", () => {
  it("can't reach Sheltüh: said once, cleared when a poll works", async () => {
    const { feed, getMessages, announce } = await loaded();
    getMessages.mockRejectedValueOnce(new Fail({ kind: "unreachable" })).mockRejectedValueOnce(new Fail({ kind: "unreachable" }));
    await feed.poll();
    await feed.poll();
    expect(announce.mock.calls.filter(([t]) => t === CHAT_FEED_WORDS.unreachable)).toHaveLength(1);
    expect(feed.getSnapshot().pollProblem).toBe("unreachable");
    getMessages.mockResolvedValueOnce(page([]));
    await feed.poll();
    expect(feed.getSnapshot().pollProblem).toBeNull();
  });

  it("a poll's 429 says Too many requests and waits out its Retry-After", async () => {
    const { feed, getMessages, announce, advance } = await loaded();
    getMessages.mockRejectedValueOnce(new Fail({ kind: "rate_limited", retryAfterMs: 30_000 }));
    await feed.poll();
    expect(announce).toHaveBeenCalledWith(CHAT_FEED_WORDS.rateLimited);
    expect(feed.getSnapshot()).toMatchObject({ pollProblem: "rate_limited" });
    expect(feed.getSnapshot().pollDelay).toBeGreaterThanOrEqual(30_000);
    await feed.poll();
    expect(getMessages).toHaveBeenCalledTimes(2);
    await advance(30_000);
    getMessages.mockResolvedValueOnce(page([]));
    await feed.poll();
    expect(getMessages).toHaveBeenCalledTimes(3);
    expect(feed.getSnapshot().pollProblem).toBeNull();
  });

  it("a 404 is onGone (read the state again)", async () => {
    const onGone = vi.fn();
    const { feed, getMessages } = await loaded(undefined, { onGone });
    getMessages.mockRejectedValueOnce(new Fail({ kind: "gone" }));
    await feed.poll();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it("a 401 stops polling and queues sends until signed in again", async () => {
    const onSessionExpired = vi.fn();
    const { feed, getMessages, send } = await loaded(undefined, { onSessionExpired });
    send.mockRejectedValueOnce(new Fail({ kind: "session" }));
    feed.send("Hello");
    await flush();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(feed.getSnapshot()).toMatchObject({ sessionExpired: true });
    expect(feed.getSnapshot().pending[0]).toMatchObject({ status: "session", clientId: "c1" });
    feed.send("And this");
    expect(feed.getSnapshot().pending[1]).toMatchObject({ status: "session" });
    await feed.poll();
    expect(getMessages).toHaveBeenCalledTimes(1);
    send.mockImplementation(async ({ body, clientId }) => msg(clientId === "c1" ? 3 : 4, { sender: ME, body, fromYou: true }));
    feed.signedIn();
    await flush();
    expect(send.mock.calls.slice(1).map(([input]) => input.clientId)).toEqual(["c1", "c2"]);
    expect(feed.getSnapshot().pending).toEqual([]);
  });

  it("offline: sends wait for the connection, and it's said once", async () => {
    const { feed, send, announce } = await loaded();
    feed.setOnline(false);
    feed.setOnline(false);
    expect(announce.mock.calls.filter(([t]) => t === CHAT_FEED_WORDS.offline)).toHaveLength(1);
    feed.send("Later");
    expect(feed.getSnapshot().pending[0].status).toBe("offline");
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(msg(3, { sender: ME, body: "Later", fromYou: true }));
    feed.setOnline(true);
    await flush();
    expect(send).toHaveBeenCalledWith({ body: "Later", clientId: "c1" });
  });
});

describe("the chat feed: sending", () => {
  it("shows the message at once, then swaps in the server's copy", async () => {
    const onSent = vi.fn();
    const { feed, send } = await loaded(undefined, { onSent });
    const sent = deferred<EventChatMessage>();
    send.mockReturnValueOnce(sent.promise);
    const pending = feed.send("Hi all");
    expect(pending).toMatchObject({ clientId: "c1", status: "sending", afterSeq: 2 });
    expect(feed.getSnapshot().pending).toHaveLength(1);
    sent.resolve(msg(3, { sender: ME, body: "Hi all", fromYou: true }));
    await flush();
    expect(feed.getSnapshot().pending).toEqual([]);
    expect(ids(feed.getSnapshot().messages)).toEqual(["m1", "m2", "m3"]);
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it("a retry reuses the clientId, and a double tap sends once", async () => {
    const { feed, send, alert } = await loaded();
    send.mockRejectedValueOnce(new Fail({ kind: "unreachable" }));
    feed.send("Hello");
    await flush();
    expect(feed.getSnapshot().pending[0].status).toBe("failed");
    expect(alert).toHaveBeenCalledWith(CHAT_FEED_WORDS.notSent);
    const again = deferred<EventChatMessage>();
    send.mockReturnValueOnce(again.promise);
    feed.retry("c1");
    feed.retry("c1");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(([input]) => input.clientId)).toEqual(["c1", "c1"]);
    again.resolve(msg(3, { sender: ME, body: "Hello", fromYou: true }));
    await flush();
    expect(ids(feed.getSnapshot().messages)).toEqual(["m1", "m2", "m3"]);
  });

  it("a refused message keeps the API's sentence", async () => {
    const { feed, send } = await loaded();
    send.mockRejectedValueOnce(new Fail({ kind: "invalid", message: "Only the host can post links in this chat." }));
    feed.send("https://x.example");
    await flush();
    expect(feed.getSnapshot().pending[0]).toMatchObject({ status: "refused", error: "Only the host can post links in this chat." });
    expect(feed.take("c1")).toBe("https://x.example");
    expect(feed.getSnapshot().pending).toEqual([]);
  });

  it("a 403 or 409 is the owner's to explain (onSendRefused), not said here", async () => {
    const onSendRefused = vi.fn();
    const { feed, send, alert } = await loaded(undefined, { onSendRefused });
    send.mockRejectedValueOnce(new Fail({ kind: "forbidden", code: "muted", message: "Paused", mutedUntil: "2026-11-14T11:00:00.000Z" }));
    feed.send("Hey");
    await flush();
    expect(onSendRefused).toHaveBeenCalledWith(expect.objectContaining({ kind: "forbidden", code: "muted" }), expect.objectContaining({ clientId: "c1" }));
    expect(alert).not.toHaveBeenCalled();
    expect(feed.getSnapshot().pending[0].status).toBe("failed");
  });

  it("a busy room waits out its Retry-After, says so once, then sends everything waiting by itself", async () => {
    const { feed, send, announce, advance } = await loaded();
    send.mockRejectedValueOnce(new Fail({ kind: "busy", retryAfterMs: 20_000 }));
    feed.send("One");
    await flush();
    feed.send("Two");
    expect(feed.getSnapshot().pending.map((p) => p.status)).toEqual(["waiting", "waiting"]);
    expect(announce).toHaveBeenCalledWith(CHAT_FEED_WORDS.busy(20));
    expect(feed.getSnapshot().busyUntil).toBe(START + 20_000);
    send.mockImplementation(async ({ body, clientId }) => msg(clientId === "c1" ? 3 : 4, { sender: ME, body, fromYou: true }));
    await advance(19_000);
    expect(send).toHaveBeenCalledTimes(1);
    await advance(1_000);
    expect(send.mock.calls.slice(1).map(([input]) => input.clientId)).toEqual(["c1", "c2"]);
    expect(feed.getSnapshot()).toMatchObject({ busyUntil: null, pending: [] });
  });

  it("a send's own 429 (not busy) says Not sent and You're sending fast", async () => {
    const { feed, send } = await loaded();
    send.mockRejectedValueOnce(new Fail({ kind: "rate_limited", retryAfterMs: 60_000 }));
    feed.send("Again");
    await flush();
    expect(feed.getSnapshot()).toMatchObject({ sendingFast: true });
    expect(feed.getSnapshot().pending[0].status).toBe("failed");
  });
});

describe("the chat feed: your message arriving in a poll before its send answers", () => {
  it("takes the bubble's place, and the send's answer doesn't show it twice", async () => {
    const { feed, getMessages, send } = await loaded();
    const sent = deferred<EventChatMessage>();
    send.mockReturnValueOnce(sent.promise);
    feed.send("On my way");
    const copy = msg(3, { sender: ME, body: "On my way", fromYou: true, at: START + 500 });
    getMessages.mockResolvedValueOnce(page([copy]));
    await feed.poll();
    expect(feed.getSnapshot().pending).toEqual([]);
    expect(ids(feed.getSnapshot().messages)).toEqual(["m1", "m2", "m3"]);
    sent.resolve(copy);
    await flush();
    expect(ids(feed.getSnapshot().messages)).toEqual(["m1", "m2", "m3"]);
    expect(feed.getSnapshot().pending).toEqual([]);
  });

  it("only for the same text, saved after the bubble was made, one bubble per message", async () => {
    const { feed, getMessages, send } = await loaded();
    send.mockReturnValue(new Promise(() => undefined));
    feed.send("Same");
    feed.send("Same");
    feed.send("Other");
    getMessages.mockResolvedValueOnce(page([msg(3, { sender: ME, body: "Same", fromYou: true, at: START })]));
    await feed.poll();
    expect(feed.getSnapshot().pending.map((p) => [p.clientId, p.body])).toEqual([
      ["c2", "Same"],
      ["c3", "Other"],
    ]);
    // Someone else's identical words never take your bubble.
    getMessages.mockResolvedValueOnce(page([msg(4, { body: "Other", at: START })]));
    await feed.poll();
    expect(feed.getSnapshot().pending.map((p) => p.clientId)).toEqual(["c2", "c3"]);
  });

  it("dropEchoed: not a message saved before the bubble (its seq), nor one far earlier than it, nor a refused bubble", () => {
    const bubble = (over: Partial<PendingMessage>): PendingMessage => ({
      clientId: "c1",
      body: "Hi",
      createdAt: new Date(START).toISOString(),
      status: "sending",
      afterSeq: 5,
      ...over,
    });
    const mine = (seq: number, at = START) => msg(seq, { sender: ME, body: "Hi", fromYou: true, at });
    expect(dropEchoed([bubble({})], [mine(5)])).toHaveLength(1);
    expect(dropEchoed([bubble({})], [mine(6, START - 10 * 60_000)])).toHaveLength(1);
    expect(dropEchoed([bubble({ status: "refused" })], [mine(6)])).toHaveLength(1);
    expect(dropEchoed([bubble({})], [mine(6)])).toHaveLength(0);
    expect(dropEchoed([bubble({ status: "failed" })], [mine(6)])).toHaveLength(0);
  });
});

describe("ArrivalAnnouncer", () => {
  it("names senders at most once every 10 s, saying the ones in between together", async () => {
    const { timers, advance } = manualTimers();
    const say = vi.fn();
    const announcer = new ArrivalAnnouncer(say, timers);
    announcer.queue([{ displayName: "Mia T.", isHost: false }]);
    expect(say).toHaveBeenLastCalledWith("New message from Mia T.");
    announcer.queue([{ displayName: "Jo", isHost: false }]);
    announcer.queue([{ displayName: "Here & Now", isHost: true }]);
    expect(say).toHaveBeenCalledTimes(1);
    await advance(10_000);
    expect(say).toHaveBeenLastCalledWith("2 new messages.");
    announcer.dispose();
  });
});

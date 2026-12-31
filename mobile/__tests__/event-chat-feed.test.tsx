import { act, renderHook } from "@testing-library/react-native";
import { AccessibilityInfo, AppState, type AppStateStatus } from "react-native";
import { ApiError, type RequestOptions } from "~/api/client";
import { ChatFeedEngine } from "~/fan/chat/chat-feed";
import { useEventChat } from "~/fan/chat/useEventChat";
import type { EventChatMessage, EventChatMessagePage } from "~/shared";
import { eventId, fakeApi } from "./fan-fixtures";

const EVENT = eventId(1);
const NOW = Date.parse("2026-11-14T09:00:00.000Z");

function message(seq: number, overrides: Partial<EventChatMessage> = {}): EventChatMessage {
  return {
    messageId: eventId(1000 + seq),
    seq,
    body: `Message ${seq}`,
    sentAt: new Date(NOW - 10_000).toISOString(),
    sender: { chatMemberId: eventId(500), displayName: "Mia T.", isHost: false },
    fromYou: false,
    ...overrides,
  };
}

function page(items: EventChatMessage[], extra: Partial<EventChatMessagePage> = {}): EventChatMessagePage {
  const last = items[items.length - 1];
  return { items, ...(last ? { nextAfter: last.seq } : {}), hasMore: false, removedSince: [], serverTime: new Date(Date.now()).toISOString(), ...extra };
}

type Answer = (path: string, options: RequestOptions) => unknown;
/** A chat API whose polls answer from `polls` in turn (then empty pages), and whose sends answer `onSend`. */
function chatApi({ first = page([message(1)]), polls = [] as Answer[], onSend }: { first?: EventChatMessagePage; polls?: Answer[]; onSend?: Answer } = {}) {
  let read = 0;
  return fakeApi((path, options) => {
    if (path.endsWith("/chat/messages") && !options.method) return first;
    if (path.includes("/chat/messages?") && !options.method) {
      const answer = polls[read++];
      return answer ? answer(path, options) : page([]);
    }
    if (path.endsWith("/chat/messages") && options.method === "POST") {
      if (!onSend) throw new Error("no send expected");
      return onSend(path, options);
    }
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  });
}

const polls = (api: ReturnType<typeof fakeApi>) => api.calls.filter((call) => call.path.includes("/chat/messages?")).map((call) => call.path.split("?")[1]);
const sends = (api: ReturnType<typeof fakeApi>) => api.calls.filter((call) => call.options.method === "POST").map((call) => call.options.body);

let ids = 0;
const newId = () => `00000000-0000-4000-8000-c1${String(++ids).padStart(10, "0")}`;

async function ready(engine: ChatFeedEngine) {
  engine.load();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
}
const wait = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
/** Moves the clock on a second at a time until the next poll is made. */
async function untilPoll(api: ReturnType<typeof fakeApi>) {
  const before = polls(api).length;
  for (let second = 0; second < 30 && polls(api).length === before; second++) await wait(1_000);
}

beforeEach(() => {
  ids = 0;
  jest.useFakeTimers({ now: NOW });
  jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("the chat's polling", () => {
  it("reads the newest page, then polls after it at 3 s while messages arrive, 8 s when quiet and 15 s when idle", async () => {
    const api = chatApi({ polls: [() => page([message(2)], { serverTime: "2026-11-14T09:00:03.000Z" })] });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    expect(engine.getState().items.map((m) => m.seq)).toEqual([1]);
    engine.setRunning(true);
    await wait(2_999);
    expect(polls(api)).toEqual([]);
    await wait(1);
    expect(polls(api)).toEqual([`after=1&since=${encodeURIComponent(new Date(NOW).toISOString())}`]);
    expect(engine.getState().items.map((m) => m.seq)).toEqual([1, 2]);
    // Something just arrived: 3 s again, carrying the new cursor.
    await wait(3_000);
    expect(polls(api)[1]).toBe(`after=2&since=${encodeURIComponent("2026-11-14T09:00:03.000Z")}`);
    // Nothing for a minute: 8 s apart.
    await wait(60_000);
    await untilPoll(api);
    const quiet = polls(api).length;
    await wait(7_000);
    expect(polls(api).length).toBe(quiet);
    await wait(1_000);
    expect(polls(api).length).toBe(quiet + 1);
    // Nothing for 5 minutes: 15 s apart.
    await wait(5 * 60_000);
    await untilPoll(api);
    const idle = polls(api).length;
    await wait(14_999);
    expect(polls(api).length).toBe(idle);
    await wait(1);
    expect(polls(api).length).toBe(idle + 1);
    engine.dispose();
  });

  it("stops while paused, and polls at once when it's back", async () => {
    const api = chatApi();
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.setRunning(true);
    await wait(3_000);
    expect(polls(api)).toHaveLength(1);
    engine.setRunning(false);
    await wait(60_000);
    expect(polls(api)).toHaveLength(1);
    engine.setRunning(true);
    await wait(0);
    expect(polls(api)).toHaveLength(2);
    engine.dispose();
  });

  it("polls again straight away when there's more, and drops what was hidden or deleted", async () => {
    const api = chatApi({
      first: page([message(1), message(2)]),
      polls: [() => page([message(3)], { hasMore: true, removedSince: [message(1).messageId] }), () => page([message(4)])],
    });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.setRunning(true);
    await wait(3_000);
    await wait(10);
    expect(polls(api)).toHaveLength(2);
    expect(engine.getState().items.map((m) => m.seq)).toEqual([2, 3, 4]);
    engine.dispose();
  });

  it("keeps a message the host hid when a poll lists it as removed", async () => {
    const hidden = { ...message(1), hidden: true as const };
    const api = chatApi({ polls: [() => page([], { removedSince: [hidden.messageId] })] });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.replace(hidden);
    engine.setRunning(true);
    await wait(3_000);
    expect(engine.getState().items).toEqual([hidden]);
    engine.dispose();
  });

  it("tells the screen what arrived from others, not its own", async () => {
    const api = chatApi({ polls: [() => page([message(2), message(3, { fromYou: true })])] });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    const onArrive = jest.fn();
    engine.setHooks({ onArrive });
    await ready(engine);
    engine.setRunning(true);
    await wait(3_000);
    expect(onArrive).toHaveBeenCalledWith([message(2)]);
    engine.dispose();
  });

  it("a failed poll says so and keeps trying; a 404 stops it", async () => {
    const api = chatApi({
      polls: [
        () => {
          throw new ApiError(0, "Couldn’t reach Sheltüh.");
        },
        () => page([]),
        () => {
          throw new ApiError(404, "Event not found.");
        },
      ],
    });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.setRunning(true);
    await wait(3_000);
    expect(engine.getState().pollFailed).toBe(true);
    await wait(15_000);
    expect(engine.getState().pollFailed).toBe(false);
    await wait(15_000);
    expect(engine.getState().status).toBe("not-found");
    const count = polls(api).length;
    await wait(60_000);
    expect(polls(api)).toHaveLength(count);
    engine.dispose();
  });
});

describe("sending", () => {
  it("shows the message at once, and swaps it for the server's", async () => {
    const sent = message(2, { fromYou: true, body: "Hi" });
    const api = chatApi({ onSend: () => sent });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.send("Hi");
    expect(engine.getState().pending).toEqual([{ clientId: expect.any(String), body: "Hi", state: "sending" }]);
    await wait(0);
    expect(engine.getState().pending).toEqual([]);
    expect(engine.getState().items.map((m) => m.seq)).toEqual([1, 2]);
    engine.dispose();
  });

  it("a failed send is tried again with the same clientId", async () => {
    let tries = 0;
    const api = chatApi({
      onSend: () => {
        tries += 1;
        if (tries === 1) throw new ApiError(500, "Something went wrong.");
        return message(2, { fromYou: true, body: "Hi" });
      },
    });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.send("Hi");
    await wait(0);
    const [failed] = engine.getState().pending;
    expect(failed?.state).toBe("failed");
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Message not sent.");
    engine.retry(failed?.clientId ?? "");
    await wait(0);
    expect(engine.getState().pending).toEqual([]);
    const [first, second] = sends(api) as { clientId: string }[];
    expect(second?.clientId).toBe(first?.clientId);
  });

  it("a busy room waits out its Retry-After, then sends by itself with the same clientId", async () => {
    let tries = 0;
    const api = chatApi({
      onSend: () => {
        tries += 1;
        if (tries === 1) throw new ApiError(429, "Busy.", undefined, { code: "busy" }, 12_000);
        return message(2, { fromYou: true });
      },
    });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.send("Hi");
    await wait(0);
    expect(engine.getState().pending[0]?.state).toBe("busy");
    expect(engine.getState().busyUntil).toBe(NOW + 12_000);
    await wait(11_999);
    expect(sends(api)).toHaveLength(1);
    await wait(1);
    expect(engine.getState().pending).toEqual([]);
    expect(engine.getState().busyUntil).toBeNull();
    const [first, second] = sends(api) as { clientId: string }[];
    expect(second?.clientId).toBe(first?.clientId);
    engine.dispose();
  });

  it("your own limit fails the send and says you're sending fast", async () => {
    const api = chatApi({
      onSend: () => {
        throw new ApiError(429, "Too fast.", undefined, {}, 60_000);
      },
    });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.send("Hi");
    await wait(0);
    expect(engine.getState().pending[0]?.state).toBe("failed");
    expect(engine.getState().sendingFast).toBe(true);
    engine.dispose();
  });

  it("a refused message keeps the API's words and can go back to the composer", async () => {
    const api = chatApi({
      onSend: () => {
        throw new ApiError(400, "Check the form.", { body: "Only the host can post links in this chat." });
      },
    });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.send("see example.com");
    await wait(0);
    const [refused] = engine.getState().pending;
    expect(refused).toMatchObject({ state: "refused", error: "Only the host can post links in this chat." });
    expect(engine.edit(refused?.clientId ?? "")).toBe("see example.com");
    expect(engine.getState().pending).toEqual([]);
    engine.dispose();
  });

  it("offline, a message waits for the connection and goes once it's back", async () => {
    const api = chatApi({ onSend: () => message(2, { fromYou: true }) });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    await ready(engine);
    engine.setOnline(false);
    engine.send("Hi");
    expect(engine.getState().pending[0]?.state).toBe("waiting");
    await wait(0);
    expect(sends(api)).toHaveLength(0);
    engine.setOnline(true);
    await wait(0);
    expect(sends(api)).toHaveLength(1);
    expect(engine.getState().pending).toEqual([]);
    engine.dispose();
  });

  it("a send refused because of the account's place in the chat has the state read again", async () => {
    const api = chatApi({
      onSend: () => {
        throw new ApiError(403, "Paused.", undefined, { code: "muted", mutedUntil: "2026-11-14T09:40:00.000Z" });
      },
    });
    const engine = new ChatFeedEngine(api, EVENT, newId);
    const onStateChanged = jest.fn();
    engine.setHooks({ onStateChanged });
    await ready(engine);
    engine.send("Hi");
    await wait(0);
    expect(onStateChanged).toHaveBeenCalled();
    expect(engine.getState().pending[0]?.state).toBe("failed");
    engine.dispose();
  });
});

describe("useEventChat", () => {
  it("polls only while the app is in front, and at once when it comes back", async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const change = (state: AppStateStatus) => listeners.forEach((listener) => listener(state));
    jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
      if (type === "change") listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
    const api = chatApi();
    await renderHook(() => useEventChat({ api, eventId: EVENT, member: true, focused: true, newId }));
    await wait(0);
    await wait(3_000);
    expect(polls(api)).toHaveLength(1);
    await act(() => change("background"));
    await wait(60_000);
    expect(polls(api)).toHaveLength(1);
    await act(() => change("active"));
    await wait(0);
    expect(polls(api)).toHaveLength(2);
  });

  it("polls nothing while the screen is away, and reads nothing before joining", async () => {
    const api = chatApi();
    const { rerender } = await renderHook((props: { member: boolean; focused: boolean }) => useEventChat({ api, eventId: EVENT, newId, ...props }), {
      initialProps: { member: false, focused: true },
    });
    await wait(10_000);
    expect(api.calls).toHaveLength(0);
    await rerender({ member: true, focused: false });
    await wait(10_000);
    expect(api.calls).toHaveLength(1);
    expect(polls(api)).toHaveLength(0);
    await rerender({ member: true, focused: true });
    await wait(0);
    expect(polls(api)).toHaveLength(1);
  });
});

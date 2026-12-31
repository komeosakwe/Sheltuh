import { act, renderHook } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AccessibilityInfo, AppState, type AppStateStatus } from "react-native";
import { ApiError, SignedOutError, type RequestOptions } from "~/api/client";
import { NotFoundError } from "~/api/events";
import { AuthContext, type AuthContextValue } from "~/auth/AuthProvider";
import { classifyChatError, refusedReason } from "~/fan/chat/chat-errors";
import { useEventChat } from "~/fan/chat/useEventChat";
import type { EventChatMessage, EventChatMessagePage } from "~/shared";
import { fakeAuth } from "./fake-auth";
import { eventId, fakeApi } from "./fan-fixtures";
import { SIGNED_IN } from "./member-harness";

/*
 * The app's side of the shared chat feed (lib/event-chat-feed.ts, tested on its own in the web's
 * tests/event-chat-feed.test.ts): how the app reads its errors, and the hook that loads, polls and pauses it.
 */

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
/** A chat API whose newest-page reads answer from `firsts` in turn, polls from `polls` in turn (then empty pages), and sends `onSend`. */
function chatApi({ firsts = [() => page([message(1)])], polls = [] as Answer[], onSend }: { firsts?: Answer[]; polls?: Answer[]; onSend?: Answer } = {}) {
  let first = 0;
  let read = 0;
  return fakeApi((path, options) => {
    if (path.endsWith("/chat/messages") && !options.method) {
      const answer = firsts[Math.min(first++, firsts.length - 1)];
      return answer ? answer(path, options) : page([]);
    }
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

const newest = (api: ReturnType<typeof fakeApi>) => api.calls.filter((call) => call.path.endsWith("/chat/messages") && !call.options.method);
const polls = (api: ReturnType<typeof fakeApi>) => api.calls.filter((call) => call.path.includes("/chat/messages?")).map((call) => call.path.split("?")[1]);
const sends = (api: ReturnType<typeof fakeApi>) => api.calls.filter((call) => call.options.method === "POST").map((call) => call.options.body);

let ids = 0;
const newId = () => `00000000-0000-4000-8000-c1${String(++ids).padStart(10, "0")}`;

const wait = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

function withAuth(auth: AuthContextValue) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
  };
}

type Props = { member: boolean; focused: boolean };
async function chatHook(
  api: ReturnType<typeof fakeApi>,
  { auth = fakeAuth(SIGNED_IN), onGone = jest.fn(), onArrived = jest.fn(), initial = { member: true, focused: true } }: { auth?: AuthContextValue; onGone?: jest.Mock; onArrived?: jest.Mock; initial?: Props } = {},
) {
  const hook = await renderHook((props: Props) => useEventChat({ api, eventId: EVENT, newId, onGone, onArrived, ...props }), { initialProps: initial, wrapper: withAuth(auth) });
  await wait(0);
  return hook;
}

beforeEach(() => {
  ids = 0;
  jest.useFakeTimers({ now: NOW });
  jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("the app's chat errors", () => {
  const online = () => true;
  const offline = () => false;

  it("reads each as the feed acts on it", () => {
    expect(classifyChatError(new NotFoundError(), online)).toEqual({ kind: "gone" });
    expect(classifyChatError(new ApiError(503, "Off.", undefined, { code: "event_chat_off" }), online)).toEqual({ kind: "gone" });
    expect(classifyChatError(new ApiError(400, "Too old.", undefined, { code: "since_out_of_range" }), online)).toEqual({ kind: "since_out_of_range" });
    expect(classifyChatError(new ApiError(400, "Check it.", { body: "Only the host can post links in this chat." }), online)).toEqual({
      kind: "invalid",
      message: "Only the host can post links in this chat.",
    });
    expect(classifyChatError(new ApiError(401, "Signed out."), online)).toEqual({ kind: "session" });
    expect(classifyChatError(new SignedOutError(), online)).toEqual({ kind: "session" });
    expect(classifyChatError(new ApiError(0, "No answer."), online)).toEqual({ kind: "unreachable" });
    expect(classifyChatError(new ApiError(0, "No answer."), offline)).toEqual({ kind: "offline" });
    expect(classifyChatError(new ApiError(429, "Busy.", undefined, { code: "busy" }, 12_000), online)).toEqual({ kind: "busy", retryAfterMs: 12_000 });
    expect(classifyChatError(new ApiError(429, "Slow down.", undefined, {}, null), online)).toEqual({ kind: "rate_limited", retryAfterMs: null });
    expect(classifyChatError(new ApiError(403, "Paused.", undefined, { code: "muted", mutedUntil: "2026-11-14T09:40:00.000Z" }), online)).toEqual({
      kind: "forbidden",
      code: "muted",
      message: "Paused.",
      mutedUntil: "2026-11-14T09:40:00.000Z",
    });
    expect(classifyChatError(new ApiError(409, "Closed.", undefined, { code: "posting_closed" }), online)).toEqual({ kind: "conflict", code: "posting_closed", message: "Closed." });
    expect(classifyChatError(new ApiError(502, "Bad gateway."), online)).toEqual({ kind: "unreachable" });
    expect(classifyChatError(new Error("?"), online)).toEqual({ kind: "other" });
  });

  it("a refused send's 403 is the closed bar's reason: an email to confirm when it has no code", () => {
    const ends = "2026-11-14T12:00:00.000Z";
    expect(refusedReason({ kind: "forbidden", code: "muted", message: "", mutedUntil: "2026-11-14T09:40:00.000Z" }, ends)).toEqual({
      kind: "muted",
      until: "2026-11-14T09:40:00.000Z",
      untilEnd: false,
    });
    expect(refusedReason({ kind: "forbidden", code: "muted", message: "", mutedUntil: ends }, ends)).toMatchObject({ untilEnd: true });
    expect(refusedReason({ kind: "forbidden", code: "no_ticket", message: "" }, ends)).toEqual({ kind: "no_ticket" });
    expect(refusedReason({ kind: "forbidden", message: "Confirm your email." }, null)).toEqual({ kind: "unverified" });
  });
});

describe("useEventChat", () => {
  it("reads the newest page, then polls after it at 3 s while messages arrive, 8 s when quiet", async () => {
    const api = chatApi({ polls: [() => page([message(2)], { serverTime: "2026-11-14T09:00:03.000Z" })] });
    const onArrived = jest.fn();
    const { result } = await chatHook(api, { onArrived });
    expect(result.current.load).toEqual({ status: "ready" });
    expect(result.current.snap.messages.map((m) => m.seq)).toEqual([1]);
    await wait(2_000);
    expect(polls(api)).toEqual([]);
    await wait(1_100);
    expect(polls(api)).toEqual([`after=1&since=${encodeURIComponent(new Date(NOW).toISOString())}`]);
    expect(result.current.snap.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(onArrived).toHaveBeenCalledWith([message(2)], { reload: false });
    // Something just arrived: 3 s again, with the new cursor.
    await wait(3_000);
    expect(polls(api)[1]).toBe(`after=2&since=${encodeURIComponent("2026-11-14T09:00:03.000Z")}`);
    // A quiet minute: 8 s apart.
    await wait(60_000);
    const quiet = polls(api).length;
    await wait(8_000);
    expect(polls(api).length).toBe(quiet + 1);
  });

  it("starts again from the newest page when the server says its since is too old (H1), or says reload", async () => {
    const api = chatApi({
      firsts: [() => page([message(1)]), () => page([message(7)]), () => page([message(9)])],
      polls: [
        () => {
          throw new ApiError(400, "Too old.", undefined, { code: "since_out_of_range" });
        },
        () => page([], { reload: true }),
      ],
    });
    const { result } = await chatHook(api);
    await wait(3_100);
    expect(newest(api)).toHaveLength(2);
    expect(result.current.snap.messages.map((m) => m.seq)).toEqual([7]);
    expect(result.current.snap.pollProblem).toBeNull();
    await wait(15_000);
    expect(newest(api)).toHaveLength(3);
    expect(result.current.snap.messages.map((m) => m.seq)).toEqual([9]);
  });

  it("a 404 mid-poll says they're not in it any more", async () => {
    const api = chatApi({
      polls: [
        () => {
          throw new NotFoundError();
        },
      ],
    });
    const onGone = jest.fn();
    await chatHook(api, { onGone });
    await wait(3_100);
    expect(onGone).toHaveBeenCalled();
  });

  it("polls only while the app is in front, and at once when it comes back", async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const change = (state: AppStateStatus) => listeners.forEach((listener) => listener(state));
    jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
      if (type === "change") listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
    const api = chatApi();
    await chatHook(api);
    await wait(3_100);
    expect(polls(api)).toHaveLength(1);
    await act(() => change("background"));
    await wait(60_000);
    expect(polls(api)).toHaveLength(1);
    await act(() => change("active"));
    await wait(0);
    expect(polls(api)).toHaveLength(2);
  });

  it("reads nothing before joining, and polls nothing while the screen is away", async () => {
    const api = chatApi();
    const { rerender } = await chatHook(api, { initial: { member: false, focused: true } });
    await wait(10_000);
    expect(api.calls).toHaveLength(0);
    await rerender({ member: true, focused: false });
    await wait(10_000);
    expect(newest(api)).toHaveLength(1);
    expect(polls(api)).toHaveLength(0);
    await rerender({ member: true, focused: true });
    await wait(0);
    expect(polls(api)).toHaveLength(1);
  });

  it("a failed first page says why, and Try again reads it afresh", async () => {
    const api = chatApi({
      firsts: [
        () => {
          throw new ApiError(429, "Busy.", undefined, {}, 60_000);
        },
        () => page([message(3)]),
      ],
    });
    const { result } = await chatHook(api);
    expect(result.current.load).toEqual({ status: "error", message: "Busy.", busy: true });
    await act(() => result.current.retry());
    await wait(0);
    expect(result.current.load).toEqual({ status: "ready" });
    expect(result.current.snap.messages.map((m) => m.seq)).toEqual([3]);
  });

  it("sends with one clientId through a retry, and a busy room's message goes by itself after its wait", async () => {
    let tries = 0;
    const api = chatApi({
      onSend: () => {
        tries += 1;
        if (tries === 1) throw new ApiError(429, "Busy.", undefined, { code: "busy" }, 12_000);
        return message(2, { fromYou: true, body: "Hi" });
      },
    });
    const { result } = await chatHook(api);
    await act(() => {
      result.current.feed?.send("Hi");
    });
    await wait(0);
    expect(result.current.snap.pending[0]?.status).toBe("waiting");
    expect(result.current.snap.busyUntil).toBe(NOW + 12_000);
    await wait(12_000);
    expect(result.current.snap.pending).toEqual([]);
    const [first, second] = sends(api) as { clientId: string }[];
    expect(second?.clientId).toBe(first?.clientId);
  });

  it("a 401 stops polling and holds sends; still signed in, they go", async () => {
    let signedIn = false;
    const api = chatApi({
      polls: [
        () => {
          throw new ApiError(401, "Signed out.");
        },
      ],
      onSend: () => {
        if (!signedIn) throw new ApiError(401, "Signed out.");
        return message(2, { fromYou: true, body: "Hi" });
      },
    });
    let answer: (value: "signed-in") => void = () => undefined;
    const auth = fakeAuth(SIGNED_IN, { recheckSession: jest.fn(() => new Promise<"signed-in">((resolve) => (answer = resolve))) });
    const { result } = await chatHook(api, { auth });
    await wait(3_100);
    expect(result.current.snap.sessionExpired).toBe(true);
    expect(auth.recheckSession).toHaveBeenCalled();
    await wait(30_000);
    expect(polls(api)).toHaveLength(1);
    await act(() => {
      result.current.feed?.send("Hi");
    });
    expect(result.current.snap.pending[0]?.status).toBe("session");
    signedIn = true;
    await act(async () => answer("signed-in"));
    await wait(0);
    expect(result.current.snap.sessionExpired).toBe(false);
    expect(result.current.snap.pending).toEqual([]);
    await wait(15_000);
    expect(polls(api).length).toBeGreaterThan(1);
  });
});

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { AccessibilityInfo } from "react-native";
import { ApiError, type RequestOptions } from "~/api/client";
import ChatRoute from "~/app/(fan)/chat/[eventId]";
import ReportRoute from "~/app/(fan)/people/report";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { chatRows } from "~/fan/chat/chat-model";
import { chatVisible, entryLabel, entryLine } from "~/fan/chat/chat-words";
import { CommunityCard } from "~/fan/chat/CommunityCard";
import { messageActions } from "~/fan/chat/message-actions";
import { peopleStore } from "~/fan/people/people-store";
import { EVENT_CHAT_RULES, type EventChatMessage, type EventChatState } from "~/shared";
import { eventId, fakeApi, publicEvent } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN } from "./member-harness";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  const router = { push: (href: unknown) => mockPush(href), navigate: jest.fn(), back: () => mockBack(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
  return {
    useIsFocused: () => true,
    useRouter: () => router,
    useLocalSearchParams: () => mockParams,
    useNavigation: () => ({ getState: () => undefined }),
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
let mockIds = 0;
jest.mock("expo-crypto", () => ({ ...jest.requireActual("expo-crypto"), randomUUID: () => `00000000-0000-4000-8000-c1${String(++mockIds).padStart(10, "0")}` }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(async () => undefined) }));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const EVENT = eventId(1);
const CHAT = `/events/${EVENT}/chat`;
const MIA = eventId(500);
const ME = { displayName: "Alex", hasAvatar: false, suspended: false };

function chatState(overrides: Partial<EventChatState> = {}, me: Partial<EventChatState["me"]> = {}): EventChatState {
  return {
    eventId: EVENT,
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: "2026-11-13T06:00:00.000Z",
    postingClosesAt: "2026-11-15T10:00:00.000Z",
    deletesAt: "2027-02-12T10:00:00.000Z",
    memberCount: 128,
    ...overrides,
    me: { member: true, isHost: false, chatMemberId: eventId(501), canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0, ...me },
  };
}

function message(seq: number, overrides: Partial<EventChatMessage> = {}): EventChatMessage {
  return {
    messageId: eventId(1000 + seq),
    seq,
    body: `Message ${seq}`,
    sentAt: "2026-11-14T08:05:00.000Z",
    sender: { chatMemberId: MIA, displayName: "Mia T.", isHost: false },
    fromYou: false,
    ...overrides,
  };
}
const page = (items: EventChatMessage[]) => ({ items, nextAfter: items[items.length - 1]?.seq ?? 0, hasMore: false, removedSince: [], serverTime: "2026-11-14T09:00:00.000Z" });

type Route = (path: string, options: RequestOptions) => unknown;
function api(route: Route) {
  mockApi = fakeApi((path, options) => {
    const answer = route(path, options);
    if (answer !== undefined) return answer;
    if (path === "/events/slug/event-1") return publicEvent(1, { title: "Neon Static" });
    if (path === "/profiles/me") return ME;
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path.startsWith(`${CHAT}/read`)) return undefined;
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  });
  return mockApi;
}
/** A member's chat: GET …/chat answers `state`, the messages `items`, and `extra` anything else first. */
function memberChat(items: EventChatMessage[], state = chatState(), extra: Route = () => undefined) {
  return api((path, options) => {
    const answer = extra(path, options);
    if (answer !== undefined) return answer;
    if (path === CHAT && !options.method) return state;
    if (path === `${CHAT}/messages` && !options.method) return page(items);
    return undefined;
  });
}

const sent = () => mockApi.calls.filter((call) => call.options.method).map((call) => [call.options.method, call.path, call.options.body]);
const open = (auth: AuthContextValue = fakeAuth(SIGNED_IN)) => {
  mockParams = { eventId: EVENT, slug: "event-1" };
  return render(
    <FanProviders auth={auth}>
      <ChatRoute />
    </FanProviders>,
  );
};

/** Sat 14 Nov 2026, 8 pm in Melbourne: the event's night. Only the clock is faked; timers run as they do. */
const NOW = Date.parse("2026-11-14T09:00:00.000Z");

let announce: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "nextTick", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback", "hrtime", "performance"] });
  mockIds = 0;
  mockPush.mockClear();
  mockBack.mockClear();
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("the chat screen", () => {
  it("shows the header and the messages, each one element with its sender and time, the host marked", async () => {
    memberChat([message(1, { sender: { chatMemberId: eventId(9), displayName: "Here & Now", isHost: true }, body: "Doors at 8." }), message(2)]);
    await open();
    expect(await screen.findByLabelText("Here & Now, host, 7:05 pm: Doors at 8.")).toBeTruthy();
    expect(screen.getByLabelText("Mia T., 7:05 pm: Message 2")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Neon Static, 128 members/ })).toBeTruthy();
    // The mark is drawn for the eye; the message's label says "host".
    expect(screen.getByText("Host", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Chat options" })).toBeTruthy();
    // Not a member's place to see the album yet (slice 2).
    expect(screen.queryByRole("button", { name: "Photos" })).toBeNull();
  });

  it("says when there's nothing yet", async () => {
    memberChat([]);
    await open();
    expect(await screen.findByRole("header", { name: "Be the first to say hi" })).toBeTruthy();
    expect(screen.getByText("Messages here are for people going to Neon Static.")).toBeTruthy();
  });

  it("shows the flat skeleton while the messages load", async () => {
    api((path, options) => {
      if (path === CHAT && !options.method) return chatState();
      if (path === `${CHAT}/messages`) return new Promise(() => undefined);
      return undefined;
    });
    await open();
    expect(await screen.findByLabelText("Loading the chat")).toBeTruthy();
  });

  it("a failed load says so, with Try again", async () => {
    let fail = true;
    api((path, options) => {
      if (path === CHAT && !options.method) return chatState();
      if (path === `${CHAT}/messages`) {
        if (fail) throw new ApiError(500, "Something went wrong.");
        return page([message(1)]);
      }
      return undefined;
    });
    await open();
    expect(await screen.findByText("Couldn’t load the chat")).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Mia T., 7:05 pm: Message 1")).toBeTruthy();
  });

  it("a chat the server doesn't have for now isn't available", async () => {
    api((path) => {
      if (path === CHAT) throw new ApiError(503, "Off.", undefined, { code: "event_chat_off" });
      return undefined;
    });
    await open();
    expect(await screen.findByText("This chat isn’t available")).toBeTruthy();
  });

  it("read-only: the composer is replaced by when it closed and when it's deleted", async () => {
    memberChat([message(1)], chatState({ phase: "read_only" }, { canPost: false }));
    await open();
    expect(await screen.findByText("Chat closed on Sun 15 Nov. You can read it until Fri 12 Feb 2027.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("timed out: says until when", async () => {
    memberChat([message(1)], chatState({}, { canPost: false, mutedUntil: "2099-11-14T09:40:00.000Z" }));
    await open();
    expect(await screen.findByTestId("chat-closed-bar")).toBeTruthy();
    expect(screen.getByText(/^The host has timed you out until/)).toBeTruthy();
  });
});

describe("sending", () => {
  it("shows a message at once and clears the field; an empty one is only said", async () => {
    let answer: (value: EventChatMessage) => void = () => undefined;
    memberChat([message(1)], chatState(), (path, options) =>
      path === `${CHAT}/messages` && options.method === "POST" ? new Promise((resolve) => (answer = resolve)) : undefined,
    );
    await open();
    const field = await screen.findByLabelText("Message the Neon Static chat");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(announce).toHaveBeenCalledWith("Write a message first.");
    await fireEvent.changeText(field, "  Front left  ");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByLabelText("You: Front left, sending")).toBeTruthy();
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(field.props.value).toBe("");
    const [, , body] = sent()[0] ?? [];
    expect(body).toEqual({ body: "Front left", clientId: expect.stringMatching(/^00000000-0000-4000-8000-c1/) });
    answer(message(2, { fromYou: true, body: "Front left", sender: { chatMemberId: eventId(501), displayName: "Alex", isHost: false } }));
    expect(await screen.findByLabelText("You, 7:05 pm: Front left")).toBeTruthy();
  });

  it("a failed send says Not sent, and Try again sends it with the same clientId", async () => {
    let tries = 0;
    memberChat([], chatState(), (path, options) => {
      if (path !== `${CHAT}/messages` || options.method !== "POST") return undefined;
      tries += 1;
      if (tries === 1) throw new ApiError(500, "Something went wrong.");
      return message(1, { fromYou: true, body: "Hi" });
    });
    await open();
    await fireEvent.changeText(await screen.findByLabelText("Message the Neon Static chat"), "Hi");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Not sent.")).toBeTruthy();
    expect(screen.getByLabelText("You: Hi, not sent")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Not sent.")).toBeNull());
    const ids = sent().map(([, , body]) => (body as { clientId: string }).clientId);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
  });

  it("over 500 characters, the counter says so and nothing is sent", async () => {
    memberChat([]);
    await open();
    await fireEvent.changeText(await screen.findByLabelText("Message the Neon Static chat"), "a".repeat(505));
    expect(screen.getByTestId("chat-counter").props.children).toBe("505/500. Shorten it to send.");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(sent()).toEqual([]);
    expect(announce).toHaveBeenCalledWith("505/500. Shorten it to send.");
  });

  it("a busy room counts down and waits to send", async () => {
    memberChat([], chatState(), (path, options) => {
      if (path === `${CHAT}/messages` && options.method === "POST") throw new ApiError(429, "Busy.", undefined, { code: "busy" }, 12_000);
      return undefined;
    });
    await open();
    await fireEvent.changeText(await screen.findByLabelText("Message the Neon Static chat"), "Hi");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Lots of messages right now. Try again in 12 s.")).toBeTruthy();
    expect(screen.getByText("Waiting to send")).toBeTruthy();
  });
});

describe("the message menu", () => {
  it("others' messages: Copy, Report and Block, by long press or a screen reader's actions", async () => {
    memberChat([message(1)]);
    await open();
    const mia = await screen.findByLabelText("Mia T., 7:05 pm: Message 1");
    expect(mia.props.accessibilityActions.map((action: { label: string }) => action.label)).toEqual(["Copy text", "Report message", "Block Mia T."]);
    await fireEvent(mia, "accessibilityAction", { nativeEvent: { actionName: "copy" } });
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith("Message 1");
    await fireEvent(mia, "longPress");
    const sheet = within(await screen.findByTestId("sheet-panel"));
    expect(sheet.getAllByRole("button").map((button) => button.props.accessibilityLabel)).toEqual(["Copy text", "Report message", "Block Mia T."]);
    await fireEvent.press(sheet.getByRole("button", { name: "Report message" }));
    expect(peopleStore.subject()).toEqual({ chatMessage: { messageId: message(1).messageId, name: "Mia T." } });
    expect(mockPush).toHaveBeenCalledWith("/people/report");
  });

  it("Block asks first, then their messages go", async () => {
    memberChat([message(1), message(2, { sender: { chatMemberId: eventId(77), displayName: "Sam", isHost: false } })], chatState(), (path, options) =>
      path === "/blocks" && options.method === "POST" ? { blockId: eventId(9), createdAt: "2026-11-14T09:00:00.000Z" } : undefined,
    );
    await open();
    await fireEvent(await screen.findByLabelText("Mia T., 7:05 pm: Message 1"), "accessibilityAction", { nativeEvent: { actionName: "block" } });
    expect(screen.getByRole("header", { name: "Block Mia T.?" })).toBeTruthy();
    expect(sent()).toEqual([]);
    await fireEvent.press(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(screen.queryByLabelText("Mia T., 7:05 pm: Message 1")).toBeNull());
    expect(sent()).toEqual([["POST", "/blocks", { chatMemberId: MIA }]]);
    expect(screen.getByLabelText("Sam, 7:05 pm: Message 2")).toBeTruthy();
  });

  it("your own: Copy and Delete, which asks first", async () => {
    const mine = message(1, { fromYou: true, body: "Mine" });
    memberChat([mine], chatState(), (path, options) => (path === `${CHAT}/messages/${mine.messageId}` && options.method === "DELETE" ? null : undefined));
    await open();
    const row = await screen.findByLabelText("You, 7:05 pm: Mine");
    expect(row.props.accessibilityActions.map((action: { label: string }) => action.label)).toEqual(["Copy text", "Delete message"]);
    await fireEvent(row, "accessibilityAction", { nativeEvent: { actionName: "delete" } });
    expect(screen.getByRole("header", { name: "Delete this message?" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByLabelText("You, 7:05 pm: Mine")).toBeNull());
    expect(sent()).toEqual([["DELETE", `${CHAT}/messages/${mine.messageId}`, undefined]]);
  });

  it("the host can hide a message (and see it marked), and time someone out", async () => {
    memberChat([message(1)], chatState({}, { isHost: true }), (path, options) => {
      if (path === `${CHAT}/messages/${message(1).messageId}/hide`) return { ...message(1), hidden: true };
      if (path === `${CHAT}/members/${MIA}/mute`) return { chatMemberId: MIA, mutedUntil: "2026-11-14T09:10:00.000Z" };
      return options.method ? undefined : undefined;
    });
    await open();
    const mia = await screen.findByLabelText("Mia T., 7:05 pm: Message 1");
    expect(mia.props.accessibilityActions.map((action: { label: string }) => action.label)).toEqual(["Copy text", "Hide message", "Time out Mia T.", "Report message", "Block Mia T."]);
    await fireEvent(mia, "accessibilityAction", { nativeEvent: { actionName: "hide" } });
    expect(await screen.findByText("Hidden from members.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unhide" })).toBeTruthy();
    await fireEvent(screen.getByLabelText(/^Mia T\., 7:05 pm: Message 1/), "accessibilityAction", { nativeEvent: { actionName: "timeOut" } });
    expect(screen.getByRole("radio", { name: "10 minutes" }).props.accessibilityState).toEqual({ checked: true });
    await fireEvent.press(screen.getByRole("radio", { name: "1 hour" }));
    await fireEvent.press(screen.getByRole("button", { name: "Time out" }));
    await waitFor(() => expect(sent()).toContainEqual(["POST", `${CHAT}/members/${MIA}/mute`, { minutes: 60 }]));
  });
});

describe("joining", () => {
  const notIn = (me: Partial<EventChatState["me"]> = {}) => chatState({}, { member: false, canJoin: true, canPost: false, chatMemberId: undefined, ...me });

  it("shows who you'll be, the rules and when it closes; Join chat accepts them and opens the chat", async () => {
    api((path, options) => {
      if (path === CHAT && !options.method) return notIn();
      if (path === `${CHAT}/me` && options.method === "PUT") return chatState();
      if (path === `${CHAT}/messages`) return page([message(1)]);
      return undefined;
    });
    await open();
    expect(await screen.findByRole("header", { name: "Join the chat" })).toBeTruthy();
    expect(await screen.findByText("Alex")).toBeTruthy();
    for (const rule of EVENT_CHAT_RULES) expect(screen.getByText(rule)).toBeTruthy();
    expect(screen.getByText("Chat is read-only from Sun 15 Nov and deleted on Fri 12 Feb 2027.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Join chat" }));
    expect(await screen.findByLabelText("Mia T., 7:05 pm: Message 1")).toBeTruthy();
    expect(sent()).toContainEqual(["PUT", `${CHAT}/me`, { acceptRules: true }]);
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith("You’ve joined the chat.", { queue: true });
  });

  it("with no profile, asks for a name and the 18+ tick first, then makes the profile and joins", async () => {
    api((path, options) => {
      if (path === CHAT && !options.method) return notIn({ canJoin: false, joinBlocked: "no_profile" });
      if (path === "/profiles/me" && !options.method) throw new ApiError(404, "No profile.");
      if (path === "/profiles/me" && options.method === "PUT") return { ...ME, displayName: "Sam K." };
      if (path === `${CHAT}/me` && options.method === "PUT") return chatState();
      if (path === `${CHAT}/messages`) return page([]);
      return undefined;
    });
    await open();
    await fireEvent.press(await screen.findByRole("button", { name: "Join chat" }));
    expect(screen.getByText("Confirm you’re 18 or older to be shown.")).toBeTruthy();
    expect(sent()).toEqual([]);
    await fireEvent.changeText(screen.getByLabelText(/^Display name/), "Sam K.");
    await fireEvent.press(screen.getByRole("checkbox", { name: "I’m 18 or older" }));
    await fireEvent.press(screen.getByRole("button", { name: "Join chat" }));
    await waitFor(() =>
      expect(sent()).toEqual([
        ["PUT", "/profiles/me", { displayName: "Sam K.", adultConfirmed: true }],
        ["PUT", `${CHAT}/me`, { acceptRules: true }],
      ]),
    );
  });

  it("a refused join says why in the sheet", async () => {
    api((path, options) => {
      if (path === CHAT && !options.method) return notIn();
      if (path === `${CHAT}/me`) throw new ApiError(403, "Suspended.", undefined, { code: "suspended" });
      return undefined;
    });
    await open();
    await fireEvent.press(await screen.findByRole("button", { name: "Join chat" }));
    expect(await screen.findByText("Your profile can’t join chats right now.")).toBeTruthy();
  });

  it("closing the sheet goes back", async () => {
    api((path, options) => (path === CHAT && !options.method ? notIn() : undefined));
    await open();
    await screen.findByRole("header", { name: "Join the chat" });
    await fireEvent.press(within(screen.getByTestId("sheet-panel")).getByRole("button", { name: "Close" }));
    expect(mockBack).toHaveBeenCalled();
  });
});

describe("chat options", () => {
  it("leave asks first, then goes back", async () => {
    memberChat([], chatState(), (path, options) => (path === `${CHAT}/me` && options.method === "DELETE" ? null : undefined));
    await open();
    await fireEvent.press(await screen.findByRole("button", { name: "Chat options" }));
    await fireEvent.press(screen.getByRole("button", { name: "Leave chat" }));
    expect(screen.getByRole("header", { name: "Leave the chat?" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(sent()).toEqual([["DELETE", `${CHAT}/me`, undefined]]);
  });

  it("the host's Chat on switch applies at once", async () => {
    memberChat([], chatState({}, { isHost: true }), (path, options) =>
      path === `${CHAT}/settings` && options.method === "PUT" ? { eventId: EVENT, enabled: false, locked: false } : undefined,
    );
    await open();
    await fireEvent.press(await screen.findByRole("button", { name: "Chat options" }));
    await fireEvent.press(screen.getByRole("switch", { name: "Chat on" }));
    await waitFor(() => expect(sent()).toEqual([["PUT", `${CHAT}/settings`, { enabled: false }]]));
  });
});

describe("reporting a message", () => {
  it("sends the chat's report with the chosen reason", async () => {
    api((path, options) => (path === "/reports" && options.method === "POST" ? { reportId: "r", createdAt: "t" } : undefined));
    peopleStore.reportOn({ chatMessage: { messageId: message(1).messageId, name: "Mia T." } });
    await render(
      <FanProviders auth={fakeAuth(SIGNED_IN)}>
        <ReportRoute />
      </FanProviders>,
    );
    expect(screen.getByText("We won’t tell Mia T.. If someone is in danger, call 000.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Spam or a scam" }));
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByRole("header", { name: "Thanks for reporting it" })).toBeTruthy();
    expect(sent()).toEqual([["POST", "/reports", { chatMessageId: message(1).messageId, reason: "spam" }]]);
  });
});

describe("the event's chat row", () => {
  it("is there only with a way in", () => {
    expect(chatVisible(chatState())).toBe(true);
    expect(chatVisible(chatState({ phase: "not_open" }))).toBe(false);
    expect(chatVisible(chatState({ phase: "deleted" }))).toBe(false);
    expect(chatVisible(chatState({ enabled: false }, { member: false, canJoin: false, joinBlocked: "chat_off" }))).toBe(false);
    expect(chatVisible(chatState({ enabled: false }, { member: false, isHost: true }))).toBe(true);
    expect(chatVisible(chatState({}, { member: false, canJoin: false, joinBlocked: "no_ticket" }))).toBe(false);
    expect(chatVisible(chatState({}, { member: false, canJoin: false, joinBlocked: "no_profile" }))).toBe(true);
  });

  it("says what's in it for you", async () => {
    const zone = "Australia/Melbourne";
    expect(entryLine(chatState({}, { member: false, canJoin: true }), zone)).toEqual({ line: "Join to talk with people going", unread: null });
    expect(entryLine(chatState({}, { unreadCount: 3 }), zone)).toEqual({ line: "128 members", unread: "3 new" });
    expect(entryLine(chatState({ memberCount: null }), zone)).toEqual({ line: "Members only", unread: null });
    expect(entryLine(chatState({ phase: "read_only" }), zone).line).toBe("Read-only · deleted 12 Feb");
    expect(entryLabel(chatState({}, { unreadCount: 3 }), zone)).toBe("Event chat, 128 members, 3 new");
    const onOpen = jest.fn();
    await render(
      <FanProviders>
        <CommunityCard chat={chatState({}, { unreadCount: 3 })} zone={zone} onOpenChat={onOpen} />
      </FanProviders>,
    );
    await fireEvent.press(screen.getByRole("link", { name: "Event chat, 128 members, 3 new" }));
    expect(onOpen).toHaveBeenCalled();
  });
});

describe("the list's rows", () => {
  it("breaks days and the event's start, and groups a sender's run", () => {
    const zone = "Australia/Melbourne";
    const rows = chatRows(
      [
        message(1, { sentAt: "2026-11-14T08:00:00.000Z" }),
        message(2, { sentAt: "2026-11-14T08:02:00.000Z" }),
        message(3, { sentAt: "2026-11-14T08:20:00.000Z" }),
        message(4, { sentAt: "2026-11-14T09:05:00.000Z" }),
      ],
      [],
      { now: new Date("2026-11-14T09:30:00.000Z"), zone, startsAt: "2026-11-14T09:00:00.000Z", endsAt: null },
    );
    expect(rows.map((row) => (row.kind === "break" ? row.label : `${row.kind === "message" ? row.message.seq : "p"}${row.first ? "F" : ""}${row.last ? "L" : ""}`))).toEqual([
      "Today",
      "1F",
      "2L",
      "3FL",
      "Event starts · 8:00 pm",
      "4FL",
    ]);
  });

  it("a host's own message gets no Block from a member", () => {
    const host = message(1, { sender: { chatMemberId: eventId(9), displayName: "Here & Now", isHost: true } });
    expect(messageActions(host, false).map((action) => action.id)).toEqual(["copy", "report"]);
    expect(messageActions({ ...message(2), hidden: true }, true).map((action) => action.id)).toEqual(["unhide", "timeOut"]);
  });
});

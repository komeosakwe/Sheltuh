// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventChat from "@/components/event-chat/EventChat";
import { ApiError } from "@/lib/api/client";
import type { EventAlbumSummary, EventChatMe, EventChatMessage, EventChatMessagePage, EventChatState, EventPhoto } from "@/lib/api/types";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const api = {
  getEventChat: vi.fn(),
  joinEventChat: vi.fn(),
  leaveEventChat: vi.fn(),
  getEventChatMessages: vi.fn(),
  sendEventChatMessage: vi.fn(),
  markEventChatRead: vi.fn(),
  deleteEventChatMessage: vi.fn(),
  reportEventChatMessage: vi.fn(),
  hideEventChatMessage: vi.fn(),
  unhideEventChatMessage: vi.fn(),
  muteEventChatMember: vi.fn(),
  setEventChatSettings: vi.fn(),
  getPublicEventBySlug: vi.fn(),
  getMyProfile: vi.fn(),
  saveMyProfile: vi.fn(),
  blockMember: vi.fn(),
};
vi.mock("@/lib/api/event-chat", () => ({
  getEventChat: (...args: unknown[]) => api.getEventChat(...args),
  joinEventChat: (...args: unknown[]) => api.joinEventChat(...args),
  leaveEventChat: (...args: unknown[]) => api.leaveEventChat(...args),
  getEventChatMessages: (...args: unknown[]) => api.getEventChatMessages(...args),
  sendEventChatMessage: (...args: unknown[]) => api.sendEventChatMessage(...args),
  markEventChatRead: (...args: unknown[]) => api.markEventChatRead(...args),
  deleteEventChatMessage: (...args: unknown[]) => api.deleteEventChatMessage(...args),
  reportEventChatMessage: (...args: unknown[]) => api.reportEventChatMessage(...args),
  hideEventChatMessage: (...args: unknown[]) => api.hideEventChatMessage(...args),
  unhideEventChatMessage: (...args: unknown[]) => api.unhideEventChatMessage(...args),
  muteEventChatMember: (...args: unknown[]) => api.muteEventChatMember(...args),
  setEventChatSettings: (...args: unknown[]) => api.setEventChatSettings(...args),
}));
const albumApi = { getEventAlbum: vi.fn(), setEventAlbumSettings: vi.fn() };
vi.mock("@/lib/api/event-album", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/event-album")>()),
  getEventAlbum: (...args: unknown[]) => albumApi.getEventAlbum(...args),
  setEventAlbumSettings: (...args: unknown[]) => albumApi.setEventAlbumSettings(...args),
}));
vi.mock("@/lib/api/public-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/public-events")>()),
  getPublicEventBySlug: (...args: unknown[]) => api.getPublicEventBySlug(...args),
}));
vi.mock("@/lib/api/profiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/profiles")>()),
  getMyProfile: (...args: unknown[]) => api.getMyProfile(...args),
  saveMyProfile: (...args: unknown[]) => api.saveMyProfile(...args),
}));
// Whose draft it is, for the expired-session sign-in (no AuthProvider here).
vi.mock("@/lib/auth/useAccountOwner", () => ({
  useAccountOwner: () => ({ owner: { userId: "u1", email: "sam@example.com" }, otherAccount: false, getOwnerToken: async () => "token" }),
}));
const reauth = { signIn: () => undefined as void };
vi.mock("@/components/auth/InlineReauth", () => ({
  default: ({ onSignedIn }: { onSignedIn: () => void }) => {
    reauth.signIn = onSignedIn;
    return <p>Sign in again here</p>;
  },
}));
// ConfirmEmailAction's account (undefined: no AuthProvider, as most tests).
const authStub: { value: unknown } = { value: undefined };
vi.mock("@/lib/auth/useOptionalAuth", () => ({ useOptionalAuth: () => authStub.value }));
vi.mock("@/lib/api/messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/messages")>()),
  blockMember: (...args: unknown[]) => api.blockMember(...args),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

const EVENT_ID = "e1";
const NOW = Date.parse("2026-11-14T10:00:00.000Z");
const getToken = async () => "token";

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  for (const fn of Object.values(albumApi)) fn.mockReset();
  authStub.value = undefined;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  api.markEventChatRead.mockResolvedValue(undefined);
  api.getPublicEventBySlug.mockResolvedValue({
    eventId: EVENT_ID,
    slug: "neon-static",
    title: "Neon Static",
    startsAt: "2026-11-14T09:00:00.000Z",
    endsAt: "2026-11-14T13:00:00.000Z",
    timeZone: "Australia/Melbourne",
    venueName: "Warehouse 9",
    suburb: "Collingwood",
    organiserName: "Here & Now",
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function state(me: Partial<EventChatMe> = {}, overrides: Partial<EventChatState> = {}): EventChatState {
  return {
    eventId: EVENT_ID,
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: "2026-11-13T09:00:00.000Z",
    postingClosesAt: "2026-11-15T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    memberCount: 12,
    me: { member: true, isHost: false, canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0, chatMemberId: "me", ...me },
    ...overrides,
  };
}

const MIA = { chatMemberId: "mia", displayName: "Mia T.", isHost: false };
const JO = { chatMemberId: "jo", displayName: "Jo", isHost: false };
const HOST = { chatMemberId: "host", displayName: "Here & Now", isHost: true };

function msg(seq: number, secondsAgo: number, sender = MIA, body = `Message ${seq}`, fromYou = false): EventChatMessage {
  return { messageId: `m${seq}`, seq, body, sentAt: new Date(NOW - secondsAgo * 1000).toISOString(), sender, fromYou };
}

function page(items: EventChatMessage[], removedSince: string[] = []): EventChatMessagePage {
  return { items, nextAfter: items.at(-1)?.seq, hasMore: false, removedSince, serverTime: new Date(Date.now()).toISOString() };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderChat() {
  return render(<EventChat eventId={EVENT_ID} slug="neon-static" getToken={getToken} />);
}

async function ready() {
  await advance(0);
  return screen.getByRole("list", { name: "Messages in the Neon Static chat" });
}

/** The list, once something is in it (an empty chat shows "Be the first to say hi" instead). */
function messages() {
  return screen.getByRole("list", { name: "Messages in the Neon Static chat" });
}

function polls() {
  return api.getEventChatMessages.mock.calls.filter((call) => {
    const options = call[2] as { after?: number } | undefined;
    return options !== undefined && "after" in options;
  });
}

function status() {
  const region = screen.getAllByRole("status").find((r) => r.classList.contains("sr-only"));
  if (!region) throw new Error("no live region");
  return region;
}

function composer() {
  return screen.getByRole("textbox", { name: "Message the Neon Static chat" });
}

async function send(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  });
}

function moreFor(messageId: string) {
  const row = document.querySelector<HTMLElement>(`[data-message-id='${messageId}']`);
  if (!row) throw new Error(`no ${messageId}`);
  return within(row).getByRole("button", { name: /More actions for/ });
}

describe("EventChat — checking for new messages", () => {
  it("checks every 3 s while the chat is busy, then every 8 s, then every 15 s once it's quiet", async () => {
    api.getEventChat.mockResolvedValue(state());
    const times: number[] = [];
    api.getEventChatMessages.mockImplementation(async (_id: string, _token: unknown, options?: { after?: number }) => {
      if (options && "after" in options) times.push(Date.now() - NOW);
      return page(options && "after" in options ? [] : [msg(1, 10)]);
    });
    renderChat();
    await ready();

    // The last message is 10 s old: every 3 s.
    await advance(2_999);
    expect(polls()).toHaveLength(0);
    await advance(1);
    expect(polls()).toHaveLength(1);
    expect(polls()[0]).toEqual([EVENT_ID, getToken, { after: 1, since: expect.any(String) }]);

    await advance(7 * 60_000);
    const gaps = times.slice(1).map((t, i) => t - (times[i] ?? 0));
    const at = (t: number) => times.findIndex((x) => x >= t);
    // Under a minute since the last message: 3 s apart.
    expect(new Set(gaps.slice(0, at(50_000) - 1))).toEqual(new Set([3_000]));
    // A minute to five minutes on: 8 s apart.
    expect(new Set(gaps.slice(at(62_000), at(290_000) - 1))).toEqual(new Set([8_000]));
    // Five minutes on: 15 s apart.
    expect(new Set(gaps.slice(at(305_000)))).toEqual(new Set([15_000]));
  });

  it("starts at 15 s when the newest message is old", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.getEventChatMessages.mockResolvedValueOnce(page([msg(1, 3_600)]));
    renderChat();
    await ready();
    await advance(14_999);
    expect(polls()).toHaveLength(0);
    await advance(1);
    expect(polls()).toHaveLength(1);
  });

  it("adds what arrives and announces names only, at most once every 10 s", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages
      .mockResolvedValueOnce(page([msg(1, 10)]))
      .mockResolvedValueOnce(page([msg(2, 0, MIA, "Secret plans")]))
      .mockResolvedValueOnce(page([msg(3, 0, JO)]))
      .mockResolvedValueOnce(page([msg(4, 0, HOST)]))
      .mockResolvedValue(page([]));
    renderChat();
    const list = await ready();

    await advance(3_000);
    expect(within(list).getByText("Secret plans")).toBeInTheDocument();
    expect(status()).toHaveTextContent("New message from Mia T.");
    expect(status()).not.toHaveTextContent("Secret plans");

    // Two more within 10 s: held, then said together.
    await advance(3_000);
    await advance(3_000);
    expect(within(list).getByText("Message 4")).toBeInTheDocument();
    expect(status()).toHaveTextContent("New message from Mia T.");
    await advance(4_000);
    expect(status()).toHaveTextContent("2 new messages.");
    expect(api.markEventChatRead).toHaveBeenLastCalledWith(EVENT_ID, 4, getToken);
  });

  it("drops messages the poll says were removed", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages
      .mockResolvedValueOnce(page([msg(1, 30), msg(2, 20, JO, "Rude one")]))
      .mockResolvedValueOnce(page([], ["m2"]))
      .mockResolvedValue(page([]));
    renderChat();
    const list = await ready();
    expect(within(list).getByText("Rude one")).toBeInTheDocument();
    await advance(3_000);
    expect(within(list).queryByText("Rude one")).not.toBeInTheDocument();
    expect(within(list).getByText("Message 1")).toBeInTheDocument();
  });

  it("says when Sheltüh can't be reached, once, and clears it when a check works", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages
      .mockResolvedValueOnce(page([msg(1, 10)]))
      .mockRejectedValueOnce(new ApiError(0, "offline"))
      .mockResolvedValue(page([]));
    renderChat();
    await ready();
    await advance(3_000);
    expect(screen.getAllByText("Can’t reach Sheltüh. Trying again.").length).toBeGreaterThan(0);
    await advance(3_000);
    expect(screen.queryAllByText("Can’t reach Sheltüh. Trying again.").filter((n) => !n.closest("[role=status]"))).toHaveLength(0);
  });
});

describe("EventChat — sending", () => {
  it("shows the message at once, clears the box and keeps focus, then swaps in the server's copy", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValueOnce(page([msg(1, 600)])).mockResolvedValue(page([]));
    let resolve: (m: EventChatMessage) => void = () => undefined;
    api.sendEventChatMessage.mockReturnValue(new Promise<EventChatMessage>((r) => (resolve = r)));
    renderChat();
    const list = await ready();

    composer().focus();
    await send("  On my way  ");
    expect(composer()).toHaveValue("");
    expect(composer()).toHaveFocus();
    const pendingRow = list.querySelector("[data-pending-status='sending']");
    expect(pendingRow).toHaveTextContent("On my way");
    expect(pendingRow).toHaveTextContent("Sending…");
    expect(api.sendEventChatMessage).toHaveBeenCalledWith(EVENT_ID, { body: "On my way", clientId: expect.stringMatching(/^[0-9a-f-]{36}$/) }, getToken);

    await act(async () => resolve(msg(2, 0, { chatMemberId: "me", displayName: "Sam K.", isHost: false }, "On my way", true)));
    expect(list.querySelector("[data-pending-id]")).toBeNull();
    expect(list.querySelector("[data-message-id='m2']")).toHaveTextContent("On my way");
  });

  it("an empty box sends nothing", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    renderChat();
    await advance(0);
    await send("   ");
    expect(api.sendEventChatMessage).not.toHaveBeenCalled();
  });

  it("a failed send says Not sent; Try again resends with the same clientId (no duplicates); Delete drops it", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.sendEventChatMessage
      .mockRejectedValueOnce(new ApiError(500, "boom"))
      .mockResolvedValueOnce(msg(1, 0, { chatMemberId: "me", displayName: "Sam K.", isHost: false }, "Hello", true))
      .mockRejectedValueOnce(new ApiError(500, "boom"));
    renderChat();
    await advance(0);
    expect(screen.getByText("Be the first to say hi")).toBeInTheDocument();

    await send("Hello");
    const list = messages();
    const failed = list.querySelector<HTMLElement>("[data-pending-status='failed']");
    if (!failed) throw new Error("not failed");
    expect(failed).toHaveTextContent("Not sent.");
    expect(screen.getAllByRole("alert").some((a) => a.textContent === "Message not sent.")).toBe(true);
    const firstId = (api.sendEventChatMessage.mock.calls[0][1] as { clientId: string }).clientId;

    await act(async () => {
      fireEvent.click(within(failed).getByRole("button", { name: /Try again/ }));
    });
    expect((api.sendEventChatMessage.mock.calls[1][1] as { clientId: string }).clientId).toBe(firstId);
    expect(messages().querySelector("[data-pending-id]")).toBeNull();
    expect(within(messages()).getAllByText("Hello")).toHaveLength(1);

    await send("Again");
    const again = messages().querySelector<HTMLElement>("[data-pending-status='failed']");
    if (!again) throw new Error("not failed");
    fireEvent.click(within(again).getByRole("button", { name: /Delete/ }));
    expect(messages().querySelector("[data-pending-id]")).toBeNull();
    expect(within(messages()).queryByText("Again")).not.toBeInTheDocument();
  });

  it("a refused message shows why; Edit puts it back in the box", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.sendEventChatMessage.mockRejectedValueOnce(new ApiError(400, "Invalid", { body: "Only the host can post links." }));
    renderChat();
    await advance(0);

    await send("see example.com");
    const refused = messages().querySelector<HTMLElement>("[data-pending-status='refused']");
    if (!refused) throw new Error("not refused");
    expect(refused).toHaveTextContent("Only the host can post links.");
    fireEvent.click(within(refused).getByRole("button", { name: /Edit/ }));
    expect(composer()).toHaveValue("see example.com");
    expect(screen.queryByRole("list", { name: "Messages in the Neon Static chat" })).not.toBeInTheDocument();
  });

  it("when the room is busy, waits out the minute and then sends by itself", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.sendEventChatMessage
      // The API's Retry-After (ApiError.retryAfterMs): 30 s.
      .mockRejectedValueOnce(new ApiError(429, "Busy", undefined, { code: "busy" }, 30_000))
      .mockResolvedValueOnce(msg(1, 0, { chatMemberId: "me", displayName: "Sam K.", isHost: false }, "Queued", true));
    renderChat();
    await advance(0);

    await send("Queued");
    expect(messages().querySelector("[data-pending-status='waiting']")).toHaveTextContent("Waiting to send");
    await advance(29_000);
    expect(api.sendEventChatMessage).toHaveBeenCalledTimes(1);
    await advance(2_000);
    expect(api.sendEventChatMessage).toHaveBeenCalledTimes(2);
    expect((api.sendEventChatMessage.mock.calls[1][1] as { clientId: string }).clientId).toBe(
      (api.sendEventChatMessage.mock.calls[0][1] as { clientId: string }).clientId,
    );
    expect(messages().querySelector("[data-pending-id]")).toBeNull();
    expect(messages().querySelector("[data-message-id='m1']")).toHaveTextContent("Queued");
  });

  it("a timeout replaces the composer with when it ends", async () => {
    api.getEventChat.mockResolvedValue(state({ canPost: false, mutedUntil: "2026-11-14T10:30:00.000Z" }));
    api.getEventChatMessages.mockResolvedValue(page([]));
    renderChat();
    await advance(0);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("The host has timed you out until 9:30 pm.")).toBeInTheDocument();
  });
});

describe("EventChat — message menus", () => {
  function items() {
    return screen.getAllByRole("menuitem").map((item) => item.textContent);
  }

  it("a member: Copy, Report and Block on others'; Copy and Report on the host's; Copy and Delete on their own", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(
      page([msg(1, 60, HOST, "Doors at 8"), msg(2, 50, MIA), msg(3, 40, { chatMemberId: "me", displayName: "Sam K.", isHost: false }, "Mine", true)]),
    );
    renderChat();
    await ready();

    fireEvent.click(moreFor("m2"));
    expect(screen.getByRole("menu", { name: "Message options" })).toBeInTheDocument();
    expect(items()).toEqual(["Copy text", "Report message", "Block Mia T."]);
    expect(screen.getAllByRole("menuitem")[0]).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(moreFor("m2")).toHaveFocus();

    fireEvent.click(moreFor("m1"));
    expect(items()).toEqual(["Copy text", "Report message"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    fireEvent.click(moreFor("m3"));
    expect(items()).toEqual(["Copy text", "Delete message"]);
  });

  it("arrow keys move through the menu and wrap", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    renderChat();
    await ready();
    fireEvent.click(moreFor("m1"));
    const menu = screen.getByRole("menu");
    const [first, , last] = screen.getAllByRole("menuitem");
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(menu, { key: "End" });
    expect(last).toHaveFocus();
  });

  it("Report: a reason is required; sends the message id and reason; thanks them and offers Block", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    api.reportEventChatMessage.mockResolvedValue({ reportId: "r1", createdAt: "2026-11-14T10:00:00.000Z" });
    renderChat();
    await ready();

    fireEvent.click(moreFor("m1"));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Report message" }));
    });
    const dialog = screen.getByRole("dialog", { name: "Report message" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    expect(within(dialog).getByText("Choose a reason.")).toBeInTheDocument();
    expect(api.reportEventChatMessage).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByLabelText("Spam or a scam"));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    });
    expect(api.reportEventChatMessage).toHaveBeenCalledWith({ chatMessageId: "m1", reason: "spam" }, getToken);
    const done = screen.getByRole("dialog", { name: "Thanks for reporting it" });
    expect(within(done).getByRole("button", { name: "Block Mia T." })).toBeInTheDocument();
  });

  it("Delete your own message asks first, then removes it", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60, { chatMemberId: "me", displayName: "Sam K.", isHost: false }, "Oops", true)]));
    api.deleteEventChatMessage.mockResolvedValue(undefined);
    renderChat();
    const list = await ready();

    fireEvent.click(moreFor("m1"));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete message" }));
    });
    const dialog = screen.getByRole("dialog", { name: "Delete this message?" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    });
    expect(api.deleteEventChatMessage).toHaveBeenCalledWith(EVENT_ID, "m1", getToken);
    expect(within(list).queryByText("Oops")).not.toBeInTheDocument();
  });
});

describe("EventChat — the host", () => {
  it("hides a message at once (Hidden by you) and can unhide it; a later poll's removal of it doesn't take it away; no Block", async () => {
    api.getEventChat.mockResolvedValue(state({ isHost: true, chatMemberId: "host" }));
    api.getEventChatMessages
      .mockResolvedValueOnce(page([msg(1, 600, JO, "Buy my stuff")]))
      .mockResolvedValueOnce(page([], ["m1"]))
      .mockResolvedValue(page([]));
    api.hideEventChatMessage.mockResolvedValue(msg(1, 600, JO, "Buy my stuff"));
    api.unhideEventChatMessage.mockResolvedValue(msg(1, 600, JO, "Buy my stuff"));
    renderChat();
    const list = await ready();

    fireEvent.click(moreFor("m1"));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy text",
      "Hide message",
      "Time out Jo",
      "Report message",
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Hide message" }));
    });
    expect(api.hideEventChatMessage).toHaveBeenCalledWith(EVENT_ID, "m1", {}, getToken);
    const row = list.querySelector<HTMLElement>("[data-message-id='m1']");
    if (!row) throw new Error("gone");
    expect(row).toHaveTextContent("Hidden by you.");
    expect(status()).toHaveTextContent("Message hidden.");
    // Focus stays on the message's More.
    expect(document.activeElement).toBe(moreFor("m1"));

    await advance(15_000);
    expect(list.querySelector("[data-message-id='m1']")).toHaveTextContent("Hidden by you.");

    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: /Unhide/ }));
    });
    expect(api.unhideEventChatMessage).toHaveBeenCalledWith(EVENT_ID, "m1", {}, getToken);
    expect(list.querySelector("[data-message-id='m1']")).not.toHaveTextContent(/Hidden/);
  });

  it("times someone out for the choice made", async () => {
    api.getEventChat.mockResolvedValue(state({ isHost: true, chatMemberId: "host" }));
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 600, JO)]));
    api.muteEventChatMember.mockResolvedValue({ chatMemberId: "jo", mutedUntil: "2026-11-14T11:00:00.000Z" });
    renderChat();
    await ready();

    fireEvent.click(moreFor("m1"));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Time out Jo" }));
    });
    const dialog = screen.getByRole("dialog", { name: "Time out Jo?" });
    fireEvent.click(within(dialog).getByLabelText("1 hour"));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Time out" }));
    });
    expect(api.muteEventChatMember).toHaveBeenCalledWith(EVENT_ID, "jo", { minutes: 60 }, getToken);
  });
});

describe("EventChat — joining", () => {
  it("not in it yet: the join sheet opens with the rules; Join chat joins and shows the messages", async () => {
    api.getEventChat.mockResolvedValue(state({ member: false, canJoin: true, canPost: false, chatMemberId: undefined }));
    api.getMyProfile.mockResolvedValue({ displayName: "Sam K.", suspended: false, createdAt: "", updatedAt: "" });
    api.joinEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    renderChat();
    await advance(0);

    const dialog = screen.getByRole("dialog", { name: "Join the chat" });
    expect(within(dialog).getByText("Sam K.")).toBeInTheDocument();
    expect(within(dialog).getByRole("list", { name: "Community rules" })).toBeInTheDocument();
    expect(within(dialog).getByText(/Chat is read-only from .+ and deleted on .+\./)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Join chat" }));
    });
    expect(api.joinEventChat).toHaveBeenCalledWith(EVENT_ID, getToken);
    expect(screen.queryByRole("dialog", { name: "Join the chat" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Messages in the Neon Static chat" })).toBeInTheDocument();
    expect(status()).toHaveTextContent("You’ve joined the chat.");
  });

  it("a 503 (chat switched off for Sheltüh) shows it isn't available, with no composer", async () => {
    api.getEventChat.mockRejectedValue(new ApiError(503, "Event chat is off.", undefined, { code: "event_chat_off" }));
    renderChat();
    await advance(0);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/isn’t available|not available/);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

const ME = { chatMemberId: "me", displayName: "Sam K.", isHost: false };

/** Below 640: menus are bottom sheets. */
function narrow() {
  window.matchMedia = ((query: string) => ({
    matches: !query.includes("min-width"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

describe("EventChat — starting again and what polls say", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it.each([
    ["a page says reload: true", () => api.getEventChatMessages.mockResolvedValueOnce({ ...page([]), reload: true })],
    [
      "a poll is 400 since_out_of_range",
      () => api.getEventChatMessages.mockRejectedValueOnce(new ApiError(400, "Too old", undefined, { code: "since_out_of_range" })),
    ],
  ])("when %s, loads the newest page again (no after or since), replacing what's shown", async (_label, arrange) => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValueOnce(page([msg(1, 10)]));
    arrange();
    api.getEventChatMessages.mockResolvedValue(page([msg(40, 5), msg(41, 4)]));
    renderChat();
    await ready();
    await advance(3_000);
    const lastLoad = api.getEventChatMessages.mock.calls.at(-1);
    expect(lastLoad?.[2]).toEqual({});
    expect(messages().querySelector("[data-message-id='m1']")).toBeNull();
    expect(messages().querySelector("[data-message-id='m41']")).toHaveTextContent("Message 41");
  });

  it("a poll's 404 reads the state again: their ticket has gone, so the chat says so", async () => {
    api.getEventChat
      .mockResolvedValueOnce(state())
      .mockResolvedValue(state({ member: false, canJoin: false, canPost: false, joinBlocked: "no_ticket" }));
    api.getEventChatMessages.mockResolvedValueOnce(page([msg(1, 10)])).mockRejectedValue(new ApiError(404, "Not found"));
    renderChat();
    await ready();
    await advance(3_000);
    expect(api.getEventChat).toHaveBeenCalledTimes(2);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent("This chat isn’t available");
    expect(document.activeElement).toBe(heading);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("a 429 on a poll says Too many requests, waiting (not Can't reach), and waits out its Retry-After", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages
      .mockResolvedValueOnce(page([msg(1, 10)]))
      .mockRejectedValueOnce(new ApiError(429, "Slow down", undefined, undefined, 40_000))
      .mockResolvedValue(page([]));
    renderChat();
    await ready();
    await advance(3_000);
    const thread = screen.getByRole("region", { name: "Messages" });
    expect(within(thread).getByText("Too many requests, waiting.")).toBeInTheDocument();
    expect(screen.queryByText(/Can’t reach/)).not.toBeInTheDocument();
    expect(status()).toHaveTextContent("Too many requests, waiting.");
    const after429 = polls().length;
    await advance(39_000);
    expect(polls()).toHaveLength(after429);
    await advance(5_000);
    expect(polls().length).toBeGreaterThan(after429);
    expect(within(thread).queryByText("Too many requests, waiting.")).not.toBeInTheDocument();
  });

  it("your message arriving in a poll before its send answers shows once", async () => {
    api.getEventChat.mockResolvedValue(state());
    let answer: (m: EventChatMessage) => void = () => undefined;
    api.sendEventChatMessage.mockReturnValueOnce(new Promise<EventChatMessage>((resolve) => (answer = resolve)));
    const copy = msg(1, 0, ME, "On my way", true);
    api.getEventChatMessages.mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([copy])).mockResolvedValue(page([]));
    renderChat();
    await advance(0);
    await send("On my way");
    expect(messages().querySelector("[data-pending-status='sending']")).toHaveTextContent("On my way");
    await advance(15_000);
    expect(messages().querySelector("[data-pending-id]")).toBeNull();
    expect(within(messages()).getAllByText("On my way")).toHaveLength(1);
    await act(async () => {
      answer(copy);
    });
    expect(within(messages()).getAllByText("On my way")).toHaveLength(1);
  });
});

describe("EventChat — focus and sheets", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("below 640 a message's menu is a sheet titled with the name and first line, with Cancel; the backdrop closes it too", async () => {
    narrow();
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60, MIA, "See you at the bar\nsecond line")]));
    renderChat();
    await ready();
    const more = moreFor("m1");
    fireEvent.click(more);
    const sheet = screen.getByRole("dialog", { name: "Mia T." });
    expect(within(sheet).getByText("See you at the bar")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(more);

    fireEvent.click(more);
    const again = screen.getByRole("dialog", { name: "Mia T." });
    fireEvent.click(again, { clientX: 500, clientY: -20 });
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(more);
  });

  it("the header's More is More chat options; Community rules gives focus back to it when closed", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    renderChat();
    await advance(0);
    const options = screen.getByRole("button", { name: "More chat options" });
    fireEvent.click(options);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Community rules" }));
    });
    const rules = screen.getByRole("dialog", { name: "Community rules" });
    await act(async () => {
      fireEvent.click(within(rules).getByRole("button", { name: "Close" }));
    });
    expect(document.activeElement).toBe(options);
  });

  it("Copy text gives focus back to the message's More", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    renderChat();
    await ready();
    fireEvent.click(moreFor("m1"));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy text" }));
    });
    expect(writeText).toHaveBeenCalledWith("Message 1");
    expect(document.activeElement).toBe(moreFor("m1"));
    expect(status()).toHaveTextContent("Copied.");
  });

  it("a send refused because they're timed out: the closed bar takes focus and says why", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.sendEventChatMessage.mockRejectedValueOnce(
      new ApiError(403, "Paused", undefined, { code: "muted", mutedUntil: "2026-11-14T10:30:00.000Z" }),
    );
    renderChat();
    await advance(0);
    await send("Hey");
    await advance(0);
    const bar = screen.getByText("The host has timed you out until 9:30 pm.");
    expect(document.activeElement).toBe(bar);
    expect(screen.getAllByRole("alert").some((a) => a.textContent === "Message not sent. The host has timed you out until 9:30 pm.")).toBe(true);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("an inline Try again that works puts focus back in the composer", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.sendEventChatMessage
      .mockRejectedValueOnce(new ApiError(500, "boom"))
      .mockResolvedValueOnce(msg(1, 0, ME, "Hello", true));
    renderChat();
    await advance(0);
    await send("Hello");
    const failed = messages().querySelector<HTMLElement>("[data-pending-status='failed']");
    if (!failed) throw new Error("not failed");
    const retry = within(failed).getByRole("button", { name: /^Try again\s*sending “Hello”$/ });
    expect(within(failed).getByRole("button", { name: /^Delete\s*unsent message “Hello”$/ })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(retry);
    });
    await advance(0);
    expect(document.activeElement).toBe(composer());
  });

  it("closing the join sheet that opened by itself puts focus on Join chat", async () => {
    api.getEventChat.mockResolvedValue(state({ member: false, canJoin: true, canPost: false, chatMemberId: undefined }));
    api.getMyProfile.mockResolvedValue({ displayName: "Sam K.", suspended: false, createdAt: "", updatedAt: "" });
    renderChat();
    await advance(0);
    const dialog = screen.getByRole("dialog", { name: "Join the chat" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Join chat" }));
  });

  it("the live regions stay the same elements across a view change (leaving the chat)", async () => {
    api.getEventChat.mockResolvedValueOnce(state()).mockResolvedValue(state({ member: false, canJoin: true, canPost: false }));
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    api.leaveEventChat.mockResolvedValue(undefined);
    api.getMyProfile.mockResolvedValue({ displayName: "Sam K.", suspended: false, createdAt: "", updatedAt: "" });
    renderChat();
    await ready();
    const region = status();
    fireEvent.click(screen.getByRole("button", { name: "More chat options" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Leave chat" }));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: "Leave the chat?" })).getByRole("button", { name: "Leave" }));
    });
    await advance(0);
    expect(screen.getByRole("button", { name: "Join chat" })).toBeInTheDocument();
    expect(status()).toBe(region);
    expect(region).toHaveTextContent("You’ve left the chat.");
  });

  it("the report sheet: no doubled full stop after a name, a 1000-character details box", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    renderChat();
    await ready();
    fireEvent.click(moreFor("m1"));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Report message" }));
    });
    const dialog = screen.getByRole("dialog", { name: "Report message" });
    expect(within(dialog).getByText("We won’t tell Mia T. If someone is in danger, call 000.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    const radio = within(dialog).getByLabelText("Spam or a scam");
    expect(radio).toHaveAccessibleDescription("Choose a reason.");
    const details = within(dialog).getByRole("textbox", { name: /Details/ });
    fireEvent.change(details, { target: { value: "x".repeat(990) } });
    expect(within(dialog).getByText(/990\/1000/)).toBeInTheDocument();
  });
});

describe("EventChat — an expired session", () => {
  it("a send's 401: sign in again over the composer, the message waits, then goes with the same clientId", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.sendEventChatMessage
      .mockRejectedValueOnce(new ApiError(401, "Expired"))
      .mockResolvedValueOnce(msg(1, 0, ME, "Still here", true));
    renderChat();
    await advance(0);
    await send("Still here");
    await advance(0);
    expect(screen.getByText(/Your session has expired\. Sign in again to send your message/)).toBeInTheDocument();
    expect(messages().querySelector("[data-pending-status='session']")).toHaveTextContent("Waiting to send");
    // No polling while signed out.
    const before = polls().length;
    await advance(30_000);
    expect(polls()).toHaveLength(before);

    await act(async () => {
      reauth.signIn();
    });
    await advance(0);
    const [first, second] = api.sendEventChatMessage.mock.calls.map((call) => (call[1] as { clientId: string }).clientId);
    expect(second).toBe(first);
    expect(messages().querySelector("[data-pending-id]")).toBeNull();
    expect(screen.queryByText(/Your session has expired/)).not.toBeInTheDocument();
    expect(document.activeElement).toBe(composer());
  });

  it("a 401 loading the chat: sign in again right there, then it loads", async () => {
    api.getEventChat.mockRejectedValueOnce(new ApiError(401, "Expired")).mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    renderChat();
    await advance(0);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Your session has expired");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    await act(async () => {
      reauth.signIn();
    });
    await advance(0);
    expect(messages().querySelector("[data-message-id='m1']")).toBeInTheDocument();
  });

  it("a report's 401: sign in again in the sheet, keeping the reason", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([msg(1, 60)]));
    api.reportEventChatMessage.mockRejectedValueOnce(new ApiError(401, "Expired")).mockResolvedValueOnce({ reportId: "r1", createdAt: "" });
    renderChat();
    await ready();
    fireEvent.click(moreFor("m1"));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Report message" }));
    });
    const dialog = screen.getByRole("dialog", { name: "Report message" });
    fireEvent.click(within(dialog).getByLabelText("Spam or a scam"));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    });
    expect(within(dialog).getByText(/Sign in again to send your report/)).toBeInTheDocument();
    await act(async () => {
      reauth.signIn();
    });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Send report" }));
    expect(within(dialog).getByLabelText("Spam or a scam")).toBeChecked();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    });
    expect(screen.getByRole("dialog", { name: "Thanks for reporting it" })).toBeInTheDocument();
  });
});

describe("EventChat — an unconfirmed email", () => {
  it("joining says so with Send code, which sends a code and then offers Enter the code", async () => {
    const resendConfirmationCode = vi.fn().mockResolvedValue(undefined);
    authStub.value = { configured: true, status: "signed-in", email: "sam@example.com", resendConfirmationCode };
    api.getEventChat.mockResolvedValue(state({ member: false, canJoin: true, canPost: false, chatMemberId: undefined }));
    api.getMyProfile.mockResolvedValue({ displayName: "Sam K.", suspended: false, createdAt: "", updatedAt: "" });
    api.joinEventChat.mockRejectedValueOnce(new ApiError(403, "Verify your email address first."));
    renderChat();
    await advance(0);
    const dialog = screen.getByRole("dialog", { name: "Join the chat" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Join chat" }));
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Confirm your email to join. We’ll send you a code.");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Send code" }));
    });
    await advance(0);
    expect(resendConfirmationCode).toHaveBeenCalledWith("sam@example.com", undefined);
    expect(within(dialog).getByText("We’ve sent a code to sam@example.com.")).toBeInTheDocument();
    const enter = within(dialog).getByRole("link", { name: "Enter the code" });
    expect(enter.getAttribute("href")).toMatch(/^\/verify\?email=sam%40example\.com&next=%2Fmessages%2Fevents%2Fe1/);
  });

  it("a send refused for it: the closed bar says Confirm your email to post, with Send code", async () => {
    authStub.value = { configured: true, status: "signed-in", email: "sam@example.com", resendConfirmationCode: vi.fn() };
    api.getEventChat.mockResolvedValue(state());
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.sendEventChatMessage.mockRejectedValueOnce(new ApiError(403, "Verify your email address first."));
    renderChat();
    await advance(0);
    await send("Hi");
    await advance(0);
    expect(document.activeElement).toHaveTextContent("Confirm your email to post.");
    expect(screen.getByRole("button", { name: "Send code" })).toBeInTheDocument();
  });
});

describe("EventChat — the album's ways in", () => {
  const album = (over: Partial<EventAlbumSummary> = {}): EventAlbumSummary => ({
    enabled: true,
    locked: false,
    uploadsOpenAt: "2026-11-14T08:00:00.000Z",
    uploadsCloseAt: "2026-11-17T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    photoCount: 2,
    yourPhotoCount: 0,
    uploadsLeft: 30,
    canUpload: true,
    ...over,
  });
  const photo = (seq: number, caption?: string): EventPhoto => ({
    photoId: `p${seq}`,
    seq,
    width: 100,
    height: 100,
    ...(caption ? { caption } : {}),
    addedAt: "2026-11-14T10:00:00.000Z",
    uploader: MIA,
    fromYou: false,
    thumbUrl: `https://r2.example/p${seq}/thumb.webp`,
    fullUrl: `https://r2.example/p${seq}/full.jpg`,
    downloadUrl: "/api/x",
  });

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "1");
    api.getEventChatMessages.mockResolvedValue(page([]));
    albumApi.getEventAlbum.mockResolvedValue({ items: [photo(2, "Doors at 8"), photo(1)], hasMore: false, removedSince: [], serverTime: "" });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("a member: Photos in the header, and the rail's strip and See all photos, each to the album", async () => {
    api.getEventChat.mockResolvedValue(state({}, { album: album() }));
    renderChat();
    await advance(0);
    expect(screen.getByRole("link", { name: "Photos" })).toHaveAttribute("href", "/messages/events/e1/photos?event=neon-static");
    const rail = screen.getByRole("complementary", { name: "About this event" });
    expect(within(rail).getByText("2 photos")).toBeInTheDocument();
    expect(within(rail).getByRole("link", { name: "See all photos" })).toHaveAttribute("href", "/messages/events/e1/photos?event=neon-static");
    expect(within(rail).getByRole("link", { name: "Doors at 8" })).toHaveAttribute("href", "/messages/events/e1/photos?event=neon-static&photo=p2");
    expect(within(rail).getByRole("link", { name: "Photo by Mia T." })).toBeInTheDocument();
    expect(albumApi.getEventAlbum).toHaveBeenCalledTimes(1);
  });

  it("the strip is read only once the rail is on screen, and a photo hidden from members is marked in it", async () => {
    // A narrow chat: the rail is laid out at width 0 (a container query) until it's wide enough.
    let report: (width: number) => void = () => undefined;
    class FakeResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {
        report = (width) => this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    albumApi.getEventAlbum.mockResolvedValue({
      items: [{ ...photo(2, "Doors at 8"), hidden: true }, photo(1)],
      hasMore: false,
      removedSince: [],
      serverTime: "",
    });
    api.getEventChat.mockResolvedValue(state({ isHost: true }, { album: album() }));
    renderChat();
    await advance(0);
    await act(async () => report(0));
    await advance(0);
    expect(albumApi.getEventAlbum).not.toHaveBeenCalled();
    await act(async () => report(280));
    await advance(0);
    expect(albumApi.getEventAlbum).toHaveBeenCalledTimes(1);
    const rail = screen.getByRole("complementary", { name: "About this event" });
    const hidden = within(rail).getByRole("link", { name: "Doors at 8, hidden from members" });
    expect(within(hidden).queryByRole("img")).toBeNull();
    expect(within(hidden).getByText("Hidden")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("no way in without an album, with photos off for members, or with viewing switched off on the web", async () => {
    api.getEventChat.mockResolvedValue(state());
    const view = renderChat();
    await advance(0);
    expect(screen.queryByRole("link", { name: "Photos" })).toBeNull();
    view.unmount();

    api.getEventChat.mockResolvedValue(state({}, { album: album({ enabled: false }) }));
    const off = renderChat();
    await advance(0);
    expect(screen.queryByRole("link", { name: "Photos" })).toBeNull();
    off.unmount();

    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "");
    api.getEventChat.mockResolvedValue(state({}, { album: album() }));
    renderChat();
    await advance(0);
    expect(screen.queryByRole("link", { name: "Photos" })).toBeNull();
    expect(albumApi.getEventAlbum).not.toHaveBeenCalled();
  });

  it("the host's Chat settings has Photos on, applied at once", async () => {
    api.getEventChat.mockResolvedValue(state({ isHost: true }, { album: album({ photoCount: 0 }) }));
    albumApi.setEventAlbumSettings.mockResolvedValue({ eventId: EVENT_ID, enabled: false, locked: false });
    renderChat();
    await advance(0);
    // No photos yet: the rail says so, and nothing is read for the strip.
    expect(within(screen.getByRole("complementary", { name: "About this event" })).getByText("No photos yet.")).toBeInTheDocument();
    expect(albumApi.getEventAlbum).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "More chat options" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Chat settings" }));
    });
    const sheet = screen.getByRole("dialog", { name: "Chat settings" });
    expect(within(sheet).getAllByRole("switch").map((s) => s.getAttribute("aria-labelledby"))).toEqual(["chat-settings-on", "chat-settings-photos"]);
    const photos = within(sheet).getByRole("switch", { name: "Photos on" });
    expect(photos).toHaveAttribute("aria-checked", "true");
    await act(async () => {
      fireEvent.click(photos);
    });
    await advance(0);
    expect(albumApi.setEventAlbumSettings).toHaveBeenCalledWith(EVENT_ID, false, getToken);
    expect(within(sheet).getByRole("switch", { name: "Photos on" })).toHaveAttribute("aria-checked", "false");
    expect(status()).toHaveTextContent("Photos are off.");
  });
});

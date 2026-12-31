// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventChat from "@/components/event-chat/EventChat";
import { ApiError } from "@/lib/api/client";
import type { EventChatMe, EventChatMessage, EventChatMessagePage, EventChatState } from "@/lib/api/types";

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
vi.mock("@/lib/api/public-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/public-events")>()),
  getPublicEventBySlug: (...args: unknown[]) => api.getPublicEventBySlug(...args),
}));
vi.mock("@/lib/api/profiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/profiles")>()),
  getMyProfile: (...args: unknown[]) => api.getMyProfile(...args),
  saveMyProfile: (...args: unknown[]) => api.saveMyProfile(...args),
}));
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
    api.getEventChatMessages.mockResolvedValue(page([]));
    api.getEventChatMessages.mockResolvedValueOnce(page([msg(1, 10)]));
    renderChat();
    await ready();

    // The last message is 10 s old: every 3 s.
    await advance(2_999);
    expect(polls()).toHaveLength(0);
    await advance(1);
    expect(polls()).toHaveLength(1);
    expect(polls()[0]).toEqual([EVENT_ID, getToken, { after: 1, since: expect.any(String) }]);

    // A minute on with nothing new: every 8 s.
    await advance(60_000);
    const atMinute = polls().length;
    await advance(7_999);
    expect(polls()).toHaveLength(atMinute);
    await advance(1);
    expect(polls()).toHaveLength(atMinute + 1);

    // Five minutes on: every 15 s.
    await advance(5 * 60_000);
    const atFive = polls().length;
    await advance(14_999);
    expect(polls()).toHaveLength(atFive);
    await advance(1);
    expect(polls()).toHaveLength(atFive + 1);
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
      .mockRejectedValueOnce(new ApiError(429, "Busy", undefined, { code: "busy", retryAfterSeconds: 30 }))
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
  it("hides a message at once and can unhide it; a later poll's removal of it doesn't take it away", async () => {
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
      "Block Jo",
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Hide message" }));
    });
    expect(api.hideEventChatMessage).toHaveBeenCalledWith(EVENT_ID, "m1", {}, getToken);
    const row = list.querySelector<HTMLElement>("[data-message-id='m1']");
    if (!row) throw new Error("gone");
    expect(row).toHaveTextContent("Hidden from members.");
    expect(status()).toHaveTextContent("Message hidden.");

    await advance(15_000);
    expect(list.querySelector("[data-message-id='m1']")).toHaveTextContent("Hidden from members.");

    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: /Unhide/ }));
    });
    expect(api.unhideEventChatMessage).toHaveBeenCalledWith(EVENT_ID, "m1", {}, getToken);
    expect(list.querySelector("[data-message-id='m1']")).not.toHaveTextContent("Hidden from members.");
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

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ThreadPageContent } from "@/components/messages/MessagesPages";
import { UnreadProvider } from "@/components/messages/UnreadProvider";
import { ApiError } from "@/lib/api/client";
import type { ConversationSummary, MessagePage, MessageRecord } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const api = {
  getMessages: vi.fn(),
  sendMessage: vi.fn(),
  markConversationRead: vi.fn(),
  declineConversation: vi.fn(),
  blockMember: vi.fn(),
  unblockMember: vi.fn(),
  reportMember: vi.fn(),
  getUnreadCount: vi.fn(),
};
vi.mock("@/lib/api/messages", () => ({
  getMessages: (...args: unknown[]) => api.getMessages(...args),
  sendMessage: (...args: unknown[]) => api.sendMessage(...args),
  markConversationRead: (...args: unknown[]) => api.markConversationRead(...args),
  declineConversation: (...args: unknown[]) => api.declineConversation(...args),
  blockMember: (...args: unknown[]) => api.blockMember(...args),
  unblockMember: (...args: unknown[]) => api.unblockMember(...args),
  reportMember: (...args: unknown[]) => api.reportMember(...args),
  getUnreadCount: (...args: unknown[]) => api.getUnreadCount(...args),
}));

// jsdom has no modal dialogs: give <dialog> what a browser would.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

let visibility: DocumentVisibilityState = "visible";
beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.markConversationRead.mockResolvedValue(undefined);
  api.getUnreadCount.mockResolvedValue({ count: 0 });
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function conversation(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    conversationId: "c1",
    otherDisplayName: "Sam K.",
    status: "active",
    event: { title: "Neon Static", slug: "neon-static" },
    lastMessage: { preview: "Hi", sentAt: "2026-09-26T09:03:00.000Z", fromYou: false },
    unread: false,
    ...overrides,
  };
}

function msg(id: number, fromYou = false, body = `Message ${id}`): MessageRecord {
  return { messageId: String(id), body, sentAt: new Date(Date.UTC(2026, 8, 26, 9, id)).toISOString(), fromYou };
}

function page(items: MessageRecord[], conv: ConversationSummary = conversation(), hasMore = false): MessagePage {
  return { conversation: conv, items, hasMore };
}

function renderThread(auth: AuthContextValue = fakeAuthValue(), { withUnread = false } = {}) {
  const content = <ThreadPageContent conversationId="c1" />;
  return render(<FakeAuthProvider value={auth}>{withUnread ? <UnreadProvider>{content}</UnreadProvider> : content}</FakeAuthProvider>);
}

async function ready() {
  return screen.findByRole("list", { name: "Messages with Sam K." });
}

function composer() {
  return screen.getByRole("textbox", { name: /Message Sam K\.|Reply to Sam K\. to accept/ });
}

function liveRegion() {
  const regions = screen.getAllByRole("status");
  const region = regions.find((r) => r.classList.contains("sr-only"));
  if (!region) throw new Error("no live region");
  return region;
}

async function type(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
}

describe("Thread — loading and reading", () => {
  it("shows loading, then messages oldest first, rendered as plain text with line breaks and no links", async () => {
    api.getMessages.mockResolvedValue(
      page([
        msg(1, false, "<script>window.pwned = true</script><b>bold?</b>"),
        msg(2, true, "line one\nline two"),
        msg(3, false, "see https://example.com/a-very-long-url"),
      ]),
    );
    renderThread();
    expect(screen.getByRole("progressbar", { name: "Loading the conversation" })).toBeInTheDocument();
    const list = await ready();
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.dataset.messageId)).toEqual(["1", "2", "3"]);

    // Markup in a message is text, not HTML.
    expect(within(list).getByText("<script>window.pwned = true</script><b>bold?</b>")).toBeInTheDocument();
    expect(list.querySelector("script, b")).toBeNull();
    expect((window as unknown as { pwned?: boolean }).pwned).toBeUndefined();
    // Line breaks are kept (pre-wrap), long words wrap, and URLs aren't linked.
    const multiline = within(items[1]).getByText(/line one/);
    expect(multiline.textContent).toBe("line one\nline two");
    expect(multiline).toHaveClass("whitespace-pre-wrap", "break-words");
    expect(within(list).queryAllByRole("link")).toHaveLength(0);
    // Who said what, for screen readers.
    expect(items[0]).toHaveTextContent(/^Sam K\.:/);
    expect(items[1]).toHaveTextContent(/^You:/);

    expect(screen.getByRole("heading", { level: 1, name: "Sam K." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Neon Static" })).toHaveAttribute("href", "/events/neon-static");
    expect(api.getMessages).toHaveBeenCalledWith("c1", expect.any(Function));
  });

  it("a conversation that isn't there (404) says so generically, never why", async () => {
    api.getMessages.mockRejectedValue(new ApiError(404, "Conversation not found."));
    renderThread();
    const heading = await screen.findByRole("heading", { name: "This conversation isn’t available" });
    const text = heading.parentElement?.textContent ?? "";
    expect(text).toContain("This person can’t be messaged any more, or the conversation was removed.");
    expect(text).not.toMatch(/block|declin|suspend/i);
    expect(screen.queryByRole("textbox")).toBeNull();
    // In the thread's panel; the way back is the conversation list beside it (MessagesFrame).
    expect(heading.closest("div.rounded-card.border")).not.toBeNull();
  });

  it("explains a 403 (unverified email) and Try again reloads", async () => {
    api.getMessages.mockRejectedValueOnce(new ApiError(403, "Verify your email address first."));
    renderThread();
    expect(await screen.findByRole("alert")).toHaveTextContent("Verify your email address first.");
    api.getMessages.mockResolvedValueOnce(page([msg(1)]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await ready();
    expect(api.getMessages).toHaveBeenCalledTimes(2);
  });

  it("shows a generic load error for anything else", async () => {
    api.getMessages.mockRejectedValue(new ApiError(500, "Internal detail"));
    renderThread();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t load this conversation.");
    expect(alert).not.toHaveTextContent("Internal detail");
  });

  it("signed out: offers Sign in, coming back to this conversation", () => {
    renderThread(fakeAuthValue({ status: "signed-out", email: undefined }));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fmessages%2Fc1");
    expect(api.getMessages).not.toHaveBeenCalled();
  });

  it("demo mode: an id that isn't a sample conversation isn't available, with no API calls", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderThread(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("heading", { level: 1, name: "This conversation isn’t available" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("marks an unread conversation read up to the newest message shown, and refreshes the nav count", async () => {
    api.getMessages.mockResolvedValue(page([msg(1), msg(2)], conversation({ unread: true })));
    renderThread(fakeAuthValue(), { withUnread: true });
    await ready();
    await waitFor(() => expect(api.markConversationRead).toHaveBeenCalledWith("c1", expect.any(Function), "2"));
    // Once on mount, and again after marking read.
    await waitFor(() => expect(api.getUnreadCount).toHaveBeenCalledTimes(2));
  });

  it("doesn't mark read a conversation opened in a background tab", async () => {
    visibility = "hidden";
    api.getMessages.mockResolvedValue(page([msg(1)], conversation({ unread: true })));
    renderThread();
    await ready();
    expect(api.markConversationRead).not.toHaveBeenCalled();
  });
});

describe("Thread — sending", () => {
  beforeEach(() => {
    api.getMessages.mockResolvedValue(page([msg(1), msg(2, true)]));
  });

  it("sends, shows the message, clears and refocuses the box, and announces it", async () => {
    api.sendMessage.mockResolvedValue(msg(3, true, "Hello there"));
    renderThread();
    const list = await ready();
    await type("  Hello there  ");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const sent = await within(list).findByText("Hello there");
    expect(api.sendMessage).toHaveBeenCalledWith("c1", "Hello there", expect.any(Function));
    expect(sent.closest("li")?.dataset.messageId).toBe("3");
    await waitFor(() => expect(composer()).toHaveFocus());
    expect(composer()).toHaveValue("");
    expect(liveRegion()).toHaveTextContent("Message sent.");
  });

  it("checks the message before sending: blank or over 1,000 characters", async () => {
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const box = composer();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveAccessibleDescription(expect.stringContaining("Write a message."));
    expect(box).toHaveFocus();

    await type("é".repeat(1001));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(composer()).toHaveAccessibleDescription(expect.stringContaining("Keep it to 1,000 characters or fewer."));
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("shows the API's field error on the box and keeps the draft (400)", async () => {
    api.sendMessage.mockRejectedValue(
      new ApiError(400, "Invalid", { body: "Messages can't stack accents or other marks on one character." }),
    );
    renderThread();
    await ready();
    await type("Z̵̢̛a̶l̸g̷o̴");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(composer()).toHaveAccessibleDescription(expect.stringContaining("can't stack accents")),
    );
    await waitFor(() => expect(composer()).toHaveFocus());
    expect(composer()).toHaveValue("Z̵̢̛a̶l̸g̷o̴");
  });

  it.each([
    [new ApiError(429, "You're sending messages too quickly."), "You’ve sent a lot of messages in the last hour. Take a break and try again a bit later."],
    [new ApiError(403, "Your profile can't send messages right now."), "Your profile can't send messages right now."],
    [new ApiError(0, "Couldn't reach the server. Check your connection and try again."), "Couldn't reach the server."],
    [new ApiError(500, "db exploded"), "Couldn’t send that. Try again."],
    [new ApiError(413, "Request body too large."), "Couldn’t send that. Try again."],
  ])("maps %s to a focused notice (read once: not an alert too) and keeps the draft", async (error, expected) => {
    api.sendMessage.mockRejectedValue(error);
    renderThread();
    await ready();
    await type("Still here");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const notice = (await screen.findByText(expected, { exact: false })).closest("[tabindex='-1']");
    await waitFor(() => expect(notice).toHaveFocus());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(composer()).toHaveValue("Still here");
  });

  it.each([
    ["an expired session", new SessionExpiredError()],
    ["a 401", new ApiError(401, "Sign in first.")],
  ])("%s: sign in again right here, as the same account, and the draft is kept", async (_label, error) => {
    const signIn = vi.fn().mockResolvedValue(undefined);
    api.sendMessage.mockRejectedValueOnce(error).mockResolvedValueOnce(msg(9, true, "Hi again"));
    renderThread(fakeAuthValue({ email: "mia@example.com", signIn }));
    await ready();
    await type("Hi again");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const notice = (await screen.findByText(/Your session has expired\. Sign in again to send your message/)).closest(
      "[tabindex='-1']",
    );
    await waitFor(() => expect(notice).toHaveFocus());
    // No link away from the page: the sign-in is inline, locked to this account.
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.getByLabelText("Email")).toHaveValue("mia@example.com");
    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly");
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("mia@example.com", "hunter2", undefined));
    await waitFor(() => expect(screen.queryByText(/Your session has expired/)).toBeNull());
    expect(composer()).toHaveValue("Hi again");
    await waitFor(() => expect(composer()).toHaveFocus());
  });

  it("a field error from Ctrl/Cmd+Enter (focus already in the box) is announced; from the button, focus moves instead", async () => {
    renderThread();
    await ready();
    composer().focus();
    fireEvent.keyDown(composer(), { key: "Enter", ctrlKey: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("Write a message.");
    expect(composer()).toHaveFocus();

    await type("x");
    await type("");
    screen.getByRole("button", { name: "Send" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(composer()).toHaveFocus());
    expect(composer()).toHaveAccessibleDescription(expect.stringContaining("Write a message."));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an API field error about anything but the message isn't put on the box", async () => {
    api.sendMessage.mockRejectedValue(new ApiError(400, "Invalid", { conversationId: "Invalid id." }));
    renderThread();
    await ready();
    await type("Hello");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Couldn’t send that. Try again.")).toBeInTheDocument();
    expect(composer()).not.toHaveAttribute("aria-invalid");
    expect(document.body.textContent).not.toContain("Invalid id.");
  });

  it("phones: a short visible label (the name is for screen readers), one row that grows, capped", async () => {
    renderThread();
    await ready();
    const box = composer();
    const label = document.querySelector<HTMLLabelElement>("label[for='composer-message']");
    expect(label?.querySelector(".sr-only")).toHaveTextContent("Sam K.");
    expect(label?.textContent?.replace(label.querySelector(".sr-only")?.textContent ?? "", "").trim()).toBe("Message");
    expect(box).toHaveAttribute("rows", "1");
    expect(box).toHaveClass("max-h-40", "overflow-y-auto", "sm:min-h-11!");
    await type("line\nline\nline");
    expect(box.style.height).not.toBe("");
  });

  it("409 (still waiting for a reply): says the message wasn't sent (focused), keeps it read-only, then the waiting line", async () => {
    api.sendMessage.mockRejectedValue(new ApiError(409, "Wait for a reply before sending another message."));
    renderThread();
    await ready();
    await type("One more thing");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("You can send more once Sam K. replies.")).toBeInTheDocument();
    const notSent = screen.getByText("Your message wasn’t sent.");
    await waitFor(() => expect(notSent.closest("[tabindex='-1']")).toHaveFocus());
    // The draft stays, to copy: read-only, with no Send that can't be used.
    const draft = screen.getByRole("textbox", { name: "Your unsent message" });
    expect(draft).toHaveValue("One more thing");
    expect(draft).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /^Message/ })).toBeNull();
  });

  it("404 while sending: the conversation has gone, and focus moves to the explanation", async () => {
    api.sendMessage.mockRejectedValue(new ApiError(404, "Conversation not found."));
    renderThread();
    await ready();
    await type("Hello?");
    composer().focus();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const heading = await screen.findByRole("heading", { name: "This conversation isn’t available" });
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

describe("Thread — requests", () => {
  it("received: reply to accept, with the choice to decline explained", async () => {
    api.getMessages.mockResolvedValue(page([msg(1)], conversation({ status: "request_received" })));
    api.sendMessage.mockResolvedValue(msg(2, true, "Sure, hi!"));
    renderThread();
    await ready();
    expect(screen.getByText("Sam K. wants to message you.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Reply to Sam K. to accept" })).toBeEnabled();

    await type("Sure, hi!");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await within(screen.getByRole("list", { name: "Messages with Sam K." })).findByText("Sure, hi!");
    // Accepted: an ordinary conversation now.
    expect(screen.getByRole("textbox", { name: "Message Sam K." })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(liveRegion()).toHaveTextContent("Message sent. You’re now chatting with Sam K.");
  });

  it("received: Decline asks first (focus on Cancel), then declines silently", async () => {
    api.getMessages.mockResolvedValue(page([msg(1)], conversation({ status: "request_received" })));
    api.declineConversation.mockResolvedValue(undefined);
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.getByRole("group", { name: "Decline Sam K.’s request?" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Decline" })).toHaveFocus());

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, decline" }));
    const done = await screen.findByRole("heading", { level: 1, name: "Request declined" });
    expect(api.declineConversation).toHaveBeenCalledWith("c1", expect.any(Function));
    expect(done.parentElement).toHaveTextContent("We won’t notify Sam K., but they won’t be able to message you again.");
    await waitFor(() => expect(done).toHaveFocus());
  });

  it("received: explains that declining also stops them messaging you", async () => {
    api.getMessages.mockResolvedValue(page([msg(1)], conversation({ status: "request_received" })));
    renderThread();
    await ready();
    expect(screen.getByText(/If you decline, they can’t message you again and we won’t tell them\./)).toBeInTheDocument();
  });

  it("declined: Report and Block are still offered, and work", async () => {
    api.getMessages.mockResolvedValue(page([msg(1)], conversation({ status: "request_received" })));
    api.declineConversation.mockResolvedValue(undefined);
    api.reportMember.mockResolvedValue({ reportId: "r1", createdAt: "2026-09-26T10:00:00.000Z" });
    api.blockMember.mockResolvedValue({ blockId: "b1", displayName: "Sam K.", createdAt: "2026-09-26T10:00:00.000Z" });
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, decline" }));
    await screen.findByRole("heading", { level: 1, name: "Request declined" });

    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    const dialog = await screen.findByRole("dialog", { name: "Report Sam K." });
    fireEvent.click(within(dialog).getByLabelText("Harassment or bullying"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    await waitFor(() =>
      expect(api.reportMember).toHaveBeenCalledWith(
        { conversationId: "c1", reason: "harassment", details: undefined },
        expect.any(Function),
      ),
    );
    expect(await screen.findByText(/Your report has been sent/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, block" }));
    expect(await screen.findByRole("heading", { level: 1, name: "You blocked Sam K." })).toBeInTheDocument();
    expect(api.blockMember).toHaveBeenCalledWith({ conversationId: "c1" }, expect.any(Function));
    // Blocked: Report is still there.
    expect(screen.getByRole("button", { name: "Report" })).toBeInTheDocument();
  });

  it("received: a failed decline is shown and can be retried", async () => {
    api.getMessages.mockResolvedValue(page([msg(1)], conversation({ status: "request_received" })));
    api.declineConversation.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, decline" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t decline. Try again.");
    expect(screen.getByRole("button", { name: "Yes, decline" })).not.toHaveAttribute("aria-disabled");
  });

  it("sent: waiting for a reply, with one honest line in place of a box and Send that can't be used", async () => {
    api.getMessages.mockResolvedValue(page([msg(1, true)], conversation({ status: "request_sent" })));
    renderThread();
    await ready();
    // Minimalism audit, messages #6: no dead controls.
    expect(screen.getByText("You can send more once Sam K. replies.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    // Declining is silent: nothing here hints that it might have happened.
    expect(document.body.textContent).not.toMatch(/declined/i);
  });
});

describe("Thread — block and report", () => {
  beforeEach(() => {
    api.getMessages.mockResolvedValue(page([msg(1), msg(2, true)]));
  });

  it("Block asks first, blocks by conversation, and Unblock brings the conversation back", async () => {
    api.blockMember.mockResolvedValue({ blockId: "b1", displayName: "Sam K.", createdAt: "2026-09-26T10:00:00.000Z" });
    api.unblockMember.mockResolvedValue(undefined);
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    const group = screen.getByRole("group", { name: "Block Sam K.?" });
    expect(group).toHaveTextContent(
      "We won’t notify them, but they’ll no longer see your conversation or be able to message you.",
    );
    await waitFor(() => expect(within(group).getByRole("button", { name: "Cancel" })).toHaveFocus());
    fireEvent.click(within(group).getByRole("button", { name: "Yes, block" }));

    const blocked = await screen.findByRole("heading", { level: 1, name: "You blocked Sam K." });
    expect(api.blockMember).toHaveBeenCalledWith({ conversationId: "c1" }, expect.any(Function));
    await waitFor(() => expect(blocked).toHaveFocus());
    expect(screen.queryByRole("textbox")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Unblock" }));
    await ready();
    expect(api.unblockMember).toHaveBeenCalledWith("b1", expect.any(Function));
    expect(api.getMessages).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Sam K." })).toHaveFocus());
    expect(liveRegion()).toHaveTextContent("Unblocked Sam K.");
  });

  it("Block 404 (they blocked you, suspended, gone, or already blocked): the generic state, never 'You blocked'", async () => {
    api.blockMember.mockRejectedValue(new ApiError(404, "Member not found."));
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, block" }));
    const heading = await screen.findByRole("heading", { level: 1, name: "This conversation isn’t available" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading.parentElement).toHaveTextContent("This person can’t be messaged any more");
    expect(document.body.textContent).not.toMatch(/you blocked/i);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Block rate-limited (429): a calm message, and nothing changes", async () => {
    api.blockMember.mockRejectedValue(new ApiError(429, "Too many"));
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, block" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You’ve blocked a lot of people today. Try again tomorrow, or email support@sheltuh.com.au if someone is bothering you.",
    );
    expect(screen.getByRole("list", { name: "Messages with Sam K." })).toBeInTheDocument();
  });

  it("Report needs a reason, sends reason and details, then confirms and keeps focus sensible", async () => {
    api.reportMember.mockResolvedValue({ reportId: "r1", createdAt: "2026-09-26T10:00:00.000Z" });
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    const dialog = await screen.findByRole("dialog", { name: "Report Sam K." });
    const radios = within(dialog).getAllByRole("radio");
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual([
      "harassment",
      "spam",
      "inappropriate",
      "impersonation",
      "other",
    ]);
    await waitFor(() => expect(radios[0]).toHaveFocus());

    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    const reasons = within(dialog).getByRole("group", { name: "What’s the problem?" });
    expect(reasons).toHaveAccessibleDescription("Choose a reason.");
    expect(api.reportMember).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByLabelText("Spam or a scam"));
    fireEvent.change(within(dialog).getByLabelText("Details (optional)"), {
      target: { value: "  Keeps sending links  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    await waitFor(() =>
      expect(api.reportMember).toHaveBeenCalledWith(
        { conversationId: "c1", reason: "spam", details: "Keeps sending links" },
        expect.any(Function),
      ),
    );
    await waitFor(() => expect(dialog).not.toHaveAttribute("open"));
    const thanks = screen.getByText(/Your report has been sent/);
    await waitFor(() => expect(thanks.closest("[tabindex='-1']")).toHaveFocus());
    expect(thanks).toHaveTextContent("We won’t tell Sam K.");
  });

  it("Report: a rate limit (429) is shown calmly in the dialog, focused", async () => {
    api.reportMember.mockRejectedValue(new ApiError(429, "Too many"));
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText("Harassment or bullying"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    const notice = (
      await within(dialog).findByText("You’ve sent a lot of reports today. If it’s urgent, email support@sheltuh.com.au.")
    ).closest("[tabindex='-1']");
    await waitFor(() => expect(notice).toHaveFocus());
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(dialog).toHaveAttribute("open");
  });

  it("Report: links to how messages and reports are handled; an expired session signs in inline, keeping the report", async () => {
    const signIn = vi.fn().mockResolvedValue(undefined);
    api.reportMember.mockRejectedValueOnce(new ApiError(401, "Sign in first."));
    renderThread(fakeAuthValue({ email: "mia@example.com", signIn }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("link", { name: "How messages and reports are handled" })).toHaveAttribute(
      "href",
      "/privacy#messages",
    );
    fireEvent.click(within(dialog).getByLabelText("Spam or a scam"));
    fireEvent.change(within(dialog).getByLabelText("Details (optional)"), { target: { value: "Links" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    expect(await within(dialog).findByText(/Sign in again to send your report/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Spam or a scam")).toBeChecked();
    expect(within(dialog).getByLabelText("Details (optional)")).toHaveValue("Links");
    expect(dialog).toHaveAttribute("open");
  });

  it("Report: the API's field error goes on the details field", async () => {
    api.reportMember.mockRejectedValue(
      new ApiError(400, "Invalid", { details: "Details can't contain control, invisible or text-direction characters." }),
    );
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText("Something else"));
    fireEvent.change(within(dialog).getByLabelText("Details (optional)"), {
      target: { value: "hmm" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    const details = within(dialog).getByLabelText("Details (optional)");
    await waitFor(() => expect(details).toHaveAccessibleDescription(expect.stringContaining("text-direction")));
    await waitFor(() => expect(details).toHaveFocus());
  });
});

describe("Thread — earlier messages", () => {
  it("loads the page before the oldest shown, keeps order, focuses the first loaded and announces it", async () => {
    api.getMessages
      .mockResolvedValueOnce(page([msg(3), msg(4, true)], conversation(), true))
      .mockResolvedValueOnce(page([msg(1), msg(2, true)], conversation(), false));
    renderThread();
    const list = await ready();
    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(4));
    expect(api.getMessages).toHaveBeenLastCalledWith("c1", expect.any(Function), { before: "3" });
    expect(within(list).getAllByRole("listitem").map((li) => li.dataset.messageId)).toEqual(["1", "2", "3", "4"]);
    await waitFor(() => expect(within(list).getAllByRole("listitem")[0]).toHaveFocus());
    expect(liveRegion()).toHaveTextContent("2 earlier messages loaded.");
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).toBeNull();
  });

  it("shows a failure to load earlier messages and keeps the button", async () => {
    api.getMessages
      .mockResolvedValueOnce(page([msg(3)], conversation(), true))
      .mockRejectedValueOnce(new ApiError(500, "boom"));
    renderThread();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(await screen.findByText("Couldn’t load earlier messages.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load earlier messages" })).toBeInTheDocument();
  });
});

describe("Thread — checking for new messages", () => {
  /** Runs timers (and the promises they start) forward. */
  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function readyWithFakeTimers() {
    await advance(0);
    expect(screen.getByRole("list", { name: "Messages with Sam K." })).toBeInTheDocument();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });

  function newMessagesCalls() {
    return api.getMessages.mock.calls.filter((call) => call[2] && "after" in (call[2] as object));
  }

  it("checks every 10s after the newest message, announces what arrives, and marks it read", async () => {
    api.getMessages
      .mockResolvedValueOnce(page([msg(1), msg(2, true)]))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([msg(3, false, "You there?")], conversation({ unread: true })));
    renderThread();
    await readyWithFakeTimers();

    await advance(9_999);
    expect(newMessagesCalls()).toHaveLength(0);
    await advance(1);
    expect(newMessagesCalls()).toEqual([["c1", expect.any(Function), { after: "2" }]]);
    expect(liveRegion()).toHaveTextContent("");

    await advance(10_000);
    expect(newMessagesCalls()).toHaveLength(2);
    expect(screen.getByText("You there?")).toBeInTheDocument();
    expect(liveRegion()).toHaveTextContent("New message from Sam K.");
    expect(api.markConversationRead).toHaveBeenCalledWith("c1", expect.any(Function), "3");
  });

  it("pauses while the tab is hidden and checks straight away when it's back (once a full interval has passed)", async () => {
    api.getMessages.mockResolvedValueOnce(page([msg(1)])).mockResolvedValue(page([]));
    renderThread();
    await readyWithFakeTimers();

    visibility = "hidden";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(60_000);
    expect(newMessagesCalls()).toHaveLength(0);

    visibility = "visible";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(0);
    expect(newMessagesCalls()).toHaveLength(1);
    await advance(10_000);
    expect(newMessagesCalls()).toHaveLength(2);
  });

  it("pauses while the window isn't focused, and resumes on focus", async () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    api.getMessages.mockResolvedValueOnce(page([msg(1)])).mockResolvedValue(page([]));
    renderThread();
    await readyWithFakeTimers();

    hasFocus.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    await advance(30_000);
    expect(newMessagesCalls()).toHaveLength(0);

    hasFocus.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await advance(0);
    expect(newMessagesCalls()).toHaveLength(1);
  });

  it("a failed check is shown quietly and cleared by the next one that works", async () => {
    api.getMessages
      .mockResolvedValueOnce(page([msg(1)]))
      .mockRejectedValueOnce(new ApiError(503, "Unavailable"))
      .mockResolvedValue(page([]));
    renderThread();
    await readyWithFakeTimers();
    await advance(10_000);
    expect(screen.getByText("Couldn’t check for new messages. We’ll try again shortly.")).toBeInTheDocument();
    await advance(10_000);
    expect(screen.queryByText("Couldn’t check for new messages. We’ll try again shortly.")).toBeNull();
  });

  it("a conversation that disappears between checks (404) is shown as unavailable, without stealing focus", async () => {
    api.getMessages.mockResolvedValueOnce(page([msg(1)])).mockRejectedValue(new ApiError(404, "Conversation not found."));
    const outside = document.createElement("button");
    document.body.append(outside);
    renderThread();
    await readyWithFakeTimers();
    outside.focus();
    await advance(10_000);
    expect(screen.getByRole("heading", { name: "This conversation isn’t available" })).not.toHaveFocus();
    expect(outside).toHaveFocus();
    outside.remove();
  });
});

describe("Thread — ordering: work that lands after the view has moved on", () => {
  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });

  it.each([
    ["new messages", (d: ReturnType<typeof deferred<MessagePage>>) => d.resolve(page([msg(3, false, "Late one")]))],
    ["a 404", (d: ReturnType<typeof deferred<MessagePage>>) => d.reject(new ApiError(404, "Conversation not found."))],
  ])("a check still in flight when you block doesn't undo the confirmation (%s)", async (_label, settle) => {
    const inFlight = deferred<MessagePage>();
    api.getMessages.mockResolvedValueOnce(page([msg(1), msg(2, true)])).mockReturnValueOnce(inFlight.promise);
    api.blockMember.mockResolvedValue({ blockId: "b1", displayName: "Sam K.", createdAt: "2026-09-26T10:00:00.000Z" });
    renderThread();
    await advance(0);
    await advance(10_000); // the check starts, and waits
    expect(api.getMessages).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, block" }));
    await advance(0);
    expect(screen.getByRole("heading", { level: 1, name: "You blocked Sam K." })).toBeInTheDocument();

    settle(inFlight);
    await advance(0);
    expect(screen.getByRole("heading", { level: 1, name: "You blocked Sam K." })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "This conversation isn’t available" })).toBeNull();
    expect(liveRegion()).not.toHaveTextContent("New message");
    expect(api.markConversationRead).not.toHaveBeenCalled();
  });

  it("earlier messages that land after declining are dropped", async () => {
    const earlier = deferred<MessagePage>();
    api.getMessages
      .mockResolvedValueOnce(page([msg(3)], conversation({ status: "request_received" }), true))
      .mockReturnValueOnce(earlier.promise);
    api.declineConversation.mockResolvedValue(undefined);
    renderThread();
    await advance(0);
    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, decline" }));
    await advance(0);
    expect(screen.getByRole("heading", { level: 1, name: "Request declined" })).toBeInTheDocument();
    earlier.resolve(page([msg(1), msg(2)], conversation({ status: "request_received" })));
    await advance(0);
    expect(screen.getByRole("heading", { level: 1, name: "Request declined" })).toBeInTheDocument();
    expect(liveRegion()).not.toHaveTextContent("earlier");
  });

  it("a check that started before you accepted (by replying) doesn't turn it back into a request", async () => {
    const inFlight = deferred<MessagePage>();
    const request = conversation({ status: "request_received" });
    api.getMessages.mockResolvedValueOnce(page([msg(1)], request)).mockReturnValueOnce(inFlight.promise).mockResolvedValue(page([], conversation()));
    api.sendMessage.mockResolvedValue(msg(2, true, "Sure!"));
    renderThread();
    await advance(0);
    await advance(10_000); // the check starts, and waits
    await type("Sure!");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await advance(0);
    expect(screen.getByRole("textbox", { name: "Message Sam K." })).toBeInTheDocument();

    // It answers with the status from before the reply.
    inFlight.resolve(page([], request));
    await advance(0);
    expect(screen.getByRole("textbox", { name: "Message Sam K." })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();

    // A check that starts afterwards takes the server's status as usual.
    await advance(10_000);
    expect(screen.getByRole("textbox", { name: "Message Sam K." })).toBeInTheDocument();
  });
});

describe("Thread — every state has an h1, inside the page's padding", () => {
  it("loading and load error", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    api.getMessages.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
    renderThread();
    expect(screen.getByRole("heading", { level: 1, name: "Conversation" })).toBeInTheDocument();
    await act(async () => fail(new ApiError(500, "boom")));
    expect(await screen.findByText("Couldn’t load this conversation.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Conversation" })).toBeInTheDocument();
  });

  it("signed out, auth loading and demo, framed in the thread's panel", () => {
    const panel = "div.rounded-card.border";
    const { unmount } = renderThread(fakeAuthValue({ status: "signed-out", email: undefined }));
    const heading = screen.getByRole("heading", { level: 1, name: "Sign in to see your messages" });
    expect(heading.closest(panel)).not.toBeNull();
    unmount();
    const loading = renderThread(fakeAuthValue({ status: "loading" }));
    expect(screen.getByRole("heading", { level: 1, name: "Conversation" }).closest(panel)).not.toBeNull();
    loading.unmount();
    renderThread(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("heading", { level: 1, name: "This conversation isn’t available" }).closest(panel)).not.toBeNull();
  });

  it("names the page after the person once loaded", async () => {
    api.getMessages.mockResolvedValue(page([msg(1)]));
    renderThread();
    await ready();
    await waitFor(() => expect(document.title).toBe("Sam K. — Messages — Sheltüh"));
  });
});

describe("Thread — scrolling inside its panel (from 768px the messages section scrolls on its own)", () => {
  // jsdom lays nothing out: give the messages section a scroll box (2000 of content in 600) and
  // record where it's scrolled to.
  const scrollTops = new WeakMap<Element, number>();
  const isSection = (el: Element) => el.matches('section[aria-labelledby="thread-messages-title"]');
  let restore: (() => void) | undefined;
  beforeEach(() => {
    const proto = HTMLElement.prototype;
    const saved = {
      scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight"),
      clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight"),
      scrollTop: Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop"),
    };
    Object.defineProperty(proto, "scrollHeight", { configurable: true, get() { return isSection(this) ? 2000 : 0; } });
    Object.defineProperty(proto, "clientHeight", { configurable: true, get() { return isSection(this) ? 600 : 0; } });
    Object.defineProperty(proto, "scrollTop", {
      configurable: true,
      get() { return scrollTops.get(this) ?? 0; },
      set(value: number) { scrollTops.set(this, value); },
    });
    restore = () => {
      for (const key of ["scrollHeight", "clientHeight", "scrollTop"] as const) {
        delete (proto as unknown as Record<string, unknown>)[key];
        const original = saved[key];
        if (original) Object.defineProperty(Element.prototype, key, original);
      }
    };
  });
  afterEach(() => restore?.());

  const section = () => {
    const el = document.querySelector<HTMLElement>('section[aria-labelledby="thread-messages-title"]');
    if (!el) throw new Error("no messages section");
    return el;
  };

  it("opens at the newest message by scrolling the section, whose end it holds", async () => {
    const intoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = intoView;
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original;
    });
    api.getMessages.mockResolvedValue(page([msg(1), msg(2), msg(3)]));
    renderThread();
    await ready();
    await waitFor(() => expect(section().scrollTop).toBe(2000));
    // The end marker is inside the scroll container, after the messages (not after the composer).
    expect(section().lastElementChild?.tagName).toBe("DIV");
    expect(section().contains(screen.getByRole("list", { name: "Messages with Sam K." }))).toBe(true);
    expect(intoView).not.toHaveBeenCalled();
  });

  it("follows a new message only when the reader is near the end of the section", async () => {
    api.getMessages.mockResolvedValue(page([msg(1), msg(2)]));
    api.sendMessage.mockResolvedValue(msg(3, true, "On my way"));
    renderThread();
    await ready();
    await waitFor(() => expect(section().scrollTop).toBe(2000));
    // Scrolled up to read older messages: a new one doesn't pull them down.
    section().scrollTop = 100;
    await type("On my way");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("On my way");
    await act(async () => {});
    expect(section().scrollTop).toBe(100);
    // Back at the end: the next one is followed.
    section().scrollTop = 1400;
    api.sendMessage.mockResolvedValue(msg(4, true, "Nearly there"));
    await type("Nearly there");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Nearly there");
    await waitFor(() => expect(section().scrollTop).toBe(2000));
  });

  it("follows several new messages from one check when the reader was at the end, and never pulls a reader down", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    // Each message is 200px tall; the section shows 600px of them.
    const BUBBLE = 200;
    const messageCount = () => document.querySelectorAll("li[data-message-id]").length;
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() { return isSection(this) ? 600 + messageCount() * BUBBLE : 0; },
    });
    const rect = (height: number) =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.matches("ol[aria-label^='Messages with']")) return rect(messageCount() * BUBBLE);
      return rect(this.matches("li[data-message-id]") ? BUBBLE : 0);
    });
    const advance = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    api.getMessages
      .mockResolvedValueOnce(page([msg(1), msg(2), msg(3)]))
      .mockResolvedValueOnce(page([msg(4), msg(5), msg(6)]))
      .mockResolvedValueOnce(page([msg(7), msg(8)]))
      .mockResolvedValue(page([]));
    renderThread();
    await advance(0);
    expect(screen.getByRole("list", { name: "Messages with Sam K." })).toBeInTheDocument();
    // At the very end of 1200px of content (a browser holds scrollTop at 1200 - 600).
    section().scrollTop = 600;
    // One check brings three: 600px more, which doesn't count against the reader, so they follow.
    await advance(10_000);
    expect(screen.getByText("Message 6")).toBeInTheDocument();
    expect(section().scrollTop).toBe(1800);
    // Scrolled up to read: the next two arrive without moving them.
    section().scrollTop = 100;
    await advance(10_000);
    expect(screen.getByText("Message 8")).toBeInTheDocument();
    expect(section().scrollTop).toBe(100);
  });
});

describe("Thread — bubbles", () => {
  it("are never wider than the thread, and wrap a long unbroken word inside", async () => {
    const long = "x".repeat(300);
    api.getMessages.mockResolvedValue(page([msg(1, false, long)]));
    renderThread();
    await ready();
    const bubble = screen.getByText(long).closest("li");
    // 392px at most, and never more than the thread's own width (min(100%, 24.5rem)).
    expect(bubble).toHaveClass("max-w-[min(100%,24.5rem)]", "min-w-0");
    expect(screen.getByText(long)).toHaveClass("break-words", "max-w-full");
  });
});

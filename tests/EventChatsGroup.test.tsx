// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventChatsGroup from "@/components/event-chat/EventChatsGroup";
import type { EventChatState } from "@/lib/api/types";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const api = { getEventChat: vi.fn(), listMyTickets: vi.fn(), getPublicEventBySlug: vi.fn() };
vi.mock("@/lib/api/event-chat", () => ({ getEventChat: (...args: unknown[]) => api.getEventChat(...args) }));
vi.mock("@/lib/api/me", () => ({ listMyTickets: (...args: unknown[]) => api.listMyTickets(...args) }));
vi.mock("@/lib/api/public-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/public-events")>()),
  getPublicEventBySlug: (...args: unknown[]) => api.getPublicEventBySlug(...args),
}));

const getToken = async () => "token";
const onShown = () => undefined;
const now = Date.now();
const HOUR = 3_600_000;

function ticket(slug: string) {
  return {
    eventListed: true,
    eventSlug: slug,
    eventStartsAt: new Date(now - HOUR).toISOString(),
    eventEndsAt: new Date(now + 3 * HOUR).toISOString(),
  };
}

function chatState(eventId: string, unreadCount: number, member = true): EventChatState {
  return {
    eventId,
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: new Date(now - 25 * HOUR).toISOString(),
    postingClosesAt: new Date(now + 27 * HOUR).toISOString(),
    deletesAt: new Date(now + 90 * 24 * HOUR).toISOString(),
    memberCount: 12,
    me: { member, isHost: false, canJoin: !member, canPost: member, lastReadSeq: 0, unreadCount },
  };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_EVENT_CHAT", "1");
  for (const fn of Object.values(api)) fn.mockReset();
  api.listMyTickets.mockResolvedValue({ items: [ticket("a"), ticket("b")] });
  api.getPublicEventBySlug.mockImplementation(async (slug: string) => ({ eventId: `e-${slug}`, slug, title: `Event ${slug}` }));
  api.getEventChat.mockImplementation(async (eventId: string) => chatState(eventId, 3));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

async function settle() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

describe("the Inbox's Event chats group", () => {
  it("is read once: moving between listed chats reads nothing again, and clears the unread mark of each one opened", async () => {
    const { rerender } = render(<EventChatsGroup getToken={getToken} selectedEventId={null} onShown={onShown} />);
    await settle();
    expect(api.listMyTickets).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /Unread:\s*Event a/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Unread:\s*Event b/ })).toBeInTheDocument();

    rerender(<EventChatsGroup getToken={getToken} selectedEventId="e-a" onShown={onShown} />);
    await settle();
    rerender(<EventChatsGroup getToken={getToken} selectedEventId="e-b" onShown={onShown} />);
    await settle();
    expect(api.listMyTickets).toHaveBeenCalledTimes(1);
    expect(api.getEventChat).toHaveBeenCalledTimes(2);
    // Event a was opened: read.
    expect(screen.getByRole("link", { name: /^Event a\s*12 members$/ })).toBeInTheDocument();
  });

  it("opening a chat that isn't listed (just joined) reads the group again", async () => {
    api.getEventChat.mockImplementation(async (eventId: string) => chatState(eventId, 0, eventId === "e-a"));
    const { rerender } = render(<EventChatsGroup getToken={getToken} selectedEventId={null} onShown={onShown} />);
    await settle();
    expect(screen.queryByRole("link", { name: /Event b/ })).not.toBeInTheDocument();
    api.getEventChat.mockImplementation(async (eventId: string) => chatState(eventId, 0));
    rerender(<EventChatsGroup getToken={getToken} selectedEventId="e-b" onShown={onShown} />);
    await settle();
    expect(api.listMyTickets).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: /Event b/ })).toHaveAttribute("aria-current", "page");
  });
});

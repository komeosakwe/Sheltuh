// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventChatOption from "@/components/dashboard/editor/manage/EventChatOption";
import { EventChatTextLink } from "@/components/event-chat/EventChatLinks";
import { entryShown } from "@/components/event-chat/useEventChatEntry";
import { ApiError } from "@/lib/api/client";
import type { EventChatMe, EventChatState } from "@/lib/api/types";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const api = { getEventChat: vi.fn(), setEventChatSettings: vi.fn() };
vi.mock("@/lib/api/event-chat", () => ({
  getEventChat: (...args: unknown[]) => api.getEventChat(...args),
  setEventChatSettings: (...args: unknown[]) => api.setEventChatSettings(...args),
}));

const getToken = async () => "token";

beforeEach(() => {
  api.getEventChat.mockReset();
  api.setEventChatSettings.mockReset();
  vi.stubEnv("NEXT_PUBLIC_EVENT_CHAT", "1");
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function state(me: Partial<EventChatMe> = {}, overrides: Partial<EventChatState> = {}): EventChatState {
  return {
    eventId: "e1",
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: "2026-11-13T09:00:00.000Z",
    postingClosesAt: "2026-11-15T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    memberCount: 3,
    me: { member: false, isHost: false, canJoin: false, canPost: false, lastReadSeq: 0, unreadCount: 0, ...me },
    ...overrides,
  };
}

describe("entryShown: the ways in show only to people who can use them", () => {
  it.each([
    ["a member", state({ member: true }), true],
    ["a ticket holder who can join", state({ canJoin: true }), true],
    ["a ticket holder who needs a profile first", state({ joinBlocked: "no_profile" }), true],
    ["someone without a ticket", state({ joinBlocked: "no_ticket" }), false],
    ["before it opens", state({ canJoin: true }, { phase: "not_open" }), false],
    ["once it's deleted", state({ member: true }, { phase: "deleted" }), false],
    ["a member, read-only after the event", state({ member: true }, { phase: "read_only" }), true],
  ])("%s", (_label, s, shown) => {
    expect(entryShown(s)).toBe(shown);
  });
});

describe("EventChatOption: the host's switch", () => {
  async function renderOption() {
    render(<EventChatOption eventId="e1" slug="neon-static" getToken={getToken} />);
    await act(async () => {});
  }

  it("shows the switch, turns chat off, and says so", async () => {
    api.getEventChat.mockResolvedValue(state({ isHost: true, member: true }));
    api.setEventChatSettings.mockResolvedValue({ enabled: false, locked: false });
    await renderOption();
    const toggle = screen.getByRole("switch", { name: "Event chat" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("link", { name: "Open the event chat" })).toHaveAttribute("href", "/messages/events/e1?event=neon-static");
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(api.setEventChatSettings).toHaveBeenCalledWith("e1", false, getToken);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("status")).toHaveTextContent("Chat is off.");
    expect(screen.queryByRole("link", { name: "Open the event chat" })).not.toBeInTheDocument();
  });

  it("puts the switch back and says why when saving fails; a lock disables it", async () => {
    api.getEventChat.mockResolvedValue(state({ isHost: true, member: true }));
    api.setEventChatSettings.mockRejectedValueOnce(new ApiError(409, "Locked", undefined, { code: "chat_locked" }));
    await renderOption();
    const toggle = screen.getByRole("switch", { name: "Event chat" });
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(toggle).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Sheltüh paused this event’s chat.");
    expect(screen.getByRole("link", { name: /^Contact support\s*about this event’s chat$/ })).toHaveAttribute(
      "href",
      "mailto:support@sheltuh.com.au",
    );
  });

  it("an error saving is said in the danger colour, and the switch goes back", async () => {
    api.getEventChat.mockResolvedValue(state({ isHost: true, member: true }, { enabled: false }));
    api.setEventChatSettings.mockRejectedValueOnce(new ApiError(500, "boom"));
    await renderOption();
    const toggle = screen.getByRole("switch", { name: "Event chat" });
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(toggle).not.toBeChecked();
    const note = screen.getByRole("status");
    expect(note).toHaveTextContent("Couldn’t change that. Try again.");
    expect(note).toHaveClass("text-danger");
  });

  it.each([
    ["switched off on the server (503)", new ApiError(503, "Off", undefined, { code: "event_chat_off" })],
    ["no chat for this event (404)", new ApiError(404, "Not found")],
  ])("isn't there when %s", async (_label, err) => {
    api.getEventChat.mockRejectedValue(err);
    await renderOption();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByText(/event chat/i)).not.toBeInTheDocument();
  });

  it("a load failure offers Try again", async () => {
    api.getEventChat.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValueOnce(state({ isHost: true }));
    await renderOption();
    expect(screen.getByText("Couldn’t load the event chat setting.")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(screen.getByRole("switch", { name: "Event chat" })).toBeInTheDocument();
  });

  it("isn't there at all with the web's flag off, and never asks the API", async () => {
    vi.stubEnv("NEXT_PUBLIC_EVENT_CHAT", "");
    await renderOption();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(api.getEventChat).not.toHaveBeenCalled();
  });
});

describe("EventChatTextLink: the ticket page's way in", () => {
  it.each([
    ["Join the event chat", state({ canJoin: true })],
    ["Open the event chat", state({ member: true, canPost: true })],
  ])("reads %s", async (name, chat) => {
    api.getEventChat.mockResolvedValue(chat);
    await act(async () => {
      render(<EventChatTextLink eventId="e1" slug="neon-static" getToken={getToken} label="Join the event chat" memberLabel="Open the event chat" />);
    });
    expect(screen.getByRole("link", { name })).toHaveAttribute("href", "/messages/events/e1?event=neon-static");
  });
});

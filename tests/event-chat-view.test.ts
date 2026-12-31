import { describe, expect, it } from "vitest";
import type { EventChatMessage, EventChatState } from "@/lib/api/types";
import {
  buildChatRows,
  closedReason,
  closedText,
  composerProblem,
  dayLabel,
  newMessagesAnnouncement,
  newMessagesButtonLabel,
  tooLongText,
  unreadText,
  type PendingMessage,
} from "@/lib/event-chat-view";

const ZONE = "Australia/Melbourne";
// Sat 14 Nov 2026, 9:00 pm in Melbourne (UTC+11).
const NOW = new Date("2026-11-14T10:00:00.000Z");

function msg(seq: number, at: string, sender: string, fromYou = false, isHost = false): EventChatMessage {
  return {
    messageId: `m${seq}`,
    seq,
    body: `Message ${seq}`,
    sentAt: at,
    sender: { chatMemberId: sender, displayName: sender, isHost },
    fromYou,
  };
}

function chatState(overrides: Partial<EventChatState> = {}, me: Partial<EventChatState["me"]> = {}): EventChatState {
  return {
    eventId: "e1",
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: "2026-11-13T09:00:00.000Z",
    postingClosesAt: "2026-11-15T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    memberCount: 12,
    me: { member: true, isHost: false, canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0, ...me },
    ...overrides,
  };
}

describe("buildChatRows", () => {
  it("groups one sender's messages less than 5 minutes apart into a run: the name on the first, the time on the last", () => {
    const rows = buildChatRows(
      [
        msg(1, "2026-11-14T09:00:00.000Z", "mia"),
        msg(2, "2026-11-14T09:04:00.000Z", "mia"),
        msg(3, "2026-11-14T09:10:00.000Z", "mia"),
        msg(4, "2026-11-14T09:11:00.000Z", "jo"),
      ],
      [],
      { now: NOW, timeZone: ZONE },
    );
    const messages = rows.filter((r) => r.kind === "message");
    expect(messages.map((r) => [r.key, r.first, r.last])).toEqual([
      ["m1", true, false],
      ["m2", false, true],
      ["m3", true, true],
      ["m4", true, true],
    ]);
  });

  it("puts a day break before each day's first message: Today, Yesterday, else the date", () => {
    const rows = buildChatRows(
      [msg(1, "2026-11-12T09:00:00.000Z", "a"), msg(2, "2026-11-13T09:00:00.000Z", "a"), msg(3, "2026-11-14T09:00:00.000Z", "a")],
      [],
      { now: NOW, timeZone: ZONE },
    );
    expect(rows.filter((r) => r.kind === "day").map((r) => (r.kind === "day" ? r.label : ""))).toEqual(["Thu 12 Nov", "Yesterday", "Today"]);
  });

  it("marks the event's start and end only where there are messages on both sides", () => {
    const rows = buildChatRows(
      [msg(1, "2026-11-14T08:30:00.000Z", "a"), msg(2, "2026-11-14T09:30:00.000Z", "b")],
      [],
      { now: NOW, timeZone: ZONE, event: { startsAt: "2026-11-14T09:00:00.000Z", endsAt: "2026-11-14T12:00:00.000Z" } },
    );
    expect(rows.map((r) => r.kind)).toEqual(["day", "message", "moment", "message"]);
    const moment = rows.find((r) => r.kind === "moment");
    expect(moment && moment.kind === "moment" ? moment.label : "").toBe("Event starts · 8:00 pm");
  });

  it("puts your unsent messages after the server's, in the same run as your last sent one", () => {
    const pending: PendingMessage = { clientId: "c1", body: "hi", createdAt: "2026-11-14T09:01:00.000Z", status: "sending", afterSeq: 0 };
    const rows = buildChatRows([msg(1, "2026-11-14T09:00:00.000Z", "me", true)], [pending], { now: NOW, timeZone: ZONE });
    expect(rows.map((r) => [r.kind, "first" in r ? r.first : null, "last" in r ? r.last : null])).toEqual([
      ["day", null, null],
      ["message", true, false],
      ["pending", false, true],
    ]);
  });
});

describe("announcements and labels", () => {
  it("names one sender (the host as the host) and counts several, never the text", () => {
    expect(newMessagesAnnouncement([{ displayName: "Mia T.", isHost: false }])).toBe("New message from Mia T.");
    expect(newMessagesAnnouncement([{ displayName: "Here & Now", isHost: true }])).toBe("New message from the host.");
    expect(newMessagesAnnouncement([
      { displayName: "Mia T.", isHost: false },
      { displayName: "Jo", isHost: false },
      { displayName: "Mia T.", isHost: false },
    ])).toBe("3 new messages.");
    expect(newMessagesAnnouncement([])).toBe("");
  });

  it("labels the New messages button and caps unread counts", () => {
    expect(newMessagesButtonLabel(1)).toBe("New message");
    expect(newMessagesButtonLabel(4)).toBe("4 new messages");
    expect(unreadText(3)).toBe("3");
    expect(unreadText(99)).toBe("99+");
  });

  it("says Today and Yesterday in the event's zone", () => {
    expect(dayLabel("2026-11-14T00:30:00.000Z", NOW, ZONE)).toBe("Today");
    // Midnight in Melbourne is 13:00 UTC the day before.
    expect(dayLabel("2026-11-13T13:01:00.000Z", NOW, ZONE)).toBe("Today");
    expect(dayLabel("2026-11-13T12:59:00.000Z", NOW, ZONE)).toBe("Yesterday");
  });
});

describe("closedReason", () => {
  it("is null while they can post", () => {
    expect(closedReason(chatState(), { now: NOW })).toBeNull();
  });

  it("is read-only after posting closes, with the dates", () => {
    const reason = closedReason(chatState({ phase: "read_only" }), { now: NOW });
    expect(reason?.kind).toBe("read_only");
    expect(reason && closedText(reason, NOW, ZONE)).toBe("Chat closed on Mon 16 Nov. You can read it until Sat 13 Feb 2027.");
  });

  it("says Sheltüh paused it, the host turned it off, or they're timed out", () => {
    expect(closedReason(chatState({ locked: true, enabled: false }), { now: NOW })?.kind).toBe("locked");
    expect(closedReason(chatState({ enabled: false }), { now: NOW })?.kind).toBe("off");
    const muted = closedReason(chatState({}, { mutedUntil: "2026-11-14T10:40:00.000Z", canPost: false }), { now: NOW });
    expect(muted && closedText(muted, NOW, ZONE)).toBe("The host has timed you out until 9:40 pm.");
    const untilEnd = closedReason(chatState({}, { mutedUntil: "2026-11-14T13:00:00.000Z", canPost: false }), {
      now: NOW,
      eventEndsAt: "2026-11-14T12:00:00.000Z",
    });
    expect(untilEnd && closedText(untilEnd, NOW, ZONE)).toBe("The host has timed you out until the event ends.");
  });

  it("an expired timeout no longer counts", () => {
    expect(closedReason(chatState({}, { mutedUntil: "2026-11-14T09:00:00.000Z" }), { now: NOW })).toBeNull();
  });

  it("a member who can't post (no ticket any more) can still read", () => {
    const reason = closedReason(chatState({}, { canPost: false }), { now: NOW });
    expect(reason && closedText(reason, NOW, ZONE)).toBe("Only ticket holders can post. You can still read.");
  });

  it("what a refused send said wins until the state is read again", () => {
    expect(closedReason(chatState(), { now: NOW, local: { kind: "unverified" } })?.kind).toBe("unverified");
    expect(
      closedReason(chatState(), { now: NOW, local: { kind: "muted", until: "2026-11-14T10:10:00.000Z", untilEnd: false } })?.kind,
    ).toBe("muted");
  });
});

describe("composer checks", () => {
  it("an empty box, or over 500 characters", () => {
    expect(composerProblem("   ", 0)).toBe("empty");
    expect(composerProblem("hi", 2)).toBeNull();
    expect(composerProblem("x".repeat(501), 501)).toBe("too_long");
    expect(tooLongText(520)).toBe("520/500. Shorten it to send.");
  });
});

import { ApiError } from "~/api/client";
import {
  EVENT_CHAT_MESSAGE_MAX_LENGTH,
  EVENT_CHAT_UNREAD_CAP,
  formatDayMonth,
  formatDayWithYear,
  formatEventTime,
  formatEventWeekday,
  type EventChatState,
} from "~/shared";

/*
 * Event chat's words (docs/design/event-chat.md §6), and the pure rules that pick them. "Host", never "organiser";
 * sentence case; curly apostrophes.
 */

// Entry (§5.1).
export const ENTRY_TITLE = "Event chat";
export const ENTRY_JOIN = "Join to talk with people going";
export const ENTRY_MEMBERS_ONLY = "Members only";
/** The host's own view of a chat they've left off: only they see the row (§9, the host has to reach Chat on). */
export const ENTRY_HOST_OFF = "Off · only you can see this";

// Join sheet (§5.2).
export const JOIN_TITLE = "Join the chat";
export const JOIN_SHOW_AS = "You’ll show as";
export const JOIN_CHANGE = "Change";
export const JOIN_RULES = "Community rules";
export const JOIN_NOTE = "The host and Sheltüh can hide messages and photos. Others see your display name, never your email or ticket.";
export const JOIN_BUTTON = "Join chat";
export const JOINING = "Joining…";
export const JOINED = "You’ve joined the chat.";
export const JOIN_UNCONFIRMED = "Confirm your email to join. We’ll send you a code.";
export const JOIN_SUSPENDED = "Your profile can’t join chats right now.";
export const JOIN_TOO_MANY = "Too many tries. Wait a minute, then try again.";
export const JOIN_OFFLINE = "You’re offline. Check your connection, then try again.";
export const JOIN_FAILED = "Couldn’t join the chat. Try again.";

// Composer (§5.6).
export const COMPOSER_PLACEHOLDER = "Write a message";
export const SEND = "Send";
export const WRITE_FIRST = "Write a message first.";
/** The counter shows from here. */
export const COUNTER_FROM = 450;

// Message states (§5.4).
export const SENDING = "Sending…";
export const WAITING_CONNECTION = "Waiting for connection";
export const WAITING_TO_SEND = "Waiting to send";
export const NOT_SENT = "Not sent.";
export const MESSAGE_NOT_SENT = "Message not sent.";
export const HIDDEN_NOTE = "Hidden from members.";
export const UNHIDE = "Unhide";

// Bars that replace the composer (§5.7) and the notice slot.
export const BAR_OFF = "The host has turned chat off.";
export const BAR_LOCKED = "This chat is paused by Sheltüh.";
export const BAR_NO_TICKET = "Only ticket holders can post. You can still read.";
export const BUSY_YOU = "You’re sending fast. Wait a minute, then try again.";
export const POLL_FAILED = "Can’t reach Sheltüh. Trying again.";
export const OFFLINE_NOTICE = "You’re offline. Messages send when you’re back.";

// Menus and their results (§5.8, §6).
export const COPY_TEXT = "Copy text";
export const REPORT_MESSAGE = "Report message";
export const HIDE_MESSAGE = "Hide message";
export const UNHIDE_MESSAGE = "Unhide message";
export const DELETE_MESSAGE = "Delete message";
export const TRY_AGAIN = "Try again";
export const EDIT = "Edit";
export const DELETE = "Delete";
export const COPIED = "Copied.";
export const DELETE_QUESTION = "Delete this message?";
export const DELETE_BODY = "It’s removed for everyone.";
export const DELETED = "Message deleted.";
export const HIDDEN = "Message hidden.";
export const UNHIDDEN = "Message shown again.";
export const ACTION_FAILED = "Couldn’t change that. Try again.";
export const BLOCK_BODY = "You won’t see each other’s messages or photos in any event chat. We won’t tell them.";
export const BLOCK_TOO_MANY = "You’ve blocked a lot of people today. Contact support@sheltuh.com.au if you need help.";
export const TIME_OUT_BODY = "They can still read, but can’t post in this chat.";
export const TIME_OUT = "Time out";
export const TIMING_OUT = "Timing out…";
export const CHAT_OPTIONS = "Chat options";
export const CHAT_SETTINGS = "Chat settings";
export const CHAT_ON = "Chat on";
export const LEAVE_CHAT = "Leave chat";
export const LEAVE_QUESTION = "Leave the chat?";
export const LEAVE_BODY = "Your messages stay. You can join again while the chat is open.";
export const LEAVE = "Leave";
export const LEAVING = "Leaving…";
export const LEFT = "You’ve left the chat.";

// Report (§5.8), on the app's report page.
export const REPORT_NOTE = (name: string) => `We won’t tell ${name}. If someone is in danger, call 000.`;
export const REPORT_SENT_TITLE = "Thanks for reporting it";
export const REPORT_SENT_BODY = (name: string) => `We’ll review it. You can also block ${name}.`;

// Screen states (§5.14).
export const LOADING_CHAT = "Loading the chat";
export const EMPTY_TITLE = "Be the first to say hi";
export const emptyBody = (event: string | null) => (event ? `Messages here are for people going to ${event}.` : "Messages here are for people going to this event.");
export const LOAD_FAILED = "Couldn’t load the chat";
export const NOT_AVAILABLE = "This chat isn’t available";
export const NOT_AVAILABLE_BODY = "It may have closed, or you no longer have a ticket.";
export const BACK_TO_EVENT = "Back to the event";
export const OFF_TITLE = "Chat is off for this event";
export const OFF_BODY = "The host has turned it off.";
export const DELETED_TITLE = "This chat has been deleted";
export const DELETED_BODY = "Chats and photos are deleted 90 days after the event.";
export const BUSY_LOAD = "Lots of people are here right now. Try again in a minute.";
export const LOAD_EARLIER = "Load earlier messages";
export const LOADING_EARLIER = "Loading earlier messages";
export const EARLIER_FAILED = "Couldn’t load earlier messages. Try again.";

/** The New messages button (§5.6). */
export const newMessagesLabel = (count: number) => (count === 1 ? "New message" : `${count} new messages`);

/** What a screen reader is told of new messages while the reader is at the end (§7): names only, never the text. */
export function arrivalsLine(names: readonly { name: string; isHost: boolean }[]): string {
  if (names.length !== 1) return `${names.length} new messages.`;
  const [one] = names;
  return one?.isHost ? "New message from the host." : `New message from ${one?.name ?? "someone"}.`;
}

/** "Sat 14 Nov", with the year when it isn't this year. */
export const dayLabel = (iso: string, now: Date, zone: string) => formatDayWithYear(iso, now, zone);

/** The join sheet's timing line (§5.2 item 6). */
export function timingLine(chat: Pick<EventChatState, "postingClosesAt" | "deletesAt">, now: Date, zone: string): string {
  return `Chat is read-only from ${dayLabel(chat.postingClosesAt, now, zone)} and deleted on ${dayLabel(chat.deletesAt, now, zone)}.`;
}

/** The read-only bar (§5.7). */
export function closedLine(chat: Pick<EventChatState, "postingClosesAt" | "deletesAt">, now: Date, zone: string): string {
  return `Chat closed on ${dayLabel(chat.postingClosesAt, now, zone)}. You can read it until ${dayLabel(chat.deletesAt, now, zone)}.`;
}

/** The timed-out bar (§5.7): until a time, or the event's end when the timeout runs to it. */
export function mutedLine(mutedUntil: string, endsAt: string | null, zone: string): string {
  if (endsAt && Date.parse(mutedUntil) >= Date.parse(endsAt)) return "The host has timed you out until the event ends.";
  return `The host has timed you out until ${formatEventTime(mutedUntil, zone)}.`;
}

/** The room-busy line (§5.7), counting down. */
export const busyRoomLine = (seconds: number) => `Lots of messages right now. Try again in ${seconds} s.`;

/** The composer's counter (§5.6), from COUNTER_FROM characters; null below it. */
export function counterLine(length: number): { text: string; over: boolean } | null {
  if (length < COUNTER_FROM) return null;
  const max = EVENT_CHAT_MESSAGE_MAX_LENGTH;
  return length > max ? { text: `${length}/${max}. Shorten it to send.`, over: true } : { text: `${length}/${max}`, over: false };
}

/** A message's length as the API counts it: code points, not UTF-16 units. */
export const messageLength = (text: string) => Array.from(text).length;

/** "128 members", "Members only" below the count's threshold (null). */
export const membersLine = (count: number | null) => (count === null ? ENTRY_MEMBERS_ONLY : `${count.toLocaleString("en-AU")} members`);

/** The unread count, "99+" at the API's cap. */
export const unreadText = (count: number) => (count >= EVENT_CHAT_UNREAD_CAP ? `${EVENT_CHAT_UNREAD_CAP}+` : String(count));

/** The chat header's status (§5.3): Read-only once posting has closed, Live during the event, its start before it. */
export function headerStatus(chat: Pick<EventChatState, "phase">, event: { startsAt: string; endsAt?: string } | null, now: Date, zone: string): string | null {
  if (chat.phase === "read_only") return "Read-only";
  if (!event) return null;
  const start = Date.parse(event.startsAt);
  const end = event.endsAt ? Date.parse(event.endsAt) : start;
  if (now.getTime() < start) return `${formatEventWeekday(event.startsAt, zone)} ${formatEventTime(event.startsAt, zone)}`;
  if (now.getTime() <= end) return "Live";
  return null;
}

/** The entry row's line (§5.1): `new` is the part said after it in `foreground`. */
export function entryLine(chat: EventChatState, zone: string): { line: string; unread: string | null } {
  if (chat.me.isHost && !chat.enabled && !chat.me.member) return { line: ENTRY_HOST_OFF, unread: null };
  if (chat.phase === "read_only") return { line: `Read-only · deleted ${formatDayMonth(chat.deletesAt, zone)}`, unread: null };
  if (!chat.me.member) return { line: ENTRY_JOIN, unread: null };
  const unread = chat.me.unreadCount > 0 ? `${unreadText(chat.me.unreadCount)} new` : null;
  return { line: membersLine(chat.memberCount), unread };
}

/**
 * Whether the event's chat has a way in for this account (§5.1, "hidden, not dead"): it's open or read-only, and they're
 * in it, can join it (or only lack a profile, which the join sheet makes), or are its host. A chat that's off shows to its
 * host only (the switch is inside); one Sheltüh paused, to its members only.
 */
export function chatVisible(chat: EventChatState): boolean {
  if (chat.phase !== "open" && chat.phase !== "read_only") return false;
  if (chat.me.member) return true;
  if (chat.locked) return false;
  if (chat.me.isHost) return true;
  if (!chat.enabled) return false;
  return chat.me.canJoin || chat.me.joinBlocked === "no_profile";
}

/** The label of an entry row: "Event chat, 128 members, 3 new". */
export function entryLabel(chat: EventChatState, zone: string): string {
  const { line, unread } = entryLine(chat, zone);
  return [ENTRY_TITLE, line.replace(" · ", ", "), unread].filter(Boolean).join(", ");
}

/** What a refused join says (§5.2), or null for a 404 (the screen says it isn't available). */
export function joinFailure(error: unknown): { text: string; unconfirmed?: true } | null {
  if (!(error instanceof ApiError)) return { text: JOIN_FAILED };
  const code = typeof error.body?.code === "string" ? error.body.code : undefined;
  if (error.status === 0) return { text: JOIN_OFFLINE };
  if (error.status === 404) return null;
  if (error.status === 429) return { text: JOIN_TOO_MANY };
  if (error.status === 403 && code === "suspended") return { text: JOIN_SUSPENDED };
  if (error.status === 403 && code === undefined) return { text: JOIN_UNCONFIRMED, unconfirmed: true };
  return { text: error.message || JOIN_FAILED };
}

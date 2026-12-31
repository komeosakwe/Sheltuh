/**
 * Event chat's view rules, as pure functions (docs/design/event-chat.md):
 * runs of messages, day breaks and the event's own moments, what the screen
 * reader is told about new messages, which text is a link, and why the
 * composer is replaced. No React and no API calls, so each rule is tested on
 * its own (tests/event-chat-view.test.ts), and the app can use them too
 * (mobile/shared-modules.json). The feed itself (polling, sending) is
 * lib/event-chat-feed.ts.
 */
import { EVENT_CHAT_MEMBER_LINKS_ALLOWED, EVENT_CHAT_MESSAGE_MAX_LENGTH, EVENT_CHAT_UNREAD_CAP } from "@/lib/event-chat-rules";
import type { EventChatMessage, EventChatState } from "@/lib/api/types";
import { endSentence } from "@/lib/display-name";
import { formatDayMonth, formatDayWithYear, formatEventDateShort, formatEventTime } from "@/lib/format";
import { linkSegments, type LinkSegment } from "@/lib/text-links";
import { PLATFORM_TIME_ZONE, cachedDateTimeFormat } from "@/lib/time-zones";

/** Messages from one sender less than this far apart are one run (§5.4). */
export const RUN_GAP_MS = 5 * 60_000;
/** At most one "new messages" announcement this often (§7). */
export const ANNOUNCE_EVERY_MS = 10_000;
/** The counter shows from here (§5.6, 90% of the limit). */
export const COUNTER_FROM = 450;

/**
 * Your message before the server has it: sending, waiting for a connection,
 * waiting out a busy room, waiting for them to sign in again (`session`),
 * failed (Try again), or refused with the API's sentence (Edit). Kept by its
 * `clientId`, the uuid each retry reuses.
 */
export type PendingStatus = "sending" | "offline" | "waiting" | "session" | "failed" | "refused";
export interface PendingMessage {
  clientId: string;
  body: string;
  createdAt: string;
  status: PendingStatus;
  /**
   * The newest message number the screen had when this was written (0 for none). The server's copy of it can only
   * come after it, which is how a polled copy is matched to this bubble (lib/event-chat-feed.ts, dropEchoed).
   */
  afterSeq: number;
  /** The API's sentence for a refused message ("Only the host can post links in this chat."). */
  error?: string;
}

/** The event, as far as the chat knows it (the public event's fields; absent when it couldn't be read). */
export interface ChatEventInfo {
  eventId: string;
  slug: string;
  title: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  venueName?: string;
  suburb?: string;
  imageUrl?: string;
  imageFocus?: { x: number; y: number };
}

export type ChatRow =
  | { kind: "day"; key: string; label: string }
  | { kind: "moment"; key: string; label: string }
  | { kind: "message"; key: string; message: EventChatMessage; first: boolean; last: boolean }
  | { kind: "pending"; key: string; pending: PendingMessage; first: boolean; last: boolean };

/** "Today", "Yesterday", else "Sat 14 Nov" (with the year when it isn't this year). */
export function dayLabel(iso: string, now: Date, timeZone: string = PLATFORM_TIME_ZONE): string {
  const key = dayKey(iso, timeZone);
  if (key === dayKey(now.toISOString(), timeZone)) return "Today";
  if (key === dayKey(new Date(now.getTime() - 86_400_000).toISOString(), timeZone)) return "Yesterday";
  return formatDayWithYear(iso, now, timeZone);
}

function dayKey(iso: string, timeZone: string): string {
  return cachedDateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

type Entry =
  | { kind: "message"; at: number; sender: string; message: EventChatMessage }
  | { kind: "pending"; at: number; sender: string; pending: PendingMessage };

const YOU = "\u0000you";

/**
 * The list as drawn: day breaks, the event's start and end where there are
 * messages on both sides, and each message with whether it starts its run
 * (the name line) and ends it (the time and avatar). Your unsent messages
 * come last, after everything the server has.
 */
export function buildChatRows(
  messages: readonly EventChatMessage[],
  pending: readonly PendingMessage[],
  { now, timeZone = PLATFORM_TIME_ZONE, event }: { now: Date; timeZone?: string; event?: Pick<ChatEventInfo, "startsAt" | "endsAt"> | null },
): ChatRow[] {
  const entries: Entry[] = [
    ...messages.map((message) => ({
      kind: "message" as const,
      at: Date.parse(message.sentAt),
      sender: message.fromYou ? YOU : message.sender.chatMemberId,
      message,
    })),
    ...pending.map((p) => ({ kind: "pending" as const, at: Date.parse(p.createdAt), sender: YOU, pending: p })),
  ];
  const moments = event
    ? [
        { at: Date.parse(event.startsAt), label: `Event starts · ${formatEventTime(event.startsAt, timeZone)}`, key: "start" },
        { at: Date.parse(event.endsAt), label: `Event ended · ${formatEventTime(event.endsAt, timeZone)}`, key: "end" },
      ].filter((m) => Number.isFinite(m.at))
    : [];

  const rows: ChatRow[] = [];
  let previous: Entry | null = null;
  for (const entry of entries) {
    const breaks: ChatRow[] = [];
    const entryDay = dayKey(new Date(entry.at).toISOString(), timeZone);
    if (!previous || dayKey(new Date(previous.at).toISOString(), timeZone) !== entryDay) {
      breaks.push({ kind: "day", key: `day-${entryDay}`, label: dayLabel(new Date(entry.at).toISOString(), now, timeZone) });
    }
    if (previous) {
      for (const moment of moments) {
        if (previous.at < moment.at && moment.at <= entry.at) breaks.push({ kind: "moment", key: `moment-${moment.key}`, label: moment.label });
      }
    }
    const continues =
      previous !== null && breaks.length === 0 && previous.sender === entry.sender && entry.at - previous.at < RUN_GAP_MS;
    rows.push(...breaks);
    rows.push(
      entry.kind === "message"
        ? { kind: "message", key: entry.message.messageId, message: entry.message, first: !continues, last: true }
        : { kind: "pending", key: `pending-${entry.pending.clientId}`, pending: entry.pending, first: !continues, last: true },
    );
    if (continues) markNotLast(rows, rows.length - 2);
    previous = entry;
  }
  return rows;
}

/** Every message is added as the last of its run; the one before it isn't any more once the next joins it. */
function markNotLast(rows: ChatRow[], index: number) {
  const row = rows[index];
  if (row && (row.kind === "message" || row.kind === "pending")) rows[index] = { ...row, last: false };
}

/**
 * A message's text as shown: the host's https links as links (lib/text-links.ts: https only, a plain host, no
 * direction tricks), everyone else's as plain text, never linked (EVENT_CHAT_MEMBER_LINKS_ALLOWED), and a hidden
 * message's never linked.
 */
export function messageSegments(message: Pick<EventChatMessage, "body" | "sender" | "hidden">): LinkSegment[] {
  const linkable = message.hidden !== true && (message.sender.isHost || EVENT_CHAT_MEMBER_LINKS_ALLOWED);
  return linkable ? linkSegments(message.body) : [{ text: message.body }];
}

/** A message's first line, shortened to `max` characters with "…" (a menu sheet's title, §5.8). */
export function firstLine(body: string, max = 80): string {
  const line = (body.split(/\r\n|\r|\n/, 1)[0] ?? "").trim();
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : line;
}

/**
 * Under a hidden message, for the host (the only one who sees it): who hid it, where that's known. Hidden here by
 * them ("you"); Sheltüh's, once unhiding it said so (409 `hidden_by_sheltuh`); otherwise the API doesn't say.
 */
export function hiddenNote(hiddenBy: "you" | "sheltuh" | null): string {
  if (hiddenBy === "you") return "Hidden by you.";
  if (hiddenBy === "sheltuh") return "Hidden by Sheltüh.";
  return "Hidden from members.";
}

/** The sender's name as said and shown: "You" for yours. */
export function senderName(message: EventChatMessage): string {
  return message.fromYou ? "You" : message.sender.displayName;
}

/**
 * What a screen reader is told about messages that just arrived from others
 * (names only, never the text): "New message from Mia T.", "New message from
 * the host.", "3 new messages."
 */
export function newMessagesAnnouncement(senders: readonly { displayName: string; isHost: boolean }[]): string {
  if (senders.length === 0) return "";
  if (senders.length === 1) {
    const [only] = senders;
    return only.isHost ? "New message from the host." : `New message from ${endSentence(only.displayName)}`;
  }
  return `${senders.length} new messages.`;
}

/** The New messages button's words. */
export function newMessagesButtonLabel(count: number): string {
  return count === 1 ? "New message" : `${count} new messages`;
}

/** "99+" at the API's cap. */
export function unreadText(count: number): string {
  return count >= EVENT_CHAT_UNREAD_CAP ? `${EVENT_CHAT_UNREAD_CAP}+` : String(count);
}

/** "Sat 14 Nov", with the year when it isn't this year. */
export function chatDate(iso: string, now: Date = new Date(), timeZone: string = PLATFORM_TIME_ZONE): string {
  return formatDayWithYear(iso, now, timeZone);
}

/** "14 Feb" (entry rows). */
export function chatDayMonth(iso: string, timeZone: string = PLATFORM_TIME_ZONE): string {
  return formatDayMonth(iso, timeZone);
}

/** "Sat 14 Nov, 8:00 pm" (the panel's meta and the rail). */
export function eventWhen(event: Pick<ChatEventInfo, "startsAt" | "timeZone">): string {
  return `${formatEventDateShort(event.startsAt, event.timeZone)}, ${formatEventTime(event.startsAt, event.timeZone)}`;
}

/** "128 members" (null under 3: not shown). */
export function membersText(count: number | null): string | null {
  return count === null ? null : `${count} ${count === 1 ? "member" : "members"}`;
}

/**
 * Why the composer is replaced (§5.7), or null when they can post. Read-only
 * after posting closes; paused by Sheltüh (locked); off by the host; timed
 * out; no ticket. `local`: what a refused send has just told us (a 403), until
 * the state is read again.
 */
export type ClosedReason =
  | { kind: "read_only"; closedOn: string; deletesOn: string }
  | { kind: "locked" }
  | { kind: "off" }
  | { kind: "muted"; until: string; untilEnd: boolean }
  | { kind: "no_ticket" }
  | { kind: "suspended" }
  | { kind: "unverified" };

export function closedReason(
  state: EventChatState,
  { now, eventEndsAt, local }: { now: Date; eventEndsAt?: string; local?: ClosedReason | null },
): ClosedReason | null {
  if (state.phase === "read_only" || state.phase === "deleted" || now.getTime() >= Date.parse(state.postingClosesAt)) {
    return { kind: "read_only", closedOn: state.postingClosesAt, deletesOn: state.deletesAt };
  }
  if (state.locked) return { kind: "locked" };
  if (!state.enabled) return { kind: "off" };
  const mutedUntil = local?.kind === "muted" ? local.until : state.me.mutedUntil;
  if (mutedUntil && Date.parse(mutedUntil) > now.getTime()) {
    return { kind: "muted", until: mutedUntil, untilEnd: eventEndsAt !== undefined && Date.parse(mutedUntil) >= Date.parse(eventEndsAt) };
  }
  if (local && local.kind !== "muted") return local;
  if (!state.me.canPost && state.me.member) return { kind: "no_ticket" };
  return null;
}

/** The bar's sentence for a closed reason (§5.7). */
export function closedText(reason: ClosedReason, now: Date, timeZone: string = PLATFORM_TIME_ZONE): string {
  switch (reason.kind) {
    case "read_only":
      return `Chat closed on ${chatDate(reason.closedOn, now, timeZone)}. You can read it until ${chatDate(reason.deletesOn, now, timeZone)}.`;
    case "locked":
      return "This chat is paused by Sheltüh.";
    case "off":
      return "The host has turned chat off.";
    case "muted":
      return reason.untilEnd
        ? "The host has timed you out until the event ends."
        : `The host has timed you out until ${formatEventTime(reason.until, timeZone)}.`;
    case "no_ticket":
      return "Only ticket holders can post. You can still read.";
    case "suspended":
      return "Your profile can’t post right now.";
    case "unverified":
      return "Confirm your email to post.";
  }
}

/** The composer's check before sending (§5.6): an empty box, or over the limit. Null when it can go. */
export function composerProblem(text: string, length: number): "empty" | "too_long" | null {
  if (text.trim() === "") return "empty";
  if (length > EVENT_CHAT_MESSAGE_MAX_LENGTH) return "too_long";
  return null;
}

/** "520/500. Shorten it to send." */
export function tooLongText(length: number): string {
  return `${length}/${EVENT_CHAT_MESSAGE_MAX_LENGTH}. Shorten it to send.`;
}

/** Whole minutes from now until the event ends (for "Until the event ends"), or null when it has ended. */
export function minutesUntil(iso: string, now: Date): number | null {
  const ms = Date.parse(iso) - now.getTime();
  return ms > 0 ? Math.ceil(ms / 60_000) : null;
}

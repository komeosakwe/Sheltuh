import { formatEventDateKey, formatEventTime, type EventChatMessage } from "~/shared";
import { dayLabel } from "./chat-words";

/** A message of the account's own that the server hasn't taken yet (docs/design/event-chat.md §5.4). */
export interface PendingMessage {
  /** Made once, sent again on every retry: the server gives the first one back, never two. */
  clientId: string;
  body: string;
  /**
   * `sending`: the request is out. `waiting`: offline, sent when the connection's back. `busy`: the room is full,
   * sent when its countdown ends. `failed`: Try again or Delete. `refused`: the API's field error (Edit or Delete).
   */
  state: "sending" | "waiting" | "busy" | "failed" | "refused";
  /** The API's sentence for `refused`. */
  error?: string;
}

/** Two messages from one sender less than this apart are one run (§5.4). */
export const RUN_GAP_MS = 5 * 60_000;

/** One row of the chat's list, oldest first. */
export type ChatRow =
  | { kind: "break"; key: string; label: string }
  | { kind: "message"; key: string; message: EventChatMessage; first: boolean; last: boolean }
  | { kind: "pending"; key: string; pending: PendingMessage; first: boolean; last: boolean };

/** `incoming` added to `items` (a message already there is replaced by the newer copy), in seq order. */
export function mergeMessages(items: readonly EventChatMessage[], incoming: readonly EventChatMessage[]): EventChatMessage[] {
  if (incoming.length === 0) return items as EventChatMessage[];
  const byId = new Map(items.map((message) => [message.messageId, message]));
  for (const message of incoming) byId.set(message.messageId, message);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * `items` without the ids a poll says were hidden or deleted. `keep` keeps one anyway: a host's own hide (they still
 * see it, marked), which the poll lists as removed like any other.
 */
export function dropRemoved(items: readonly EventChatMessage[], removed: readonly string[], keep: (message: EventChatMessage) => boolean = () => false): EventChatMessage[] {
  if (removed.length === 0) return items as EventChatMessage[];
  const gone = new Set(removed);
  return items.filter((message) => !gone.has(message.messageId) || keep(message));
}

interface RowContext {
  now: Date;
  zone: string;
  /** The event's times, for the "Event starts" and "Event ended" breaks; null when the event isn't read. */
  startsAt: string | null;
  endsAt: string | null;
}

type Entry = { at: number; iso: string; sender: string } & ({ kind: "message"; message: EventChatMessage } | { kind: "pending"; pending: PendingMessage });

/**
 * The list's rows: messages, then the account's unsent ones (always at the end, newest last), with a break at each new
 * day ("Today", "Yesterday", "Sat 14 Nov") and, where there are messages either side of them, the event's start and end
 * (§5.5). Each message knows whether it starts its run (the name line) and ends it (the time and the avatar).
 */
export function chatRows(items: readonly EventChatMessage[], pending: readonly PendingMessage[], context: RowContext): ChatRow[] {
  const nowIso = context.now.toISOString();
  const entries: Entry[] = [
    ...items.map((message): Entry => ({ kind: "message", message, at: Date.parse(message.sentAt), iso: message.sentAt, sender: message.fromYou ? "you" : message.sender.chatMemberId })),
    ...pending.map((item): Entry => ({ kind: "pending", pending: item, at: context.now.getTime(), iso: nowIso, sender: "you" })),
  ];
  const moments = [
    context.startsAt ? { at: Date.parse(context.startsAt), label: `Event starts · ${formatEventTime(context.startsAt, context.zone)}`, key: "starts" } : null,
    context.endsAt ? { at: Date.parse(context.endsAt), label: `Event ended · ${formatEventTime(context.endsAt, context.zone)}`, key: "ended" } : null,
  ].filter((moment): moment is { at: number; label: string; key: string } => moment !== null && Number.isFinite(moment.at));

  const rows: ChatRow[] = [];
  const todayKey = formatEventDateKey(nowIso, context.zone);
  const yesterdayKey = formatEventDateKey(new Date(context.now.getTime() - 86_400_000).toISOString(), context.zone);
  let lastDay: string | null = null;
  entries.forEach((entry, index) => {
    const previous = entries[index - 1];
    const next = entries[index + 1];
    const day = formatEventDateKey(entry.iso, context.zone);
    let broke = false;
    if (day !== lastDay) {
      const label = day === todayKey ? "Today" : day === yesterdayKey ? "Yesterday" : dayLabel(entry.iso, context.now, context.zone);
      rows.push({ kind: "break", key: `day-${day}`, label });
      lastDay = day;
      broke = true;
    }
    if (previous) {
      for (const moment of moments) {
        if (previous.at < moment.at && entry.at >= moment.at) {
          rows.push({ kind: "break", key: `moment-${moment.key}`, label: moment.label });
          broke = true;
        }
      }
    }
    const first = broke || !previous || !sameRun(previous, entry);
    const nextBreaks = !next || formatEventDateKey(next.iso, context.zone) !== day || moments.some((moment) => entry.at < moment.at && next.at >= moment.at);
    const last = nextBreaks || !sameRun(entry, next);
    rows.push(
      entry.kind === "message"
        ? { kind: "message", key: entry.message.messageId, message: entry.message, first, last }
        : { kind: "pending", key: `pending-${entry.pending.clientId}`, pending: entry.pending, first, last },
    );
  });
  return rows;
}

function sameRun(a: Entry, b: Entry): boolean {
  return a.sender === b.sender && b.at - a.at < RUN_GAP_MS;
}

/** What a screen reader says for a message (§7): "Mia T., 8:05 pm: text", "Here & Now, host, 8:05 pm: text", "You, 8:07 pm: text". */
export function messageLabel(message: EventChatMessage, zone: string): string {
  const time = formatEventTime(message.sentAt, zone);
  const who = message.fromYou ? "You" : message.sender.isHost ? `${message.sender.displayName}, host` : message.sender.displayName;
  return `${who}, ${time}: ${message.body}${message.hidden ? ". Hidden from members" : ""}`;
}

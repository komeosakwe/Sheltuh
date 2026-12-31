/**
 * Event chat's rules (docs/architecture.md, "Event chat"): the owner's
 * decisions as named values, shared by the API (lib/server/event-chat.ts,
 * which passes them to the database functions) and the web and app (copy and
 * timers). No server-only imports: safe in client code and on the phone
 * (mobile/shared-modules.json).
 *
 * Changing one changes the API's behaviour on the next deploy, except
 * EVENT_MEDIA_KEEP_DAYS, which the daily purge also has in SQL
 * (private.purge_event_media): change both, in a new migration.
 */

// D1: timing and retention.

/** The chat opens (to join and to post) this many hours before the event starts. */
export const EVENT_CHAT_OPENS_BEFORE_START_HOURS = 24;
/** Posting closes this many hours after the event ends; after that it's read-only. */
export const EVENT_CHAT_POSTING_CLOSES_AFTER_END_HOURS = 24;
/**
 * Everything in an event's chat (and later its album) is deleted this many
 * days after the event ends. Until then members can still join, read-only.
 * The purge's SQL says the same (see above).
 */
export const EVENT_MEDIA_KEEP_DAYS = 90;

// D2: who switches it on.

/**
 * Whether an event's chat is on before its host (or an admin) has chosen.
 * Off: hosts opt in. Events run by Sheltüh for an organiser without an
 * account have no host to moderate, so they stay off unless an admin turns
 * one on.
 */
export const EVENT_CHAT_ON_BY_DEFAULT = false;

// D3: who can join.

/**
 * Whether a member needs a ticket for the event (bought with their confirmed
 * email and not given away, or transferred to them) to join and to post. The
 * host never does. A profile (a display name and the 18+ confirmation) is
 * always needed: it's the name the chat shows.
 */
export const EVENT_CHAT_TICKET_REQUIRED = true;

// D4: links.

/** Whether members' messages may contain links. The host's always may. */
export const EVENT_CHAT_MEMBER_LINKS_ALLOWED = false;

// D6: automatic hiding.

/** A message reported by this many different members is hidden until an admin looks at it. */
export const EVENT_CHAT_AUTO_HIDE_REPORTERS = 3;

// D12: limits.

/** A message's longest length, in characters (code points, like the database's char_length). */
export const EVENT_CHAT_MESSAGE_MAX_LENGTH = 500;
/** Messages per page and per poll. */
export const EVENT_CHAT_PAGE_SIZE = 50;
/** Joins per member. */
export const EVENT_CHAT_JOIN_LIMIT = { hits: 30, window: "1 hour" } as const;
/** Reads (pages and polls) per member. */
export const EVENT_CHAT_READ_LIMIT = { hits: 600, window: "10 minutes" } as const;
/** Messages per member, per minute and per hour. */
export const EVENT_CHAT_SEND_PER_MINUTE = 10;
export const EVENT_CHAT_SEND_PER_HOUR = 120;
/** Messages per event per minute, from everyone; past it a send is 429 `busy`. */
export const EVENT_CHAT_EVENT_SEND_PER_MINUTE = 60;
/** The host's switch changes per account. */
export const EVENT_CHAT_SETTINGS_LIMIT = { hits: 30, window: "1 hour" } as const;
/** The host's hides, shows and timeouts together, per account (an admin's aren't limited; a no-op uses nothing). */
export const EVENT_CHAT_MODERATION_LIMIT = { hits: 120, window: "1 hour" } as const;
/** The longest timeout a host or admin can give, in minutes (7 days). */
export const EVENT_CHAT_MAX_MUTE_MINUTES = 7 * 24 * 60;
/** Below this many members the member count is withheld (null): small numbers can identify people. */
export const EVENT_CHAT_MEMBER_COUNT_THRESHOLD = 3;
/** Unread counts stop here (shown as "99+"). */
export const EVENT_CHAT_UNREAD_CAP = 99;
/** A report keeps up to this many messages either side of the reported one. */
export const EVENT_CHAT_REPORT_CONTEXT = 5;

/**
 * Polls give back what was hidden or deleted since `since`, looking this many
 * seconds further back, so a removal saved just before a poll's own moment
 * isn't missed. Removals are kept 2 days: a screen away longer reloads.
 */
export const EVENT_CHAT_REMOVALS_OVERLAP_SECONDS = 60;
/**
 * How old a poll's `since` may be: removals are kept 2 days
 * (private.purge_event_media), less the overlap above. Older (or more than
 * EVENT_CHAT_SINCE_MAX_AHEAD_SECONDS ahead of the server's clock) is 400
 * `since_out_of_range`: load the newest page again, without `since`.
 */
export const EVENT_CHAT_SINCE_MAX_AGE_SECONDS = 2 * 24 * 60 * 60 - EVENT_CHAT_REMOVALS_OVERLAP_SECONDS;
export const EVENT_CHAT_SINCE_MAX_AHEAD_SECONDS = 5 * 60;
/** At most this many ids in a poll's `removedSince`; past it the page says `reload: true` instead. */
export const EVENT_CHAT_REMOVALS_CAP = 500;

/**
 * How often a client polls GET …/chat/messages?after=: fast while things are
 * happening, slower when quiet. Stop while the screen is hidden or the app is
 * in the background, and poll at once when it comes back.
 */
export const EVENT_CHAT_POLL_MS = {
  /** Something arrived in the last minute. */
  active: 3_000,
  quiet: 8_000,
  /** Nothing for 5 minutes. */
  idle: 15_000,
} as const;
export const EVENT_CHAT_ACTIVE_WINDOW_MS = 60_000;
export const EVENT_CHAT_IDLE_AFTER_MS = 5 * 60_000;

/** The poll interval after `sinceLastMessageMs` without a new message. */
export function eventChatPollInterval(sinceLastMessageMs: number): number {
  if (sinceLastMessageMs < EVENT_CHAT_ACTIVE_WINDOW_MS) return EVENT_CHAT_POLL_MS.active;
  if (sinceLastMessageMs < EVENT_CHAT_IDLE_AFTER_MS) return EVENT_CHAT_POLL_MS.quiet;
  return EVENT_CHAT_POLL_MS.idle;
}

/** The phases of an event's chat by the clock (EventChatState.phase). */
export type EventChatPhase = "not_open" | "open" | "read_only" | "deleted";

const HOUR_MS = 3_600_000;

/** When an event's chat opens, closes to posting, and is deleted. */
export function eventChatTimes(startsAt: string | Date, endsAt: string | Date): { opensAt: Date; postingClosesAt: Date; deletesAt: Date } {
  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  return {
    opensAt: new Date(start - EVENT_CHAT_OPENS_BEFORE_START_HOURS * HOUR_MS),
    postingClosesAt: new Date(end + EVENT_CHAT_POSTING_CLOSES_AFTER_END_HOURS * HOUR_MS),
    deletesAt: new Date(end + EVENT_MEDIA_KEEP_DAYS * 24 * HOUR_MS),
  };
}

/** The phase at `now`. */
export function eventChatPhase(times: { opensAt: Date; postingClosesAt: Date; deletesAt: Date }, now: Date): EventChatPhase {
  const t = now.getTime();
  if (t < times.opensAt.getTime()) return "not_open";
  if (t < times.postingClosesAt.getTime()) return "open";
  if (t < times.deletesAt.getTime()) return "read_only";
  return "deleted";
}

/** The rules a member accepts by joining. Wording to be approved by the owner before the flag goes on. */
export const EVENT_CHAT_RULES: readonly string[] = [
  "Be kind. No harassment, hate or threats.",
  "Keep it about the event. No spam, selling or ads.",
  "Don’t share anyone’s personal details.",
  ...(EVENT_CHAT_MEMBER_LINKS_ALLOWED ? [] : ["Only the host can post links."]),
  "Report anything that breaks these rules. Sheltüh can remove messages and suspend members.",
];

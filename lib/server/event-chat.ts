/**
 * Event chat's server side (docs/architecture.md, "Event chat"): whether it's
 * switched on and migrated, input parsing, the SQL the handlers share, and
 * the records they answer with. The rules themselves are
 * lib/event-chat-rules.ts; the handlers lib/server/handlers/event-chat.ts;
 * the atomic steps supabase/migrations/20270107000000_event_chat.sql.
 */
import { eventChatEnabled } from "@/lib/event-chat-flag";
import {
  EVENT_CHAT_MAX_MUTE_MINUTES,
  EVENT_CHAT_MEMBER_COUNT_THRESHOLD,
  EVENT_CHAT_MESSAGE_MAX_LENGTH,
  EVENT_CHAT_OPENS_BEFORE_START_HOURS,
  EVENT_CHAT_POSTING_CLOSES_AFTER_END_HOURS,
  EVENT_CHAT_SINCE_MAX_AGE_SECONDS,
  EVENT_CHAT_SINCE_MAX_AHEAD_SECONDS,
  EVENT_CHAT_TICKET_REQUIRED,
  EVENT_MEDIA_KEEP_DAYS,
  eventChatPhase,
  eventChatTimes,
} from "@/lib/event-chat-rules";
import { skeleton } from "@/lib/lookalikes";
import type { Db } from "./db";
import { HttpError } from "./http";
import { parseMessageText } from "./message-input";
import { isUuid } from "./pagination";
import { containsLink } from "./profile-input";
import { tablesReady } from "./schema-ready";
import type { AdminEventChatMessage, EventChatJoinBlocked, EventChatMessage, EventChatState } from "./types";
import { fail } from "./validation";

/** Whether 20270107000000_event_chat.sql is applied. */
export const eventChatReady = tablesReady(
  "private.event_chats",
  "private.event_chat_members",
  "private.event_chat_messages",
  "private.event_chat_removals",
  "private.event_chat_moderation_log",
);

export const EVENT_CHAT_UNAVAILABLE = "Event chat isn't available yet.";

/** 503 `event_chat_unavailable` until the migration is applied. Everything that touches the tables. */
export async function requireEventChatTables(db: Db): Promise<void> {
  if (!(await eventChatReady(db))) throw new HttpError(503, EVENT_CHAT_UNAVAILABLE, undefined, { code: "event_chat_unavailable" });
}

/**
 * 503 `event_chat_off` while NEXT_PUBLIC_EVENT_CHAT isn't "1" (lib/event-chat-flag.ts), then the tables. Joining,
 * reading, sending and the host's switch; leaving, deleting your own messages, reports, blocks and admins' routes
 * only need the tables.
 */
export async function requireEventChatOn(db: Db): Promise<void> {
  if (!eventChatEnabled()) throw new HttpError(503, "Event chat is switched off.", undefined, { code: "event_chat_off" });
  await requireEventChatTables(db);
}

/** The rules' hours and days as the database functions take them (intervals). */
export const OPENS_BEFORE = `${EVENT_CHAT_OPENS_BEFORE_START_HOURS} hours`;
export const POSTING_AFTER = `${EVENT_CHAT_POSTING_CLOSES_AFTER_END_HOURS} hours`;
export const KEEP_FOR = `${EVENT_MEDIA_KEEP_DAYS} days`;

export const EVENT_NOT_FOUND = "Event not found.";
export const MESSAGE_NOT_FOUND = "Message not found.";
export const MEMBER_NOT_FOUND = "We couldn't find that member in this chat.";

/** An id in the path: malformed can't exist, so it's the same 404 as an unknown one. */
export function pathId(value: string, notFound: string): string {
  if (!isUuid(value)) throw new HttpError(404, notFound);
  return value;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/**
 * Words a chat message may not contain (Apple's guideline 1.2 asks for a
 * filter). Maintained by the owner: add a word in lower case; it's matched
 * as a whole word on a confusable skeleton (lib/lookalikes.ts), so
 * lookalike letters and case don't get round it. Empty until the owner fills
 * it in, before the flag goes on.
 */
export const EVENT_CHAT_BLOCKED_WORDS: readonly string[] = [];

/** Whether `text` has one of `words` as a whole word (compared on skeletons). */
export function containsBlockedWord(text: string, words: readonly string[] = EVENT_CHAT_BLOCKED_WORDS): boolean {
  if (words.length === 0) return false;
  const blocked = new Set(words.map(skeleton));
  return skeleton(text)
    .split(/[^\p{L}\p{N}]+/u)
    .some((word) => word !== "" && blocked.has(word));
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const given = (value: unknown) => value !== undefined && value !== null;

/** Fails unless `body` has only `keys`. */
function onlyKeys(body: Record<string, unknown>, keys: string[], errors: Record<string, string>): void {
  const extra = Object.keys(body).filter((key) => !keys.includes(key));
  if (extra.length > 0) errors[extra[0]] = "Not a field this takes.";
}

/** POST …/chat/messages {body, clientId}: the cleaned text, whether it has a link, and the client's id. */
export function parseChatSend(
  body: Record<string, unknown>,
  words: readonly string[] = EVENT_CHAT_BLOCKED_WORDS,
): { body: string; hasLink: boolean; clientId: string } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["body", "clientId"], errors);
  const text = parseMessageText(body.body, "body", errors, { allowLinks: true, maxLength: EVENT_CHAT_MESSAGE_MAX_LENGTH });
  if (text && containsBlockedWord(text, words)) errors.body = "That message has a word that isn't allowed in event chats.";
  if (typeof body.clientId !== "string" || !isUuid(body.clientId)) errors.clientId = "Send a new uuid for each message.";
  if (Object.keys(errors).length > 0) fail(errors);
  return { body: text, hasLink: containsLink(text), clientId: (body.clientId as string).toLowerCase() };
}

/** PUT …/chat/me {acceptRules: true}. */
export function parseChatJoin(body: Record<string, unknown>): void {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["acceptRules"], errors);
  if (body.acceptRules !== true) errors.acceptRules = "Accept the community rules to join.";
  if (Object.keys(errors).length > 0) fail(errors);
}

/** An optional moderation reason (1–500 characters, plain text). */
function parseReason(value: unknown, errors: Record<string, string>): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return parseMessageText(value, "reason", errors, { allowLinks: true, label: "Reasons", maxLength: 500 }) || undefined;
}

/** POST …/hide and …/unhide {reason?}. */
export function parseChatHide(body: Record<string, unknown>): { reason?: string } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["reason"], errors);
  const reason = parseReason(body.reason, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { reason };
}

/** POST …/members/{chatMemberId}/mute {minutes, reason?}: minutes 1…EVENT_CHAT_MAX_MUTE_MINUTES, or null to lift it. */
export function parseChatMute(body: Record<string, unknown>): { minutes: number | null; reason?: string } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["minutes", "reason"], errors);
  const minutes = body.minutes;
  if (!(minutes === null || (Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= EVENT_CHAT_MAX_MUTE_MINUTES))) {
    errors.minutes = `A whole number of minutes from 1 to ${EVENT_CHAT_MAX_MUTE_MINUTES}, or null to let them post again.`;
  }
  const reason = parseReason(body.reason, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { minutes: minutes as number | null, reason };
}

/** PUT …/chat/settings {enabled}. */
export function parseChatSettings(body: Record<string, unknown>): { enabled: boolean } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["enabled"], errors);
  if (typeof body.enabled !== "boolean") errors.enabled = "Must be true or false.";
  if (Object.keys(errors).length > 0) fail(errors);
  return { enabled: body.enabled as boolean };
}

/** PUT /admin/events/{id}/chat/lock {locked, reason?}. */
export function parseChatLock(body: Record<string, unknown>): { locked: boolean; reason?: string } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["locked", "reason"], errors);
  if (typeof body.locked !== "boolean") errors.locked = "Must be true or false.";
  const reason = parseReason(body.reason, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { locked: body.locked as boolean, reason };
}

/** POST …/chat/read {seq}: a whole number from 0. */
export function parseChatRead(body: Record<string, unknown>): number {
  const seq = body.seq;
  if (!Number.isSafeInteger(seq) || (seq as number) < 0) fail({ seq: "The seq of the last message read." });
  return seq as number;
}

const SEQ = /^(0|[1-9][0-9]{0,14})$/;

/** A seq in the query string (`after` / `before`), or undefined. 400 if malformed. */
export function parseSeqParam(value: string | null, field: string): number | undefined {
  if (value === null || value === "") return undefined;
  if (!SEQ.test(value)) fail({ [field]: "Must be a message's seq." });
  return Number(value);
}

/**
 * An ISO time in the query string (`since`), or undefined. 400 if malformed; 400 `since_out_of_range` if older than
 * EVENT_CHAT_SINCE_MAX_AGE_SECONDS (its removals may be gone) or more than EVENT_CHAT_SINCE_MAX_AHEAD_SECONDS ahead of
 * `now`: the client loads the newest page again, without it.
 */
export function parseSinceParam(value: string | null, now: number = Date.now()): Date | undefined {
  if (value === null || value === "") return undefined;
  const at = new Date(value);
  if (value.length > 40 || Number.isNaN(at.getTime())) fail({ since: "Must be the serverTime of an earlier answer." });
  const t = at.getTime();
  if (t < now - EVENT_CHAT_SINCE_MAX_AGE_SECONDS * 1000 || t > now + EVENT_CHAT_SINCE_MAX_AHEAD_SECONDS * 1000) {
    throw new HttpError(400, "This chat has changed too much since then. Load it again.", { since: "Too long ago, or in the future." }, {
      code: "since_out_of_range",
    });
  }
  return at;
}

/** Whether a POST /api/reports body is about an event chat message. */
export const isEventChatReport = (body: Record<string, unknown>) => given(body.chatMessageId);

/** Whether a POST /api/blocks body is by chatMemberId. */
export const isChatMemberBlock = (body: Record<string, unknown>) => given(body.chatMemberId);

/** POST /api/blocks {chatMemberId}, and no other target. */
export function parseChatMemberBlock(body: Record<string, unknown>, notFound: string): string {
  if ([body.conversationId, body.attendeeId, body.profileId].some(given)) {
    fail({ chatMemberId: "Give exactly one of conversationId, attendeeId, profileId or chatMemberId." });
  }
  if (typeof body.chatMemberId !== "string") fail({ chatMemberId: "Invalid id." });
  if (!isUuid(body.chatMemberId)) throw new HttpError(404, notFound);
  return body.chatMemberId;
}

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

/**
 * SQL: the chat message aliased `m` can be seen by `viewer`. `host`: SQL
 * that's true (never null) when the viewer is the event's host, who sees
 * hidden messages (marked). Nobody else does, the sender included. Messages
 * of suspended members are left out, and so, for anyone but the host, are
 * those between members who block one another either way: the host sees
 * every member here, so nobody can hide from the chat's moderation by
 * blocking its host. The viewer's own always show (unless hidden).
 */
export function chatMessageVisible(viewer: string, host: string): string {
  return `(m.hidden_at is null or ${host})
    and (m.sender_id = ${viewer} or (
      not exists (select 1 from private.social_suspensions s where s.user_id = m.sender_id)
      and (${host} or not exists (select 1 from public.user_blocks b
                       where (b.blocker_id = ${viewer} and b.blocked_id = m.sender_id)
                          or (b.blocker_id = m.sender_id and b.blocked_id = ${viewer})))))`;
}

/** SQL: the caller (`viewer`) is the host of the event whose organiser is aliased `o`. Never null (no owner: no host). */
export function chatHostSql(viewer: string): string {
  return `coalesce(o.owner_user_id = ${viewer} and o.status = 'approved', false)`;
}

/**
 * SQL: a message aliased `m` as JSON, with its sender (the member row `sm`, the profile `p`) as the viewer
 * (`viewer`) sees them. `hostId`, `hostName`: the event's organiser's account and name (the host's display name).
 */
export function chatMessageJson(viewer: string, hostId: string, hostName: string): string {
  return `json_build_object(
    'messageId', m.id, 'seq', m.seq, 'body', m.body, 'sentAt', m.created_at, 'hiddenBy', m.hidden_by,
    'chatMemberId', sm.public_id,
    'displayName', coalesce(case when m.sender_id = ${hostId} then ${hostName} end, p.display_name, 'Former member'),
    'isHost', coalesce(m.sender_id = ${hostId}, false),
    'fromYou', m.sender_id = ${viewer})`;
}

/** The joins chatMessageJson needs, after `from private.event_chat_messages m`. */
export const CHAT_MESSAGE_JOINS = `
  join private.event_chat_members sm on sm.event_id = m.event_id and sm.user_id = m.sender_id
  left join public.profiles p on p.user_id = m.sender_id`;

/** A message as chatMessageJson built it. */
export interface ChatMessageRow {
  messageId: string;
  seq: number;
  body: string;
  sentAt: string;
  hiddenBy: "host" | "admin" | "reports" | null;
  chatMemberId: string;
  displayName: string;
  isHost: boolean;
  fromYou: boolean;
}

const iso = (value: string | Date) => new Date(value).toISOString();

export function toEventChatMessage(row: ChatMessageRow): EventChatMessage {
  return {
    messageId: row.messageId,
    seq: Number(row.seq),
    body: row.body,
    sentAt: iso(row.sentAt),
    sender: { chatMemberId: row.chatMemberId, displayName: row.displayName, isHost: row.isHost },
    fromYou: row.fromYou,
    ...(row.hiddenBy ? { hidden: true as const } : {}),
  };
}

export function toAdminEventChatMessage(row: ChatMessageRow): AdminEventChatMessage {
  return {
    messageId: row.messageId,
    seq: Number(row.seq),
    body: row.body,
    sentAt: iso(row.sentAt),
    sender: { chatMemberId: row.chatMemberId, displayName: row.displayName, isHost: row.isHost },
    ...(row.hiddenBy ? { hiddenBy: row.hiddenBy } : {}),
  };
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** What GET …/chat reads in one statement (eventChatStateSql). */
export interface ChatStateRow {
  now: Date | string;
  starts_at: Date | string;
  ends_at: Date | string;
  listed: boolean;
  is_host: boolean;
  enabled: boolean;
  locked: boolean;
  public_id: string | null;
  member: boolean;
  last_read_seq: number | string;
  muted_until: Date | string | null;
  suspended: boolean;
  has_profile: boolean;
  holds_ticket: boolean;
  member_count: number | null;
  unread: number | null;
}

/**
 * The caller's view of an event's chat. $1 event, $2 caller, $3 the default
 * (EVENT_CHAT_ON_BY_DEFAULT), $4 their confirmed email, $5 the unread cap + 1,
 * $6 whether members need a ticket (EVENT_CHAT_TICKET_REQUIRED).
 *
 * One statement. A member (not the host) whose ticket has gone (refunded,
 * given away) is taken out of the chat here, as a leave (left_at; their
 * messages and row stay), and answered as someone who isn't in it:
 * `joinBlocked: "no_ticket"`.
 */
export function eventChatStateSql(): string {
  const host = chatHostSql("$2");
  return `
    with st as (
      select now() as now, e.id as event_id, e.starts_at, e.ends_at,
             (e.status = 'published' and e.ticketing_mode = 'sheltuh') as listed,
             ${host} as is_host,
             coalesce(coalesce(c.chat_enabled, $3::boolean) and c.locked_at is null, false) as enabled,
             c.locked_at is not null as locked,
             x.public_id, (x.user_id is not null and x.left_at is null) as in_chat,
             coalesce(x.last_read_seq, 0) as last_read_seq, x.muted_until,
             exists (select 1 from private.social_suspensions s where s.user_id = $2) as suspended,
             exists (select 1 from public.profiles p where p.user_id = $2) as has_profile,
             (not ${host} and $4::text is not null
                and exists (select 1 from private.member_held_tickets($2, $4::text) h where h.event_id = e.id)) as holds_ticket
        from public.events e
        join public.organisers o on o.id = e.organiser_id
        left join private.event_chats c on c.event_id = e.id
        left join private.event_chat_members x on x.event_id = e.id and x.user_id = $2
       where e.id = $1),
    sm as (
      select st.*, st.in_chat and (st.is_host or not $6::boolean or st.holds_ticket) as member from st),
    gone as (
      update private.event_chat_members x set left_at = now()
        from sm
       where x.event_id = $1 and x.user_id = $2 and x.left_at is null and sm.in_chat and not sm.member
      returning 1)
    select sm.now, sm.starts_at, sm.ends_at, sm.listed, sm.is_host, sm.enabled, sm.locked, sm.public_id, sm.member,
           sm.last_read_seq, sm.muted_until, sm.suspended, sm.has_profile, sm.holds_ticket,
           case when sm.member or sm.is_host then
             (select count(*)::int from private.event_chat_members cm
               where cm.event_id = sm.event_id and cm.left_at is null
                 and not exists (select 1 from private.social_suspensions s where s.user_id = cm.user_id))
           end as member_count,
           case when sm.member then
             (select count(*)::int from (
                select 1 from private.event_chat_messages m
                 where m.event_id = sm.event_id and m.seq > sm.last_read_seq and m.sender_id <> $2
                   and ${chatMessageVisible("$2", "sm.is_host")}
                 limit $5) unread)
           end as unread
      from sm`;
}

/** Why a caller who isn't in the chat can't join it now, in join_event_chat's order; undefined when they can. */
function joinBlocked(row: ChatStateRow, phase: EventChatState["phase"]): EventChatJoinBlocked | undefined {
  if (row.suspended) return "suspended";
  if (!row.enabled) return "chat_off";
  if (phase === "not_open") return "not_open";
  if (phase === "deleted") return "ended";
  if (row.is_host !== true && row.has_profile !== true) return "no_profile";
  if (row.is_host !== true && EVENT_CHAT_TICKET_REQUIRED && row.holds_ticket !== true) return "no_ticket";
  return undefined;
}

export function toEventChatState(eventId: string, row: ChatStateRow, unreadCap: number): EventChatState {
  const now = new Date(row.now);
  // Strict booleans: a null from the database is never a yes.
  const isHost = row.is_host === true;
  const member = row.member === true;
  const times = eventChatTimes(row.starts_at, row.ends_at);
  const phase = eventChatPhase(times, now);
  const muted = row.muted_until && new Date(row.muted_until) > now ? new Date(row.muted_until) : undefined;
  const blocked = member ? undefined : joinBlocked(row, phase);
  const holds = isHost || !EVENT_CHAT_TICKET_REQUIRED || row.holds_ticket === true;
  return {
    eventId,
    enabled: row.enabled === true,
    locked: row.locked === true,
    phase,
    opensAt: times.opensAt.toISOString(),
    postingClosesAt: times.postingClosesAt.toISOString(),
    deletesAt: times.deletesAt.toISOString(),
    memberCount: typeof row.member_count === "number" && row.member_count >= EVENT_CHAT_MEMBER_COUNT_THRESHOLD ? row.member_count : null,
    me: {
      member,
      isHost,
      ...(row.public_id ? { chatMemberId: row.public_id } : {}),
      canJoin: !member && !blocked,
      ...(blocked ? { joinBlocked: blocked } : {}),
      canPost: member && row.suspended === false && row.enabled === true && phase === "open" && !muted && holds,
      ...(muted ? { mutedUntil: muted.toISOString() } : {}),
      lastReadSeq: Number(row.last_read_seq),
      unreadCount: Math.min(row.unread ?? 0, unreadCap),
    },
  };
}

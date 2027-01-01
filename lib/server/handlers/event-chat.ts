/**
 * Event chat (docs/architecture.md, "Event chat"): one group chat per event
 * for its ticket holders and its host, polled like direct messages. Every
 * response is `private, no-store`. Someone who isn't in the chat gets the
 * same 404 for its content as for an event that doesn't exist; the state
 * (GET …/chat) says only whether they could join. Who can do what is decided
 * again, under locks, by the database functions
 * (supabase/migrations/20270107000000_event_chat.sql).
 */
import {
  EVENT_CHAT_EVENT_SEND_PER_MINUTE,
  EVENT_CHAT_JOIN_LIMIT,
  EVENT_CHAT_MEMBER_LINKS_ALLOWED,
  EVENT_CHAT_MODERATION_LIMIT,
  EVENT_CHAT_ON_BY_DEFAULT,
  EVENT_CHAT_PAGE_SIZE,
  EVENT_CHAT_READ_LIMIT,
  EVENT_CHAT_REMOVALS_CAP,
  EVENT_CHAT_REMOVALS_OVERLAP_SECONDS,
  EVENT_CHAT_SEND_PER_HOUR,
  EVENT_CHAT_SEND_PER_MINUTE,
  EVENT_CHAT_SETTINGS_LIMIT,
  EVENT_CHAT_TICKET_REQUIRED,
  EVENT_CHAT_UNREAD_CAP,
} from "@/lib/event-chat-rules";
import { requireAdmin, requireCaller, requireVerifiedCaller, type Caller } from "../auth";
import type { Db } from "../db";
import { albumSummaryForChat } from "../event-album";
import {
  createdPrivate,
  HttpError,
  noContentPrivate,
  okPrivate,
  readJson,
  tooManyRequests,
  windowSeconds,
} from "../http";
import {
  CHAT_MESSAGE_JOINS,
  chatHostSql,
  chatMessageJson,
  chatMessageVisible,
  EVENT_NOT_FOUND,
  eventChatStateSql,
  KEEP_FOR,
  MEMBER_NOT_FOUND,
  MESSAGE_NOT_FOUND,
  OPENS_BEFORE,
  parseChatHide,
  parseChatJoin,
  parseChatLock,
  parseChatMute,
  parseChatRead,
  parseChatSend,
  parseChatSettings,
  parseSeqParam,
  parseSinceParam,
  pathId,
  POSTING_AFTER,
  requireEventChatOn,
  requireEventChatTables,
  toAdminEventChatMessage,
  toEventChatMessage,
  toEventChatState,
  type ChatMessageRow,
  type ChatStateRow,
} from "../event-chat";
import type { Handler } from "../route";
import type {
  AdminEventChatPage,
  EventChatMessage,
  EventChatMessagePage,
  EventChatMuteResult,
  EventChatSettings,
  EventChatState,
} from "../types";
import { fail } from "../validation";
import { logAdminRead } from "./member-profiles";

type EventParams = { eventId: string };

const SUSPENDED = "Your profile can't take part in event chats right now.";

function chatClosed(message: string, code: string): HttpError {
  return new HttpError(409, message, undefined, { code });
}

async function readState(db: Db, caller: Caller, eventId: string): Promise<EventChatState> {
  const [row] = await db.query<ChatStateRow>(eventChatStateSql(), [
    eventId,
    caller.userId,
    EVENT_CHAT_ON_BY_DEFAULT,
    caller.emailVerified && caller.email ? caller.email : null,
    EVENT_CHAT_UNREAD_CAP + 1,
    EVENT_CHAT_TICKET_REQUIRED,
  ]);
  if (!row?.listed) throw new HttpError(404, EVENT_NOT_FOUND);
  const state = toEventChatState(eventId, row, EVENT_CHAT_UNREAD_CAP);
  const album = await albumSummaryForChat(db, caller, eventId);
  return album ? { ...state, album } : state;
}

/**
 * GET /api/events/[eventId]/chat — the chat's state and the caller's place in
 * it (EventChatState). Verified email (403); a published, Sheltüh-ticketed
 * event (404 otherwise). The member count only for members and the host. A
 * member whose ticket has gone is taken out of the chat (as a leave) and
 * answered `member: false`, `joinBlocked: "no_ticket"`.
 */
export const getEventChat: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireEventChatOn(db);
  return okPrivate(await readState(db, caller, pathId(eventId, EVENT_NOT_FOUND)));
};

/**
 * PUT /api/events/[eventId]/chat/me {acceptRules: true} — joins (accepting the
 * community rules), or joins again after leaving. 200 EventChatState;
 * idempotent. 400 without acceptRules; 403 `suspended` or `no_ticket`; 404;
 * 409 `chat_off`, `chat_not_open`, `chat_ended` or `no_profile`; 429 past 30 an hour.
 */
export const joinEventChat: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireEventChatOn(db);
  parseChatJoin(await readJson(req));
  const id = pathId(eventId, EVENT_NOT_FOUND);
  const [{ result }] = await db.query<{ result: string }>(
    `select result from private.join_event_chat($1, $2, $3, $4, $5::interval, $6::interval, $7, $8, $9::interval)`,
    [
      id,
      caller.userId,
      caller.email,
      EVENT_CHAT_ON_BY_DEFAULT,
      OPENS_BEFORE,
      KEEP_FOR,
      EVENT_CHAT_TICKET_REQUIRED,
      EVENT_CHAT_JOIN_LIMIT.hits,
      EVENT_CHAT_JOIN_LIMIT.window,
    ],
  );
  switch (result) {
    case "joined":
      return okPrivate(await readState(db, caller, id));
    case "not_found":
      throw new HttpError(404, EVENT_NOT_FOUND);
    case "suspended":
      throw new HttpError(403, SUSPENDED, undefined, { code: "suspended" });
    case "no_ticket":
      throw new HttpError(403, "Only people with a ticket for this event can join its chat.", undefined, { code: "no_ticket" });
    case "no_profile":
      throw new HttpError(409, "Add your name to your profile to join the chat.", undefined, { code: "no_profile" });
    case "chat_off":
      throw chatClosed("This event's chat is switched off.", "chat_off");
    case "not_open":
      throw chatClosed("This event's chat isn't open yet.", "chat_not_open");
    case "ended":
      throw chatClosed("This event's chat has closed.", "chat_ended");
    case "rate_limited":
      throw tooManyRequests("You've joined a lot of chats. Try again later.", windowSeconds(EVENT_CHAT_JOIN_LIMIT.window));
  }
  throw new Error(`Unexpected join_event_chat result: ${result}`);
};

/**
 * DELETE /api/events/[eventId]/chat/me — leaves. Their messages stay. 204,
 * idempotent, whatever the chat's or the event's state (and whether or not
 * the feature is switched on); signed in is enough.
 */
export const leaveEventChat: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireEventChatTables(db);
  await db.query(`select private.leave_event_chat($1, $2)`, [pathId(eventId, EVENT_NOT_FOUND), caller.userId]);
  return noContentPrivate();
};

interface PollRow {
  ok: boolean;
  member: boolean | null;
  suspended: boolean | null;
  last_seq: number | string | null;
  items: ChatMessageRow[];
  removed: string[];
  server_time: Date | string;
}

/**
 * GET /api/events/[eventId]/chat/messages?after|before&since — members only
 * (404 for anyone else, 403 `suspended`). Oldest first: by default the newest
 * 50; `after` (a seq) the next ones, for polling; `before` the 50 before it.
 * `since` (the previous answer's serverTime): what was hidden or deleted since
 * then comes back in `removedSince`, up to EVENT_CHAT_REMOVALS_CAP (past it,
 * `reload: true` and none); a `since` more than 2 days old or 5 minutes ahead
 * is 400 `since_out_of_range`. A member (not the host) whose ticket has gone
 * is taken out of the chat (as a leave) and gets the 404. One statement,
 * rate-limited per member (429 with Retry-After).
 */
export const getEventChatMessages: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireEventChatOn(db);
  const qs = new URL(req.url).searchParams;
  const after = parseSeqParam(qs.get("after"), "after");
  const before = parseSeqParam(qs.get("before"), "before");
  if (after !== undefined && before !== undefined) fail({ after: "Use either after or before, not both." });
  const since = parseSinceParam(qs.get("since"));
  const id = pathId(eventId, EVENT_NOT_FOUND);

  const page = after !== undefined ? "m.seq > $4::bigint" : before !== undefined ? "m.seq < $4::bigint" : "$4::bigint is null";
  const order = after !== undefined ? "asc" : "desc";
  const [row] = await db.query<PollRow>(
    `with allowance as (select private.take_rate_limit($2, 'event_chat_reads', $5, $6::interval) as ok),
     v as (
       select o.owner_user_id as host_id, o.display_name as host_name, ${chatHostSql("$2")} as is_host,
              c.last_seq, (x.user_id is not null and x.left_at is null) as in_chat,
              exists (select 1 from private.social_suspensions s where s.user_id = $2) as suspended
         from public.events e
         join public.organisers o on o.id = e.organiser_id
         join private.event_chats c on c.event_id = e.id
         left join private.event_chat_members x on x.event_id = e.id and x.user_id = $2
        where e.id = $1 and e.status = 'published' and e.ticketing_mode = 'sheltuh'
     ),
     -- Still holding a ticket (members only; the host needs none): one whose ticket has gone is taken out.
     w as (
       select v.*, v.in_chat and (v.is_host or not $10::boolean
                or exists (select 1 from private.member_held_tickets($2, $11::text) h where h.event_id = $1)) as member
         from v
     ),
     gone as (
       update private.event_chat_members x set left_at = now()
         from w
        where x.event_id = $1 and x.user_id = $2 and x.left_at is null and w.in_chat and not w.member
       returning 1
     )
     select a.ok, w.member, w.suspended, w.last_seq,
            (select coalesce(json_agg(pg.msg order by pg.seq), '[]'::json) from (
               select m.seq, ${chatMessageJson("$2", "w.host_id", "w.host_name")} as msg
                 from private.event_chat_messages m ${CHAT_MESSAGE_JOINS}
                where w.member and not w.suspended and m.event_id = $1 and ${page}
                  and ${chatMessageVisible("$2", "w.is_host")}
                order by m.seq ${order}
                limit $3) pg) as items,
            (select coalesce(json_agg(r.message_id order by r.removed_at), '[]'::json) from (
               select r.message_id, r.removed_at
                 from private.event_chat_removals r
                where w.member and not w.suspended and r.event_id = $1
                  and r.removed_at > coalesce($7::timestamptz, now()) - make_interval(secs => $8)
                order by r.removed_at
                limit $9) r) as removed,
            now() as server_time
       from allowance a left join w on true`,
    [
      id,
      caller.userId,
      EVENT_CHAT_PAGE_SIZE + 1,
      after ?? before ?? null,
      EVENT_CHAT_READ_LIMIT.hits,
      EVENT_CHAT_READ_LIMIT.window,
      since?.toISOString() ?? null,
      EVENT_CHAT_REMOVALS_OVERLAP_SECONDS,
      EVENT_CHAT_REMOVALS_CAP + 1,
      EVENT_CHAT_TICKET_REQUIRED,
      caller.emailVerified && caller.email ? caller.email : null,
    ],
  );
  if (!row.ok) throw tooManyRequests("You're checking this chat very often. Try again in a few minutes.", windowSeconds(EVENT_CHAT_READ_LIMIT.window));
  if (row.member !== true) throw new HttpError(404, EVENT_NOT_FOUND);
  if (row.suspended) throw new HttpError(403, SUSPENDED, undefined, { code: "suspended" });

  const hasMore = row.items.length > EVENT_CHAT_PAGE_SIZE;
  // Oldest first: an `after` page drops its newest extra, the others their oldest.
  const rows = !hasMore ? row.items : after !== undefined ? row.items.slice(0, EVENT_CHAT_PAGE_SIZE) : row.items.slice(1);
  const items = rows.map(toEventChatMessage);
  const lastSeq = Number(row.last_seq);
  // Everything up to last_seq was in this statement's snapshot, so a poll from there misses nothing.
  let nextAfter: number | undefined;
  if (after !== undefined) nextAfter = hasMore ? items[items.length - 1].seq : Math.max(after, lastSeq);
  else if (before === undefined) nextAfter = lastSeq;
  // Too many removals to list: the client starts again from the newest page.
  const reload = row.removed.length > EVENT_CHAT_REMOVALS_CAP;
  const body: EventChatMessagePage = {
    items,
    ...(nextAfter !== undefined ? { nextAfter } : {}),
    hasMore,
    removedSince: reload ? [] : row.removed,
    ...(reload ? { reload: true as const } : {}),
    serverTime: new Date(row.server_time).toISOString(),
  };
  return okPrivate(body);
};

/** One message as `caller` sees it (just sent, hidden or shown). */
async function readMessage(db: Db, viewerId: string, eventId: string, messageId: string): Promise<EventChatMessage> {
  const [row] = await db.query<{ msg: ChatMessageRow }>(
    `select ${chatMessageJson("$3", "o.owner_user_id", "o.display_name")} as msg
       from private.event_chat_messages m ${CHAT_MESSAGE_JOINS}
       join public.events e on e.id = m.event_id
       join public.organisers o on o.id = e.organiser_id
      where m.id = $1 and m.event_id = $2`,
    [messageId, eventId, viewerId],
  );
  if (!row) throw new HttpError(404, MESSAGE_NOT_FOUND);
  return toEventChatMessage(row.msg);
}

/**
 * POST /api/events/[eventId]/chat/messages {body, clientId} — 201 with the
 * message; 200 with the first one when `clientId` was sent already (a retry:
 * nothing twice, no allowance used). 400 (text, a member's link, a filtered
 * word); 403 `suspended`, `muted` (with `mutedUntil`) or `no_ticket`; 404 not
 * in the chat; 409 `chat_closed` (off or locked) or `posting_closed` (before it
 * opens or after posting closed); 429 past 10 a minute or 120 an hour, or
 * `busy` (the event's 60 a minute, which the host and admins skip).
 */
export const sendEventChatMessage: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireEventChatOn(db);
  const input = parseChatSend(await readJson(req));
  const id = pathId(eventId, EVENT_NOT_FOUND);
  const [{ result, new_message_id: messageId }] = await db.query<{ result: string; new_message_id: string | null }>(
    `select result, new_message_id from private.send_event_chat_message(
       $1, $2, $3, $4, $5, $6, $7, $8::interval, $9::interval, $10, $11, $12, $13, $14, $15)`,
    [
      id,
      caller.userId,
      caller.email,
      input.clientId,
      input.body,
      input.hasLink,
      EVENT_CHAT_ON_BY_DEFAULT,
      OPENS_BEFORE,
      POSTING_AFTER,
      EVENT_CHAT_TICKET_REQUIRED,
      EVENT_CHAT_MEMBER_LINKS_ALLOWED,
      EVENT_CHAT_SEND_PER_MINUTE,
      EVENT_CHAT_SEND_PER_HOUR,
      EVENT_CHAT_EVENT_SEND_PER_MINUTE,
      caller.isAdmin,
    ],
  );
  switch (result) {
    case "sent":
      return createdPrivate(await readMessage(db, caller.userId, id, messageId as string));
    case "duplicate":
      return okPrivate(await readMessage(db, caller.userId, id, messageId as string));
    case "not_found":
      throw new HttpError(404, EVENT_NOT_FOUND);
    case "suspended":
      throw new HttpError(403, SUSPENDED, undefined, { code: "suspended" });
    case "muted": {
      const [{ until }] = await db.query<{ until: Date | string }>(
        `select muted_until as until from private.event_chat_members where event_id = $1 and user_id = $2`,
        [id, caller.userId],
      );
      throw new HttpError(403, "The host has paused your messages in this chat for now.", undefined, {
        code: "muted",
        mutedUntil: new Date(until).toISOString(),
      });
    }
    case "no_ticket":
      throw new HttpError(403, "Only people with a ticket for this event can post in its chat.", undefined, { code: "no_ticket" });
    case "chat_off":
      throw chatClosed("This event's chat is switched off.", "chat_closed");
    case "posting_closed":
      throw chatClosed("This chat isn't taking messages now.", "posting_closed");
    case "link":
      fail({ body: "Only the host can post links in this chat." });
      break;
    case "rate_limited_minute":
      throw tooManyRequests("You're sending messages too quickly. Wait a moment.", 60);
    case "rate_limited_hour":
      throw tooManyRequests("You've sent a lot of messages. Try again later.", windowSeconds("1 hour"));
    case "busy":
      throw tooManyRequests("This chat is very busy right now. Try again in a moment.", 60, undefined, { code: "busy" });
  }
  throw new Error(`Unexpected send_event_chat_message result: ${result}`);
};

/**
 * POST /api/events/[eventId]/chat/read {seq} — marks messages read up to
 * `seq` (at most the newest). Never moves back. 204; 404 not in the chat.
 */
export const markEventChatRead: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireEventChatOn(db);
  const seq = parseChatRead(await readJson(req));
  const updated = await db.query(
    `update private.event_chat_members x
        set last_read_seq = greatest(x.last_read_seq, least($3::bigint, c.last_seq))
       from private.event_chats c
      where c.event_id = x.event_id and x.event_id = $1 and x.user_id = $2 and x.left_at is null
     returning 1`,
    [pathId(eventId, EVENT_NOT_FOUND), caller.userId, seq],
  );
  if (updated.length === 0) throw new HttpError(404, EVENT_NOT_FOUND);
  return noContentPrivate();
};

/**
 * DELETE /api/events/[eventId]/chat/messages/[messageId] — deletes the
 * caller's own message (for everyone; reports keep their copy). 204,
 * idempotent; someone else's id is a no-op too. Always allowed, but a
 * message an admin or members' reports hid (hidden_by 'admin' / 'reports')
 * is left as it is (still 204), so what Sheltüh is reviewing isn't destroyed
 * under it. Nobody but the host and admins sees it meanwhile; it can be
 * deleted once an admin shows it again, and it goes with the chat's purge or
 * its author's account or profile.
 */
export const deleteEventChatMessage: Handler<EventParams & { messageId: string }> = async (
  req,
  { eventId, messageId },
  { db, verifyAccessToken },
) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireEventChatTables(db);
  await db.query(
    `delete from private.event_chat_messages m
      where m.id = $1 and m.event_id = $2 and m.sender_id = $3 and (m.hidden_by is null or m.hidden_by = 'host')`,
    [
      pathId(messageId, MESSAGE_NOT_FOUND),
      pathId(eventId, EVENT_NOT_FOUND),
      caller.userId,
    ],
  );
  return noContentPrivate();
};

const moderationLimited = () =>
  tooManyRequests("You've made a lot of moderation changes. Try again later.", windowSeconds(EVENT_CHAT_MODERATION_LIMIT.window));

function setHidden(hidden: boolean): Handler<EventParams & { messageId: string }> {
  return async (req, { eventId, messageId }, { db, verifyAccessToken }) => {
    const caller = await requireCaller(req, verifyAccessToken);
    await requireEventChatTables(db);
    const input = parseChatHide(await readJson(req));
    const event = pathId(eventId, EVENT_NOT_FOUND);
    const message = pathId(messageId, MESSAGE_NOT_FOUND);
    const [{ result }] = await db.query<{ result: string }>(
      `select result from private.set_event_chat_message_hidden($1, $2, $3, $4, $5, $6, $7, $8::interval)`,
      [
        event,
        message,
        caller.userId,
        caller.isAdmin,
        hidden,
        input.reason ?? null,
        EVENT_CHAT_MODERATION_LIMIT.hits,
        EVENT_CHAT_MODERATION_LIMIT.window,
      ],
    );
    switch (result) {
      case "hidden":
      case "shown":
      case "unchanged":
        return okPrivate(await readMessage(db, caller.userId, event, message));
      case "not_found":
        throw new HttpError(404, MESSAGE_NOT_FOUND);
      case "hidden_by_sheltuh":
        throw new HttpError(409, "Sheltüh hid this message. Contact support to have it shown again.", undefined, {
          code: "hidden_by_sheltuh",
        });
      case "rate_limited":
        throw moderationLimited();
    }
    throw new Error(`Unexpected set_event_chat_message_hidden result: ${result}`);
  };
}

/**
 * POST /api/events/[eventId]/chat/messages/[messageId]/hide {reason?} — the
 * event's host or an admin hides a message from members (logged). 200 with
 * the message (`hidden: true`), also when it already was; 404 for anyone
 * else, or an unknown message. Works whether the feature is on or off. The
 * host's hides, shows and timeouts share 120 an hour (429; a no-op uses none).
 */
export const hideEventChatMessage = setHidden(true);

/**
 * POST …/unhide {reason?} — shows it again. A host can't show one Sheltüh
 * hid (an admin, or enough reports): 409 `hidden_by_sheltuh`.
 */
export const unhideEventChatMessage = setHidden(false);

/**
 * POST /api/events/[eventId]/chat/members/[chatMemberId]/mute {minutes, reason?}
 * — the host or an admin times a member out of posting in this chat for
 * `minutes` (null lets them post again). Logged. 200 EventChatMuteResult; 400
 * the host themselves or bad minutes; 404 for anyone else, or an unknown member;
 * 429 past the host's moderation allowance (shared with hiding).
 */
export const muteEventChatMember: Handler<EventParams & { chatMemberId: string }> = async (
  req,
  { eventId, chatMemberId },
  { db, verifyAccessToken },
) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireEventChatTables(db);
  const input = parseChatMute(await readJson(req));
  const event = pathId(eventId, EVENT_NOT_FOUND);
  const member = pathId(chatMemberId, MEMBER_NOT_FOUND);
  const [row] = await db.query<{ result: string; muted_until: Date | string | null }>(
    `select result, muted_until from private.mute_event_chat_member(
       $1, $2, $3, $4, case when $5::integer is null then null else now() + make_interval(mins => $5::integer) end, $6,
       $7, $8::interval)`,
    [
      event,
      member,
      caller.userId,
      caller.isAdmin,
      input.minutes,
      input.reason ?? null,
      EVENT_CHAT_MODERATION_LIMIT.hits,
      EVENT_CHAT_MODERATION_LIMIT.window,
    ],
  );
  switch (row.result) {
    case "muted":
    case "unmuted":
      return okPrivate({
        chatMemberId: member,
        ...(row.muted_until ? { mutedUntil: new Date(row.muted_until).toISOString() } : {}),
      } satisfies EventChatMuteResult);
    case "not_found":
      throw new HttpError(404, MEMBER_NOT_FOUND);
    case "host":
      fail({ chatMemberId: "The host can't be paused." });
      break;
    case "self":
      fail({ chatMemberId: "You can't pause yourself." });
      break;
    case "rate_limited":
      throw moderationLimited();
  }
  throw new Error(`Unexpected mute_event_chat_member result: ${row.result}`);
};

/**
 * PUT /api/events/[eventId]/chat/settings {enabled} — the event's host (an
 * approved organiser) or an admin switches the chat on or off, at any status.
 * 200 EventChatSettings (also when unchanged); 403 organiser not approved;
 * 404 not theirs; 409 `external` or `chat_locked` (turning on while locked);
 * 429 past 30 changes an hour (not for admins).
 */
export const setEventChatSettings: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireEventChatOn(db);
  const input = parseChatSettings(await readJson(req));
  const id = pathId(eventId, EVENT_NOT_FOUND);
  const [row] = await db.query<{ result: string; enabled: boolean; locked: boolean }>(
    `select result, enabled, locked from private.set_event_chat_settings($1, $2, $3, $4, $5, $6, $7::interval)`,
    [
      id,
      caller.userId,
      caller.isAdmin,
      input.enabled,
      EVENT_CHAT_ON_BY_DEFAULT,
      EVENT_CHAT_SETTINGS_LIMIT.hits,
      EVENT_CHAT_SETTINGS_LIMIT.window,
    ],
  );
  switch (row.result) {
    case "updated":
    case "unchanged":
      return okPrivate({ eventId: id, enabled: row.enabled, locked: row.locked } satisfies EventChatSettings);
    case "not_found":
      throw new HttpError(404, EVENT_NOT_FOUND);
    case "not_approved":
      throw new HttpError(403, "Your organiser application must be approved before you can change this.");
    case "external":
      throw chatClosed("Tickets for this event are sold on another site, so it has no chat.", "external");
    case "locked":
      throw new HttpError(409, "Sheltüh turned this chat off. Contact support.", { enabled: "Sheltüh turned this chat off." }, {
        code: "chat_locked",
      });
    case "rate_limited":
      throw tooManyRequests("Too many changes. Try again later.", windowSeconds(EVENT_CHAT_SETTINGS_LIMIT.window));
  }
  throw new Error(`Unexpected set_event_chat_settings result: ${row.result}`);
};

/**
 * PUT /api/admin/events/[eventId]/chat/lock {locked, reason?} — admin: locks
 * an event's chat (off; the host can't turn it on) or unlocks it (it stays
 * off until switched on). Logged. 200 EventChatSettings; 404.
 */
export const adminSetEventChatLock: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  await requireEventChatTables(db);
  const input = parseChatLock(await readJson(req));
  const id = pathId(eventId, EVENT_NOT_FOUND);
  const [row] = await db.query<{ result: string; enabled: boolean; locked: boolean }>(
    `select result, enabled, locked from private.set_event_chat_lock($1, $2, $3, $4)`,
    [id, admin.userId, input.locked, input.reason ?? null],
  );
  if (row.result === "not_found") throw new HttpError(404, EVENT_NOT_FOUND);
  return okPrivate({ eventId: id, enabled: row.enabled, locked: row.locked } satisfies EventChatSettings);
};

/**
 * GET /api/admin/events/[eventId]/chat?before — admin: any event's chat,
 * hidden messages and suspended members' included, newest 50 first page,
 * oldest first in it. Every read is logged by ids only (the moderation log's
 * `admin_read`, and the server log), never the content.
 */
export const adminGetEventChat: Handler<EventParams> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  await requireEventChatTables(db);
  const before = parseSeqParam(new URL(req.url).searchParams.get("before"), "before");
  const id = pathId(eventId, EVENT_NOT_FOUND);
  const [event] = await db.query<{
    title: string;
    owner_user_id: string | null;
    display_name: string;
    chat_enabled: boolean | null;
    locked_at: Date | null;
    locked_reason: string | null;
  }>(
    `select e.title, o.owner_user_id, o.display_name, c.chat_enabled, c.locked_at, c.locked_reason
       from public.events e join public.organisers o on o.id = e.organiser_id
       left join private.event_chats c on c.event_id = e.id
      where e.id = $1`,
    [id],
  );
  if (!event) throw new HttpError(404, EVENT_NOT_FOUND);
  const rows = await db.query<{ msg: ChatMessageRow }>(
    `select ${chatMessageJson("$4", "$5::uuid", "$6::text")} as msg
       from private.event_chat_messages m ${CHAT_MESSAGE_JOINS}
      where m.event_id = $1 and ($2::bigint is null or m.seq < $2::bigint)
      order by m.seq desc limit $3`,
    [id, before ?? null, EVENT_CHAT_PAGE_SIZE + 1, admin.userId, event.owner_user_id, event.display_name],
  );
  await db.query(`insert into private.event_chat_moderation_log (event_id, admin_id, action) values ($1, $2, 'admin_read')`, [
    id,
    admin.userId,
  ]);
  logAdminRead(admin.userId, `the chat of event ${id}`);
  const hasMore = rows.length > EVENT_CHAT_PAGE_SIZE;
  const body: AdminEventChatPage = {
    eventId: id,
    eventTitle: event.title,
    enabled: (event.chat_enabled ?? EVENT_CHAT_ON_BY_DEFAULT) && event.locked_at === null,
    locked: event.locked_at !== null,
    ...(event.locked_reason ? { lockedReason: event.locked_reason } : {}),
    items: rows
      .slice(0, EVENT_CHAT_PAGE_SIZE)
      .reverse()
      .map((r) => toAdminEventChatMessage(r.msg)),
    hasMore,
  };
  return okPrivate(body);
};

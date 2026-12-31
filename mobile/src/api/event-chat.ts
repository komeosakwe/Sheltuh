import type {
  EventChatMessage,
  EventChatMessagePage,
  EventChatMuteInput,
  EventChatMuteResult,
  EventChatReportInput,
  EventChatSettings,
  EventChatState,
  ReportReceipt,
} from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { NotFoundError } from "./events";
import { isUuid } from "./ids";

/**
 * An event's group chat (docs/architecture.md, "Event chat"), over the API the web uses (lib/api/event-chat.ts), with
 * the account's token. Content of a chat the account isn't in is NotFoundError, and so is an id that isn't a uuid (no
 * request is made). The server answers ApiError 503 with `code` `event_chat_off` (switched off) or
 * `event_chat_unavailable` (not ready yet): isEventChatUnavailable; hide the chat for either.
 *
 * Poll getEventChatMessages with `after: page.nextAfter` and `since: page.serverTime` at eventChatPollInterval (shared),
 * paused in the background; drop `removedSince` ids. When a page says `reload: true`, or the poll is ApiError 400
 * `since_out_of_range` (a `since` over 2 days old: EVENT_CHAT_SINCE_MAX_AGE_SECONDS), load the newest page again
 * without `after` / `since`, replacing what's shown. NotFoundError mid-poll: no longer in it (left, or their ticket
 * has gone); read the state again. Send with a uuid clientId made once per message and reused on a retry: the first
 * send comes back, nothing is posted twice.
 */

/** The server has no event chat for now (switched off, or not set up yet), or no such route: hide every way in. */
export function isEventChatUnavailable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 503) return error.body?.code === "event_chat_off" || error.body?.code === "event_chat_unavailable";
  return error.bodyMissing && (error.status === 404 || error.status === 405);
}

function checked(id: string): string {
  if (!isUuid(id)) throw new NotFoundError();
  return id;
}

const chat = (eventId: string) => `/events/${checked(eventId)}/chat`;

/** The API's own 404 as NotFoundError; anything else as it came. */
async function found<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && !error.bodyMissing) throw new NotFoundError(error.message);
    throw error;
  }
}

/** The chat's state and the account's place in it (verified email: ApiError 403 otherwise). */
export async function getEventChat(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<EventChatState> {
  return found(api.request<EventChatState>(chat(eventId), { signal }));
}

/**
 * Joins, accepting the community rules (EVENT_CHAT_RULES, shown first). ApiError 403 `suspended` / `no_ticket`, 409
 * `chat_off`, `chat_not_open`, `chat_ended` or `no_profile` (body.code), 429.
 */
export async function joinEventChat(api: ApiClient, eventId: string): Promise<EventChatState> {
  return found(api.request<EventChatState>(`${chat(eventId)}/me`, { method: "PUT", body: { acceptRules: true } }));
}

/** Leaves (their messages stay). Idempotent. */
export async function leaveEventChat(api: ApiClient, eventId: string): Promise<void> {
  await api.request<void>(`${chat(eventId)}/me`, { method: "DELETE", noContent: true });
}

/**
 * Messages, oldest first: the newest 50, or `after` / `before` a seq. NotFoundError when not in the chat (or their
 * ticket has gone); ApiError 400 `since_out_of_range`; `reload: true` on the page: load the newest page again.
 */
export async function getEventChatMessages(
  api: ApiClient,
  eventId: string,
  page: { after?: number; before?: number; since?: string } = {},
  signal?: AbortSignal,
): Promise<EventChatMessagePage> {
  const qs: string[] = [];
  if (page.after !== undefined) qs.push(`after=${Math.trunc(page.after)}`);
  if (page.before !== undefined) qs.push(`before=${Math.trunc(page.before)}`);
  if (page.since) qs.push(`since=${encodeURIComponent(page.since)}`);
  return found(api.request<EventChatMessagePage>(`${chat(eventId)}/messages${qs.length ? `?${qs.join("&")}` : ""}`, { signal }));
}

/**
 * Sends a message. A retry with the same clientId gets the first one back. ApiError 400 (fieldErrors.body), 403
 * `muted` (body.mutedUntil) / `suspended` / `no_ticket`, 409 `chat_closed` / `posting_closed`, 429 (retryAfterMs;
 * `busy` when the whole chat is).
 */
export async function sendEventChatMessage(api: ApiClient, eventId: string, input: { body: string; clientId: string }): Promise<EventChatMessage> {
  return found(api.request<EventChatMessage>(`${chat(eventId)}/messages`, { method: "POST", body: input }));
}

/** Marks messages read up to `seq`. */
export async function markEventChatRead(api: ApiClient, eventId: string, seq: number): Promise<void> {
  await found(api.request<void>(`${chat(eventId)}/read`, { method: "POST", body: { seq }, noContent: true }));
}

/** Deletes the account's own message, for everyone. Idempotent; one Sheltüh hid stays until reviewed (still 204). */
export async function deleteEventChatMessage(api: ApiClient, eventId: string, messageId: string): Promise<void> {
  await api.request<void>(`${chat(eventId)}/messages/${checked(messageId)}`, { method: "DELETE", noContent: true });
}

/** Reports a message to Sheltüh. ApiError 400 their own, 429; NotFoundError when it can't be reported. */
export async function reportEventChatMessage(api: ApiClient, report: EventChatReportInput): Promise<ReportReceipt> {
  checked(report.chatMessageId);
  return found(api.request<ReportReceipt>("/reports", { method: "POST", body: report }));
}

// The host's.

/** Hides a message from members. NotFoundError for anyone but the host; ApiError 429 past 120 changes an hour. */
export async function hideEventChatMessage(api: ApiClient, eventId: string, messageId: string, reason?: string): Promise<EventChatMessage> {
  return found(
    api.request<EventChatMessage>(`${chat(eventId)}/messages/${checked(messageId)}/hide`, { method: "POST", body: reason ? { reason } : {} }),
  );
}

/** Shows it again. ApiError 409 `hidden_by_sheltuh` when Sheltüh hid it. */
export async function unhideEventChatMessage(api: ApiClient, eventId: string, messageId: string): Promise<EventChatMessage> {
  return found(api.request<EventChatMessage>(`${chat(eventId)}/messages/${checked(messageId)}/unhide`, { method: "POST", body: {} }));
}

/** Pauses a member's posting for `minutes` (null: lets them post again). */
export async function muteEventChatMember(api: ApiClient, eventId: string, chatMemberId: string, input: EventChatMuteInput): Promise<EventChatMuteResult> {
  return found(api.request<EventChatMuteResult>(`${chat(eventId)}/members/${checked(chatMemberId)}/mute`, { method: "POST", body: input }));
}

/** Switches the chat on or off. ApiError 409 `chat_locked` / `external`, 403 organiser not approved, 429. */
export async function setEventChatSettings(api: ApiClient, eventId: string, enabled: boolean): Promise<EventChatSettings> {
  return found(api.request<EventChatSettings>(`${chat(eventId)}/settings`, { method: "PUT", body: { enabled } }));
}

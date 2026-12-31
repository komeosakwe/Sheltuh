import { apiFetch, type GetToken } from "./client";
import type {
  AdminEventChatPage,
  EventChatHideInput,
  EventChatLockInput,
  EventChatMessage,
  EventChatMessagePage,
  EventChatMuteInput,
  EventChatMuteResult,
  EventChatReportInput,
  EventChatSettings,
  EventChatState,
  ReportReceipt,
} from "./types";

/**
 * Event chat (docs/architecture.md, "Event chat"): one group chat per event
 * for its ticket holders and host. Everything needs a signed-in member;
 * reading, joining and sending a verified email too (ApiError 403). The
 * server answers 503 `event_chat_off` while the feature is switched off and
 * `event_chat_unavailable` before its migration: hide the chat for either.
 * Content of a chat the caller isn't in is always ApiError 404.
 *
 * Polling: GET messages with no cursor first, then every few seconds with
 * `after: page.nextAfter` and `since: page.serverTime`
 * (lib/event-chat-rules.ts eventChatPollInterval; pause while the tab is
 * hidden), dropping `removedSince` ids. Start again from the newest page
 * (no `after` / `since`, replacing what's shown) when a page says
 * `reload: true`, or on ApiError 400 `since_out_of_range` (a `since` over 2
 * days old). A 404 mid-poll means they're no longer in it (left, or their
 * ticket has gone): read the state again. Send with a uuid `clientId` made
 * once per message and reused on a retry. A 429's Retry-After is
 * ApiError.retryAfterMs. lib/event-chat-feed.ts does all of this (shared with
 * the app).
 */

const chat = (eventId: string) => `/events/${encodeURIComponent(eventId)}/chat`;

/** The chat's state and the caller's place in it. */
export async function getEventChat(eventId: string, getToken: GetToken, signal?: AbortSignal) {
  const token = await getToken();
  return apiFetch<EventChatState>(chat(eventId), { token, signal });
}

/**
 * Joins (accepting the community rules). ApiError 403 `suspended` / `no_ticket`, 409 `chat_off`,
 * `chat_not_open`, `chat_ended` or `no_profile`, 429.
 */
export async function joinEventChat(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventChatState>(`${chat(eventId)}/me`, { method: "PUT", body: { acceptRules: true }, token });
}

/** Leaves (their messages stay). Idempotent; always allowed. */
export async function leaveEventChat(eventId: string, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(`${chat(eventId)}/me`, { method: "DELETE", token });
}

/**
 * Messages, oldest first: the newest 50 by default, `after` a seq the next ones (polling), `before` the 50 before
 * it. `since`: the previous answer's serverTime, for `removedSince` (`reload: true` when there are too many: load
 * the newest page again). ApiError 400 `since_out_of_range` (load without it), 404 not in the chat (or their ticket
 * has gone), 429 with a wait.
 */
export async function getEventChatMessages(
  eventId: string,
  getToken: GetToken,
  page: { after?: number; before?: number; since?: string } = {},
  signal?: AbortSignal,
) {
  const token = await getToken();
  const qs = new URLSearchParams();
  if (page.after !== undefined) qs.set("after", String(page.after));
  if (page.before !== undefined) qs.set("before", String(page.before));
  if (page.since) qs.set("since", page.since);
  const query = qs.toString();
  return apiFetch<EventChatMessagePage>(`${chat(eventId)}/messages${query ? `?${query}` : ""}`, { token, signal });
}

/**
 * Sends a message. `clientId`: a uuid made once for this message; a retry with the same one gets the first back
 * (nothing twice). ApiError 400 (fieldErrors.body), 403 `muted` (body.mutedUntil) / `suspended` / `no_ticket`,
 * 409 `chat_closed` / `posting_closed`, 429 (`busy` when the whole chat is).
 */
export async function sendEventChatMessage(eventId: string, input: { body: string; clientId: string }, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventChatMessage>(`${chat(eventId)}/messages`, { method: "POST", body: input, token });
}

/** Marks messages read up to `seq`. */
export async function markEventChatRead(eventId: string, seq: number, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(`${chat(eventId)}/read`, { method: "POST", body: { seq }, token });
}

/** Deletes the caller's own message, for everyone. Idempotent; one Sheltüh hid stays until reviewed (still 204). */
export async function deleteEventChatMessage(eventId: string, messageId: string, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(`${chat(eventId)}/messages/${encodeURIComponent(messageId)}`, { method: "DELETE", token });
}

/** Reports a chat message to Sheltüh (a copy is kept). ApiError 400 their own, 404, 429. */
export async function reportEventChatMessage(input: EventChatReportInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<ReportReceipt>("/reports", { method: "POST", body: input, token });
}

// Host (the event's organiser) or admin.

/** Hides a message from members (`hidden: true` comes back). ApiError 429 past the host's 120 changes an hour. */
export async function hideEventChatMessage(eventId: string, messageId: string, input: EventChatHideInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventChatMessage>(`${chat(eventId)}/messages/${encodeURIComponent(messageId)}/hide`, {
    method: "POST",
    body: input,
    token,
  });
}

/** Shows a hidden message again. ApiError 409 `hidden_by_sheltuh` for the host on one Sheltüh hid. */
export async function unhideEventChatMessage(eventId: string, messageId: string, input: EventChatHideInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventChatMessage>(`${chat(eventId)}/messages/${encodeURIComponent(messageId)}/unhide`, {
    method: "POST",
    body: input,
    token,
  });
}

/** Times a member out of posting (`minutes: null` lets them post again). ApiError 429 as hiding (shared allowance). */
export async function muteEventChatMember(eventId: string, chatMemberId: string, input: EventChatMuteInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventChatMuteResult>(`${chat(eventId)}/members/${encodeURIComponent(chatMemberId)}/mute`, {
    method: "POST",
    body: input,
    token,
  });
}

/** Switches the chat on or off. ApiError 409 `chat_locked` / `external`, 429. */
export async function setEventChatSettings(eventId: string, enabled: boolean, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventChatSettings>(`${chat(eventId)}/settings`, { method: "PUT", body: { enabled }, token });
}

// Admin.

/** Any event's chat, hidden messages included (each read is logged). */
export async function adminGetEventChat(eventId: string, getToken: GetToken, before?: number) {
  const token = await getToken();
  const suffix = before !== undefined ? `?before=${before}` : "";
  return apiFetch<AdminEventChatPage>(`/admin/events/${encodeURIComponent(eventId)}/chat${suffix}`, { token });
}

/** Locks (off, and the host can't turn it on) or unlocks an event's chat. */
export async function adminSetEventChatLock(eventId: string, input: EventChatLockInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventChatSettings>(`/admin/events/${encodeURIComponent(eventId)}/chat/lock`, {
    method: "PUT",
    body: input,
    token,
  });
}

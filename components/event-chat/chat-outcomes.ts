import { isSessionExpired } from "@/components/messages/shared";
import { ApiError } from "@/lib/api/client";
import type { EventChatState } from "@/lib/api/types";
import { chatDate } from "@/lib/event-chat-view";
import { EVENT_MEDIA_KEEP_DAYS } from "@/lib/event-chat-rules";
import type { ChatFailure } from "@/lib/event-chat-feed";
import type { ClosedReason } from "@/lib/event-chat-view";
import { formatEventTime } from "@/lib/format";
import { errorCode } from "./shared";

/** Why the chat isn't on screen for them (the panel says so, never a broken screen). */
export type Gone = "unavailable" | "off" | "locked" | "deleted" | "not_open" | "suspended";

const BUSY_LOAD = "Lots of people are here right now. Try again in a minute.";
/** An action's sentence when the session has gone (sign in again, then try again). */
export const SESSION_ACTION = "Your session has expired. Sign in again, then try again.";

/** Not in the chat: why, from the state (or null when they can join, perhaps after making a profile). */
export function goneFor(state: EventChatState): Gone | null {
  if (state.phase === "deleted") return "deleted";
  if (state.me.member || state.me.canJoin) return null;
  switch (state.me.joinBlocked) {
    case "no_profile":
      return null;
    case "chat_off":
      return state.locked ? "locked" : "off";
    case "not_open":
      return "not_open";
    case "ended":
      return "deleted";
    case "suspended":
      return "suspended";
    default:
      return "unavailable";
  }
}

/** The first load failed: why, as a view (the session's own view, a reason, or an error to try again). */
export type LoadFailure = { status: "session" } | { status: "gone"; reason: Gone } | { status: "error"; message: string };

export function loadFailure(err: unknown): LoadFailure {
  if (isSessionExpired(err)) return { status: "session" };
  if (err instanceof ApiError) {
    if (err.status === 404 || err.status === 503) return { status: "gone", reason: "unavailable" };
    if (err.status === 403 && errorCode(err) === "suspended") return { status: "gone", reason: "suspended" };
    if (err.status === 429) return { status: "error", message: BUSY_LOAD };
    if (err.status === 403 || err.status === 0) return { status: "error", message: err.message };
  }
  return { status: "error", message: "Something went wrong. Try again." };
}

/**
 * Why joining failed, in the sheet's words (with `confirmEmail` for an unconfirmed email: Send code), or null when the
 * chat isn't there for them (the screen says so).
 */
export function joinFailure(err: unknown): { message: string; confirmEmail?: boolean } | null {
  if (isSessionExpired(err)) return { message: SESSION_ACTION };
  if (!(err instanceof ApiError)) return { message: "Couldn’t join. Try again." };
  const code = errorCode(err);
  if (err.status === 0) return { message: "You’re offline. Check your connection, then try again." };
  if (err.status === 404) return null;
  if (err.status === 403 && code === "suspended") return { message: "Your profile can’t join chats right now." };
  if (err.status === 403 && code === "no_ticket") return null;
  if (err.status === 403) return { message: "Confirm your email to join. We’ll send you a code.", confirmEmail: true };
  if (err.status === 429) return { message: "Too many tries. Wait a minute, then try again." };
  if (err.status === 409) return { message: err.message };
  return { message: "Couldn’t join. Try again." };
}

/** A send's 403 as the closed bar's reason (§5.7). */
export function refusedReason(failure: Extract<ChatFailure, { kind: "forbidden" }>, eventEndsAt?: string): ClosedReason {
  switch (failure.code) {
    case "muted": {
      const until = failure.mutedUntil ?? new Date().toISOString();
      return { kind: "muted", until, untilEnd: eventEndsAt !== undefined && Date.parse(until) >= Date.parse(eventEndsAt) };
    }
    case "no_ticket":
      return { kind: "no_ticket" };
    case "suspended":
      return { kind: "suspended" };
    default:
      return { kind: "unverified" };
  }
}

export function goneWords(reason: Gone, state: EventChatState | undefined, timeZone: string): { title: string; line: string } {
  switch (reason) {
    case "off":
      return { title: "Chat is off for this event", line: "The host has turned it off." };
    case "locked":
      return { title: "Chat is off for this event", line: "This chat is paused by Sheltüh." };
    case "deleted":
      return {
        title: "This chat has been deleted",
        line: `Chats and photos are deleted ${EVENT_MEDIA_KEEP_DAYS} days after the event.`,
      };
    case "not_open":
      return {
        title: "This chat isn’t open yet",
        line: state
          ? `It opens on ${chatDate(state.opensAt, new Date(), timeZone)}, ${formatEventTime(state.opensAt, timeZone)}.`
          : "It opens the day before the event.",
      };
    case "suspended":
      return { title: "This chat isn’t available", line: "Your profile can’t join chats right now." };
    case "unavailable":
      return { title: "This chat isn’t available", line: "It may have closed, or you no longer have a ticket." };
  }
}

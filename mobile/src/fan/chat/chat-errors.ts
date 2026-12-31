import { ApiError, SignedOutError } from "~/api/client";
import { isEventChatUnavailable } from "~/api/event-chat";
import { NotFoundError } from "~/api/events";
import type { ChatFailure, ClosedReason } from "~/shared";

/**
 * The app's errors, as the shared chat feed acts on them (lib/event-chat-feed.ts, ChatFailure; the web's is
 * components/event-chat/feed-errors.ts). `online` is what the phone says (NetInfo): a request with no answer is
 * "offline" when it says so, else "unreachable".
 * - NotFoundError (the API's own 404: left, or their ticket has gone) and a server whose chat has gone off (503
 *   `event_chat_off`, or no such route) are `gone`: the screen reads the chat's state again, which says which.
 * - 400 `since_out_of_range` (a `since` over 2 days old) starts the feed again from the newest page.
 * - A 401 (the client's answer when there's no token to be had) or SignedOutError is the session's end.
 * - A 429's Retry-After (`busy` for the whole chat, else the account's own limit) is waited out.
 */
export function classifyChatError(error: unknown, online: () => boolean): ChatFailure {
  if (error instanceof NotFoundError) return { kind: "gone" };
  if (error instanceof SignedOutError) return { kind: "session" };
  if (!(error instanceof ApiError)) return { kind: "other" };
  if (isEventChatUnavailable(error)) return { kind: "gone" };
  const code = typeof error.body?.code === "string" ? error.body.code : undefined;
  switch (error.status) {
    case 0:
      return online() ? { kind: "unreachable" } : { kind: "offline" };
    case 400:
      if (code === "since_out_of_range") return { kind: "since_out_of_range" };
      if (error.fieldErrors?.body) return { kind: "invalid", message: error.fieldErrors.body };
      return { kind: "other", message: error.message };
    case 401:
      return { kind: "session" };
    case 403: {
      const mutedUntil = typeof error.body?.mutedUntil === "string" ? error.body.mutedUntil : undefined;
      return { kind: "forbidden", ...(code ? { code } : {}), message: error.message, ...(mutedUntil ? { mutedUntil } : {}) };
    }
    case 404:
      return { kind: "gone" };
    case 409:
      return { kind: "conflict", ...(code ? { code } : {}), message: error.message };
    case 429:
      return code === "busy" ? { kind: "busy", retryAfterMs: error.retryAfterMs } : { kind: "rate_limited", retryAfterMs: error.retryAfterMs };
    default:
      return error.status >= 500 ? { kind: "unreachable" } : { kind: "other", message: error.message };
  }
}

/**
 * A send's 403 as the closed bar's reason (§5.7), until the chat's state is read again: timed out (until when), no
 * ticket, a suspended profile, or (no code) an email still to confirm.
 */
export function refusedReason(failure: Extract<ChatFailure, { kind: "forbidden" }>, eventEndsAt: string | null): ClosedReason {
  switch (failure.code) {
    case "muted": {
      const until = failure.mutedUntil ?? new Date().toISOString();
      return { kind: "muted", until, untilEnd: eventEndsAt !== null && Date.parse(until) >= Date.parse(eventEndsAt) };
    }
    case "no_ticket":
      return { kind: "no_ticket" };
    case "suspended":
      return { kind: "suspended" };
    default:
      return { kind: "unverified" };
  }
}

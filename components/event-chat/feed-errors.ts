import { isSessionExpired } from "@/components/messages/shared";
import { ApiError } from "@/lib/api/client";
import type { ChatFailure } from "@/lib/event-chat-feed";
import { errorCode } from "./shared";

/** Whether the browser says it's offline. */
export function browserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** The website's errors, as the shared chat feed acts on them (lib/event-chat-feed.ts, ChatFailure). */
export function classifyChatError(err: unknown): ChatFailure {
  if (isSessionExpired(err)) return { kind: "session" };
  if (!(err instanceof ApiError)) return { kind: "other" };
  const code = errorCode(err);
  switch (err.status) {
    case 0:
      return browserOffline() ? { kind: "offline" } : { kind: "unreachable" };
    case 400:
      if (code === "since_out_of_range") return { kind: "since_out_of_range" };
      if (err.fieldErrors?.body) return { kind: "invalid", message: err.fieldErrors.body };
      return { kind: "other", message: err.message };
    case 403: {
      const mutedUntil = typeof err.body?.mutedUntil === "string" ? err.body.mutedUntil : undefined;
      return { kind: "forbidden", code, message: err.message, ...(mutedUntil ? { mutedUntil } : {}) };
    }
    case 404:
      return { kind: "gone" };
    case 409:
      return { kind: "conflict", code, message: err.message };
    case 429:
      return code === "busy" ? { kind: "busy", retryAfterMs: err.retryAfterMs } : { kind: "rate_limited", retryAfterMs: err.retryAfterMs };
    default:
      return err.status >= 500 ? { kind: "unreachable" } : { kind: "other", message: err.message };
  }
}

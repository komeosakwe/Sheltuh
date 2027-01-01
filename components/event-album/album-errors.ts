import { browserOffline } from "@/components/event-chat/feed-errors";
import { errorCode } from "@/components/event-chat/shared";
import { isSessionExpired } from "@/components/messages/shared";
import { ApiError } from "@/lib/api/client";
import { AlbumPutError } from "@/lib/api/event-album";
import {
  albumFailureText,
  classifyAlbumError,
  type AlbumAction,
  type AlbumErrorInfo,
  type AlbumFailure,
} from "@/lib/event-album-failures";

/**
 * The website's errors as the shared album classifier reads them (lib/event-album-failures.ts): the API's ApiError,
 * the storage PUT's AlbumPutError, a session that ran out. Status 0 is offline when the browser says so, else no answer.
 */
export function readWebAlbumError(err: unknown): AlbumErrorInfo {
  if (isSessionExpired(err)) return { type: "session" };
  if (err instanceof AlbumPutError) return err.status === 0 && browserOffline() ? { type: "offline" } : { type: "put", status: err.status };
  if (err instanceof ApiError) {
    if (err.status === 0) return browserOffline() ? { type: "offline" } : { type: "network" };
    const code = errorCode(err);
    return {
      type: "http",
      status: err.status,
      ...(code ? { code } : {}),
      message: err.message,
      ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
      retryAfterMs: err.retryAfterMs,
    };
  }
  return { type: "unknown" };
}

/** A web error, for what was being done, as an AlbumFailure. */
export function albumFailure(err: unknown, action: AlbumAction): AlbumFailure {
  return classifyAlbumError(err, readWebAlbumError, action);
}

/** A web error's sentence, for what was being done. */
export function albumErrorText(err: unknown, action: AlbumAction): string {
  return albumFailureText(albumFailure(err, action));
}

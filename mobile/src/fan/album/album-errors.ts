import { ApiError, SignedOutError } from "~/api/client";
import { isEventAlbumUnavailable } from "~/api/event-album";
import { NotFoundError } from "~/api/events";
import { albumFailureText, classifyAlbumError, type AlbumAction, type AlbumErrorInfo, type AlbumFailure } from "~/shared";
import { phoneOnline } from "./phone-state";

/** The storage refused the photo's PUT (`status` its HTTP status), or never answered (0). */
export class PutFailedError extends Error {
  constructor(public readonly status: number) {
    super(status === 0 ? "The photo upload got no answer." : `Photo upload failed (HTTP ${status}).`);
    this.name = "PutFailedError";
  }
}

/**
 * The app's errors as the shared album classifier reads them (lib/event-album-failures.ts; the web's is
 * components/event-album/album-errors.ts):
 * - NotFoundError (the API's own 404, or an id that isn't one) is a 404;
 * - a server with no album route (a 404 or 405 without the API's body) is "photos aren't available" (503);
 * - ApiError is its status, with the body's `code`, the message, `fieldErrors` and Retry-After;
 * - no answer (status 0) is offline when NetInfo says so, else unreachable; SignedOutError is the session;
 * - the storage's refusal (PutFailedError) is `put`. A cancellation is read by the classifier itself.
 */
export function readAppAlbumError(error: unknown, online: () => boolean = phoneOnline): AlbumErrorInfo {
  if (error instanceof SignedOutError) return { type: "session" };
  if (error instanceof PutFailedError) return error.status === 0 && !online() ? { type: "offline" } : { type: "put", status: error.status };
  if (error instanceof NotFoundError) return { type: "http", status: 404, message: error.message };
  if (!(error instanceof ApiError)) return { type: "unknown" };
  if (error.status === 0) return online() ? { type: "network" } : { type: "offline" };
  if (error.bodyMissing && isEventAlbumUnavailable(error)) return { type: "http", status: 503, code: "event_album_unavailable" };
  const code = typeof error.body?.code === "string" ? error.body.code : undefined;
  return {
    type: "http",
    status: error.status,
    ...(code ? { code } : {}),
    message: error.message,
    ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
    retryAfterMs: error.retryAfterMs,
  };
}

/** An app error, for what was being done, as an AlbumFailure. */
export function albumFailure(error: unknown, action: AlbumAction, online?: () => boolean): AlbumFailure {
  return classifyAlbumError(error, (e) => readAppAlbumError(e, online), action);
}

/** An app error's sentence, for what was being done. */
export function albumErrorText(error: unknown, action: AlbumAction): string {
  return albumFailureText(albumFailure(error, action));
}

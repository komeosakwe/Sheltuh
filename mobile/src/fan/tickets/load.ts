import { ApiError, SignedOutError } from "~/api/client";
import { loadErrorMessage } from "../load-errors";

/** What a failed Tickets read means for the screen. */
export interface TicketsFailure {
  message: string;
  /** 403: the account's email isn't confirmed. */
  unverified: boolean;
  /** 401 (or no session): the session needs checking. */
  signedOut: boolean;
  /** 404: not this account's, or gone. */
  notFound: boolean;
}

export function failureOf(error: unknown): TicketsFailure {
  const status = error instanceof ApiError ? error.status : null;
  return {
    message: loadErrorMessage(error),
    unverified: status === 403,
    signedOut: status === 401 || error instanceof SignedOutError,
    notFound: status === 404,
  };
}

/** Read again when the screen comes back into view this long after the last read (the web's REFRESH_AFTER_MS). */
export const REFRESH_AFTER_MS = 30_000;

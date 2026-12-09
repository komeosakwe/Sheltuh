import { ApiError, OFFLINE_MESSAGE } from "~/api/client";

/** Said when the build has no Sheltüh address to load from. */
export const NO_API_MESSAGE = "This build has no Sheltüh address to load events from.";

/**
 * An error's words for the screen: the client's own for a request that got no answer (offline, the timeout), the
 * API's for an HTTP error, and the offline line for anything else.
 */
export function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.message) return error.message;
  return OFFLINE_MESSAGE;
}

/** The caller cancelled it (a newer load replaced it): never shown. */
export function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

import { ApiError, type GetToken } from "@/lib/api/client";
import { saveMyProfile } from "@/lib/api/profiles";
import type { ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/session-token";

/**
 * The Who's Going buttons (with `size="md"`): the rules' Secondary M, 48px with the button label at every
 * width (Round 2: the 12px label from lg made "I'm going" small); full width on phones.
 */
export const pillClass = "w-full sm:w-auto";

export const GENERIC_MUTATION_ERROR = "Couldn't update that. Try again.";

/** Shown with a "Sign in" link by ActionErrorNotice. */
export const SESSION_EXPIRED_MESSAGE = "Your session has expired. Sign in again to continue.";

/**
 * What to tell someone when a Who's Going change fails. The API's own
 * message is used where it explains something they can act on (not
 * eligible, verify your email, too many tries); anything else is generic.
 */
export function mutationErrorMessage(err: unknown): string {
  if (err instanceof SessionExpiredError) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof ApiError && [403, 404, 409, 429].includes(err.status)) return err.message;
  return GENERIC_MUTATION_ERROR;
}

/** Creates the member's profile for a first opt-in, or what the form should say about why it couldn't. */
export async function createOptInProfile(
  displayName: string,
  getToken: GetToken,
): Promise<{ profile: ProfileRecord } | { failed: { fieldErrors?: Record<string, string>; message?: string } }> {
  try {
    return { profile: await saveMyProfile({ displayName, adultConfirmed: true }, getToken) };
  } catch (err) {
    if (err instanceof ApiError && (err.fieldErrors?.displayName || err.fieldErrors?.adultConfirmed)) {
      return { failed: { fieldErrors: err.fieldErrors } };
    }
    return { failed: { message: mutationErrorMessage(err) } };
  }
}

import { isAuthApiError, isAuthError, isAuthRetryableFetchError } from "@supabase/supabase-js";

/** A form field an error belongs to: marked, described by the error, and focused first. */
export type AuthField = "email" | "password" | "code" | "newPassword";

export interface AuthErrorCopy {
  message: string;
  fields: AuthField[];
}

const OFFLINE = "Couldn’t reach Sheltüh. Check your connection, then try again.";
const TOO_MANY = "Too many tries in a few minutes. Wait a little, then try again.";

function codeOf(error: unknown): string | undefined {
  return isAuthError(error) && typeof error.code === "string" ? error.code : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "";
}

/** The failures every auth call shares: no connection, too many tries, the CAPTCHA (off for the app). */
function common(error: unknown): AuthErrorCopy | null {
  const code = codeOf(error);
  const text = messageOf(error).toLowerCase();
  if (isAuthRetryableFetchError(error) || /network request failed|failed to fetch|fetch failed|timed? ?out/.test(text)) {
    return { message: OFFLINE, fields: [] };
  }
  if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit" || (isAuthApiError(error) && error.status === 429)) {
    return { message: TOO_MANY, fields: [] };
  }
  if (/rate limit|too many/.test(text)) return { message: TOO_MANY, fields: [] };
  if (code === "captcha_failed" || /captcha/.test(text)) {
    return { message: "Sheltüh couldn’t check this sign-in. Try again later, or use sheltuh.com.au.", fields: [] };
  }
  return null;
}

/** What a failed sign-in says, and which fields it marks (the service never says which of the two is wrong). */
export function signInErrorCopy(error: unknown): AuthErrorCopy {
  const shared = common(error);
  if (shared) return shared;
  const code = codeOf(error);
  const text = messageOf(error).toLowerCase();
  if (code === "invalid_credentials" || /invalid login credentials/.test(text)) {
    return { message: "That email and password don’t match.", fields: ["email", "password"] };
  }
  if (code === "email_not_confirmed" || /not confirmed/.test(text)) {
    return { message: "Confirm your email address first, with the code we emailed you, on sheltuh.com.au.", fields: ["email"] };
  }
  if (code === "user_banned") return { message: "This account can’t sign in. Contact Sheltüh support.", fields: [] };
  return { message: messageOf(error) || "Couldn’t sign in. Try again.", fields: ["email", "password"] };
}

/** What a failed "Send reset code" says. */
export function resetRequestErrorCopy(error: unknown): AuthErrorCopy {
  return common(error) ?? { message: messageOf(error) || "Couldn’t send a reset code. Try again.", fields: ["email"] };
}

/** What a failed "Reset password" says: a wrong or expired code, a password the service refuses, or another failure. */
export function resetConfirmErrorCopy(error: unknown): AuthErrorCopy {
  const shared = common(error);
  if (shared) return shared;
  const code = codeOf(error);
  const text = messageOf(error).toLowerCase();
  if (code === "otp_expired" || /token|otp|code|expired/.test(text)) {
    return { message: "That code is wrong or has expired. Check it, or ask for a new one.", fields: ["code"] };
  }
  if (code === "weak_password" || code === "same_password" || /password/.test(text)) {
    return { message: messageOf(error) || "Choose a different password.", fields: ["newPassword"] };
  }
  return { message: messageOf(error) || "Couldn’t reset your password. Try again.", fields: ["code"] };
}

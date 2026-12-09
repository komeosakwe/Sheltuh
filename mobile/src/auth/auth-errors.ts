import { isAuthApiError, isAuthError, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { PASSWORD_RULES, type OAuthProvider } from "~/shared";
import { wrongPasswordWithProviders } from "./provider-copy";
import { ReauthError } from "./reauth";
import { codeOf as errorCodeOf, PROVIDER_NAMES, SocialSignInError } from "./social-sign-in";

/** A form field an error belongs to: marked, described by the error, and focused first. */
export type AuthField = "email" | "password" | "code" | "newPassword";

export interface AuthErrorCopy {
  message: string;
  fields: AuthField[];
  /** The account's email isn't confirmed yet: a form that can offer the code step does. */
  confirmEmail?: true;
}

const OFFLINE = "Couldn’t reach Sheltüh. Check your connection, then try again.";
const TOO_MANY = "Too many tries in a few minutes. Wait a little, then try again.";

/** The web's password rules (lib/auth/password-rules.ts), in a line: "8+ characters, uppercase letter, …". */
export const PASSWORD_RULES_LINE = PASSWORD_RULES.map((rule, i) => (i === 0 ? rule.label : rule.label.toLowerCase())).join(", ");

/** Supabase's error code (only an AuthError's: another error's `code` isn't Supabase's word). */
function codeOf(error: unknown): string | undefined {
  return isAuthError(error) ? errorCodeOf(error) : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "";
}

/**
 * Supabase refused the request for its CAPTCHA, as the web's lib/auth/turnstile.ts isCaptchaFailure reads it
 * (code `captcha_failed`, or "captcha" in the message). The app has no human check, so the project's CAPTCHA must
 * stay off while the app is in use (mobile/README.md, "Accepted risks").
 */
export function isCaptchaFailure(error: unknown): boolean {
  return codeOf(error) === "captcha_failed" || /captcha/i.test(messageOf(error));
}

/** The failures every auth call shares: no connection, too many tries. */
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
  return null;
}

/**
 * What a failed sign-in says, and which fields it marks (the service never says which of the two is wrong).
 * `providers`: the Apple or Google buttons on the screen, which a wrong password points to (an account made with
 * one has no password).
 */
export function signInErrorCopy(error: unknown, { providers = [] }: { providers?: readonly OAuthProvider[] } = {}): AuthErrorCopy {
  if (isCaptchaFailure(error)) {
    return { message: "Sign-in from the app isn’t available right now. Sign in on sheltuh.com.au.", fields: [] };
  }
  const shared = common(error);
  if (shared) return shared;
  const code = codeOf(error);
  const text = messageOf(error).toLowerCase();
  if (code === "invalid_credentials" || /invalid login credentials/.test(text)) {
    const message = providers.length > 0 ? wrongPasswordWithProviders(providers) : "That email and password don’t match.";
    return { message, fields: ["email", "password"] };
  }
  if (code === "email_not_confirmed" || /not confirmed/.test(text)) {
    return { message: "Confirm your email address first, with the code we emailed you, on sheltuh.com.au.", fields: ["email"], confirmEmail: true };
  }
  if (code === "user_banned") return { message: "This account can’t sign in. Contact Sheltüh support.", fields: [] };
  return { message: "Couldn’t sign in. Try again.", fields: [] };
}

/** What a failed "Send reset code" says. */
export function resetRequestErrorCopy(error: unknown): AuthErrorCopy {
  if (isCaptchaFailure(error)) {
    return { message: "Password reset from the app isn’t available right now. Reset it on sheltuh.com.au.", fields: [] };
  }
  return common(error) ?? { message: "Couldn’t send a reset code. Check the email address, then try again.", fields: ["email"] };
}

/** What a failed "Reset password" says: a wrong or expired code, a password the service refuses, or another failure. */
export function resetConfirmErrorCopy(error: unknown): AuthErrorCopy {
  const shared = common(error);
  if (shared) return shared;
  const code = codeOf(error);
  const text = messageOf(error).toLowerCase();
  if (code === "weak_password") {
    return { message: `Choose a stronger password: ${PASSWORD_RULES_LINE}, and not a common one.`, fields: ["newPassword"] };
  }
  if (code === "same_password") return { message: "Choose a password that’s different from your current one.", fields: ["newPassword"] };
  if (code === "otp_expired" || /token|otp|code|expired/.test(text)) {
    return { message: "That code is wrong or has expired. Check it, or ask for a new one.", fields: ["code"] };
  }
  return { message: "Couldn’t reset your password. Try again, or ask for a new code.", fields: [] };
}

/** What a fan sign-in says for an account whose email isn't confirmed: the app has the code step itself. */
export const CONFIRM_EMAIL_FIRST = "Confirm your email address first, with the code we emailed you.";

const SIGN_UP_UNAVAILABLE = "Creating an account in the app isn’t available right now. Try again later.";

/** What a failed "Create account" says (the web's sign-up, through Supabase's signUp). */
export function signUpErrorCopy(error: unknown): AuthErrorCopy {
  if (isCaptchaFailure(error)) return { message: SIGN_UP_UNAVAILABLE, fields: [] };
  const shared = common(error);
  if (shared) return shared;
  const code = codeOf(error);
  const text = messageOf(error).toLowerCase();
  if (code === "user_already_exists" || code === "email_exists" || /already (been )?registered|already exists/.test(text)) {
    return { message: "There’s already an account with this email. Sign in instead.", fields: ["email"] };
  }
  if (code === "weak_password" || /password/.test(text)) {
    return { message: `Choose a stronger password: ${PASSWORD_RULES_LINE}, and not a common one.`, fields: ["password"] };
  }
  if (code === "email_address_invalid" || code === "validation_failed" || /email/.test(text)) {
    return { message: "Check the email address, then try again.", fields: ["email"] };
  }
  if (code === "signup_disabled") return { message: SIGN_UP_UNAVAILABLE, fields: [] };
  return { message: "Couldn’t create your account. Try again.", fields: [] };
}

/** What a failed "Confirm email" says: a wrong or expired code, or another failure. */
export function confirmSignUpErrorCopy(error: unknown): AuthErrorCopy {
  const shared = common(error);
  if (shared) return shared;
  const code = codeOf(error);
  const text = messageOf(error).toLowerCase();
  if (code === "otp_expired" || /token|otp|code|expired/.test(text)) {
    return { message: "That code is wrong or has expired. Check it, or send a new one.", fields: ["code"] };
  }
  return { message: "Couldn’t confirm your email. Try again, or send a new code.", fields: [] };
}

/** What a failed "Send a new code" says. */
export function resendSignUpCodeErrorCopy(error: unknown): AuthErrorCopy {
  if (isCaptchaFailure(error)) return { message: "Sending a new code from the app isn’t available right now. Try again later.", fields: [] };
  return common(error) ?? { message: "Couldn’t send a new code. Check the email address, then try again.", fields: ["email"] };
}

/**
 * What a failed "Continue with Apple" or "Continue with Google" says (AuthProvider.signInWithProvider), mirroring the
 * web's OAUTH_ERROR_COPY where Supabase refused. `offered`: the providers the screen shows, so the no-email copy
 * names only ways in that are there. A cancelled sheet isn't a failure: it says nothing.
 */
export function socialSignInErrorCopy(error: unknown, provider: OAuthProvider, offered: readonly OAuthProvider[] = []): AuthErrorCopy {
  const name = PROVIDER_NAMES[provider];
  if (error instanceof SocialSignInError) {
    switch (error.reason) {
      case "no-email": {
        // The other provider's button by its name, when it's on the screen; email otherwise.
        const others = offered.filter((other) => other !== provider).map((other) => `Continue with ${PROVIDER_NAMES[other]}`);
        const instead = others.length > 0 ? others.join(" or ") : "email";
        return { message: `${name} didn’t share an email for this account. Use ${instead} instead.`, fields: [] };
      }
      case "play-services":
        return { message: "Google sign-in needs Google Play services. Update it, or use email.", fields: [] };
      case "unavailable":
        return { message: `Signing in with ${name} isn’t available in this version of the app. Use email instead.`, fields: [] };
      case "offline":
        return { message: OFFLINE, fields: [] };
      default:
        return { message: `Couldn’t sign in with ${name}. Try again, or use email.`, fields: [] };
    }
  }
  const shared = common(error);
  if (shared) return shared;
  const code = codeOf(error);
  if (code === "user_banned") return { message: "This account can’t sign in. Contact Sheltüh support.", fields: [] };
  if (code === "signup_disabled") {
    return {
      message: "We’re not taking new accounts right now. If you have one, sign in the way you did before.",
      fields: [],
    };
  }
  if (code === "provider_email_needs_verification") {
    return { message: `Your ${name} account’s email isn’t verified yet. Verify it with ${name}, then try again, or use email.`, fields: [] };
  }
  if (code === "email_exists" || code === "user_already_exists") {
    return { message: "There’s already an account with this email. Sign in with your email and password.", fields: [] };
  }
  return { message: `Couldn’t sign in with ${name}. Try again, or use email.`, fields: [] };
}

/** "Confirm it's you" (the delete screen, docs/design/account-deletion.md §5.6): no connection. */
export const REAUTH_OFFLINE = "You’re offline. Connect, then try again.";
const REAUTH_TOO_MANY = "Too many tries. Wait a few minutes, then try again.";

/** No connection or too many tries, in "Confirm it's you"'s words; null for anything else. */
function reauthCommon(error: unknown): string | null {
  if (error instanceof ReauthError && error.reason === "offline") return REAUTH_OFFLINE;
  if (error instanceof SocialSignInError && error.reason === "offline") return REAUTH_OFFLINE;
  const shared = common(error);
  if (!shared) return null;
  return shared.message === OFFLINE ? REAUTH_OFFLINE : REAUTH_TOO_MANY;
}

/** What a failed "Confirm" with the password says (AuthProvider.reauthenticate); `email`: the signed-in account's. */
export function passwordReauthErrorCopy(error: unknown, email: string): string {
  if (error instanceof ReauthError && error.reason === "different-account") return `That’s a different account. Use the password for ${email}.`;
  const shared = reauthCommon(error);
  if (shared) return shared;
  const code = codeOf(error);
  if (code === "invalid_credentials" || /invalid login credentials/.test(messageOf(error).toLowerCase())) {
    return "That password isn’t right. Try again, or reset it.";
  }
  return "Couldn’t confirm it’s you. Try again.";
}

/**
 * What a failed "Confirm it's you" with Google or Apple says (AuthProvider.reauthenticateWithProvider). `email`: the
 * signed-in account's; `passwordToo`: the screen also offers the password (Google's Play services line points to
 * it). A cancelled sheet isn't a failure: it says nothing.
 */
export function providerReauthErrorCopy(
  error: unknown,
  provider: OAuthProvider,
  { email, passwordToo = false }: { email: string; passwordToo?: boolean },
): string {
  if (error instanceof ReauthError && error.reason === "different-account") {
    return provider === "apple"
      ? "That Apple ID isn’t the one for this account, so nothing was deleted. Use the Apple ID you signed up with."
      : `That’s a different Google account. Choose the one for ${email}.`;
  }
  if (error instanceof ReauthError && error.reason === "unverified-email") {
    return `Your ${PROVIDER_NAMES[provider]} account’s email isn’t verified. Verify it with ${PROVIDER_NAMES[provider]}, then try again.`;
  }
  const shared = reauthCommon(error);
  if (shared) return shared;
  if (error instanceof SocialSignInError) {
    if (error.reason === "play-services") {
      return passwordToo
        ? "Google sign-in needs Google Play services. Update it, or use your password."
        : "Google sign-in needs Google Play services. Update it, then try again.";
    }
    // Apple's sheet failed to open, or handed back nothing usable.
    if (provider === "apple") return "Couldn’t open Sign in with Apple, so nothing was deleted. Try again.";
  }
  return `Couldn’t confirm with ${PROVIDER_NAMES[provider]}. Try again.`;
}

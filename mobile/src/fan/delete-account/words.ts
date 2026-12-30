import type { AccountDeletionError } from "~/api/account";
import type { OAuthProvider } from "~/auth/social-sign-in";
import {
  formatLongDate,
  formatLongDateAfterDays,
  HOST_REPLY_DAYS,
  RECENT_SIGN_IN_MINUTES,
  SALES_RECORDS_KEPT,
  SUPPORT_CLOSES_ACCOUNT,
  SUPPORT_EMAIL,
} from "~/shared";

/**
 * The delete screen's words and choices (docs/design/account-deletion.md §5.6, §7), apart from the lists, which
 * are the shared lib/account-deletion.ts's (the web page and the privacy policy say the same). No React here.
 */

/** How this account confirms it's you on this phone (§5.6's table; the first row that fits applies). */
export type ConfirmMethod =
  /** Row 1: Apple's sheet is the final confirmation (step 6A), and only this path revokes Apple's token. */
  | { kind: "apple" }
  /** Row 2: step 5, with Continue with Google, the password, or both (Google first). */
  | { kind: "confirm"; google: boolean; password: boolean }
  /** Row 3: nothing this phone can use (step 5N). `appleOnAndroid`: it's an Apple account on Android. */
  | { kind: "none"; appleOnAndroid: boolean };

/**
 * How an account can sign in, from Supabase's app_metadata.providers: an account without the list is an email
 * (password) account, as every account was before Google and Apple.
 */
export function accountProviders(providers: readonly string[] | undefined): readonly string[] {
  return providers && providers.length > 0 ? providers : ["email"];
}

/** The method for an account's `providers` (accountProviders) and what this phone offers (useOfferedProviders). */
export function confirmMethodFor(providers: readonly string[] | undefined, offered: readonly OAuthProvider[], platform: string): ConfirmMethod {
  const has = accountProviders(providers);
  if (has.includes("apple") && offered.includes("apple")) return { kind: "apple" };
  const google = has.includes("google") && offered.includes("google");
  const password = has.includes("email");
  if (google || password) return { kind: "confirm", google, password };
  return { kind: "none", appleOnAndroid: platform === "android" && has.includes("apple") };
}

export const SCREEN_TITLE = "Delete account";
export const SIGNED_OUT_INTRO = "Sign in to delete your Sheltüh account. Here’s what happens when you do.";
export const SIGNED_OUT_BY_SERVER = "You’ve been signed out. Sign in again to delete your account.";
export const DELETED_HEADING = "What’s deleted straight away";
export const KEPT_HEADING = "What’s kept, and for how long";
/** A build without its public env (no Supabase): nothing can sign in, so nothing can be deleted here. */
export const UNCONFIGURED_LINE = "This build of the app can’t sign in, so it can’t delete an account. You can delete yours at sheltuh.com.au.";
export const SUPPORT_LINK = `Email ${SUPPORT_EMAIL}`;
/** The subject the support emails start with (the person can change it). */
export const SUPPORT_SUBJECT = "Delete my account";
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(SUPPORT_SUBJECT)}`;
/** No email app opened the mailto: the address to write to, said and shown (selectable in the Alert's text). */
export const NO_MAIL_APP = {
  title: "Couldn’t open your email app",
  message: `Email ${SUPPORT_EMAIL} with the subject “${SUPPORT_SUBJECT}”.`,
} as const;
/** Where an account's email would go, when Supabase gave none (an Apple account that hid it, a phone number). */
export const NO_EMAIL = "your Sheltüh account";
export const LOAD_FAILED = "Couldn’t load your account";
export const NO_API = "This build has no Sheltüh address to load your account from.";
/** A load that failed on Sheltüh's side without saying why (a 5xx, or an error page that isn't JSON). */
export const LOAD_SERVER_FAILED = "Something went wrong on Sheltüh’s side. Try again in a moment.";

/** A server that can't delete accounts yet (503 `account_deletion_unavailable`, or no such route): support does it. */
export const BY_EMAIL_TITLE = "Delete your account by email";
export const BY_EMAIL_BODY = "You can’t delete your account in the app yet. Email us from the address you signed up with to have it deleted.";

export const CONFIRM_HEADING = "Confirm it’s you";
export const DELETE_HEADING = "Delete your account";
export const CANT_UNDO = "This can’t be undone. You’ll be signed out on every device.";
export const APPLE_CONFIRMS = "To confirm, sign in with Apple. Your account is deleted as soon as you do.";
export const CONFIRMED_ANNOUNCEMENT = "Confirmed. You can delete your account now.";
export const DELETING_ANNOUNCEMENT = "Deleting your account…";
export const DELETED_ANNOUNCEMENT = "Your account is deleted.";

/** The Alert before a deletion (step 6). */
export const DELETE_QUESTION = {
  title: "Delete your account?",
  message: "This can’t be undone. You’ll be signed out on every device. Tickets you’ve bought still work from your emails.",
} as const;

/**
 * The Alert behind "Forgot password?" (§5.6, proposal 1): signs out here, then opens the reset. A reset ends the
 * account's sessions everywhere (AuthProvider's endRecovery), and its sign-in closes the account screens back to here.
 */
export const RESET_QUESTION = {
  title: "Reset your password?",
  message:
    "We’ll sign you out on this phone and email you a code. Setting a new password signs you out on your other devices too. Then sign in again, and you’ll be back here.",
  confirm: "Sign out and reset",
} as const;
export const FORGOT_HINT = "Signs you out to reset your password";

/** Step 5's line, by what's offered. */
export function confirmIntro(method: { google: boolean; password: boolean }): string {
  const then = `You’ll then have ${RECENT_SIGN_IN_MINUTES} minutes.`;
  if (method.google && method.password) return `Sign in with Google or your password to delete your account. ${then}`;
  if (method.google) return `Sign in with Google again to delete your account. ${then}`;
  return `Enter your password to delete your account. ${then}`;
}

/** Step 5's line after a 401 while the session is still good: Sheltüh refused the confirmation's sign-in. */
export const CONFIRM_REFUSED = "Sheltüh couldn’t confirm it was you, so nothing was deleted. Confirm it’s you again.";

/** Step 5's line after a 403 (the 10 minutes ran out), above its intro. */
export function staleLine(method: { google: boolean }): string {
  const lead = `It’s been more than ${RECENT_SIGN_IN_MINUTES} minutes since you confirmed.`;
  return method.google ? `${lead} Confirm it’s you again.` : `${lead} Enter your password again.`;
}

/** Step 5N's line. */
export function noMethodLine(appleOnAndroid: boolean): string {
  return appleOnAndroid
    ? "Your account uses Sign in with Apple, which isn’t available on Android. Delete it on an iPhone or at sheltuh.com.au, or set a password first."
    : "This phone can’t confirm it’s you for this account. Delete it at sheltuh.com.au, or set a password first.";
}

/** "{n} event" or "{n} events". */
function events(count: number): string {
  return `${count.toLocaleString("en-AU")} ${count === 1 ? "event" : "events"}`;
}

/** The upcoming-tickets block's count lines, one per non-zero count. */
export function upcomingLines(upcoming: { bought: number; received: number }): string[] {
  return [
    ...(upcoming.bought > 0 ? [`Bought: ${events(upcoming.bought)}`] : []),
    ...(upcoming.received > 0 ? [`Sent to you: ${events(upcoming.received)}`] : []),
  ];
}

/** `email` empty: none to name (NO_EMAIL's case). */
export function upcomingNote(email: string): string {
  const to = email ? `emailed to ${email}` : "emailed to you";
  return `They stay valid. Their QR codes were ${to}. Once your account is deleted you can’t see them in the app, so keep those emails.`;
}

/** Host mode (State F): support replies about closing a host's page and account (POST /api/me/account-deletion), as on the web. */
export function hostHeading(name: string | undefined): string {
  return name ? `Your host page: ${name}` : "Your host page";
}
export const HOST_WHY = "Because you host on Sheltüh, you can’t delete your account yourself. That way ticket buyers, refunds and payouts are looked after first.";
/** `email` empty: none to name (NO_EMAIL's case). */
export function hostHow(name: string | undefined, email: string): string {
  const page = name || "your host page";
  const reply = email ? `reply to ${email}` : "reply";
  return `We’ll ${reply} within ${HOST_REPLY_DAYS} days of your request about closing ${page} and your account. ${SALES_RECORDS_KEPT} If you have upcoming events with tickets sold, we’ll ask you about them first.`;
}
export const HOST_DELETED_HEADING = "What goes when your account is closed";
export const HOST_CAN_CANCEL = "You can cancel the request until we start.";
export const HOST_EMAIL_INSTEAD = "Prefer to email us?";
export const HOST_REFUSED = "This account has a host page, so you can’t delete it yourself. Request deletion below.";
/** A 409 `host_account` for an account that isn't a host's: something of it has to be kept, so support deletes it. */
export const SUPPORT_DELETES = "Our support team needs to delete this account for you.";
export const HOST_NO_LONGER = "Your account no longer has a host page, so you can delete it yourself.";
export const REQUEST_SENT = "Request sent.";
export const REQUEST_CANCELLED = "Request cancelled.";
export const REQUEST_FAILED = "Couldn’t send your request. Try again.";
export const CANCEL_FAILED = "Couldn’t cancel your request. Try again.";
/** A 503 `try_again` (support is working on the request right now; nothing changed). */
export const REQUEST_TRY_AGAIN = "Couldn’t send your request just now. Try again in a few seconds.";
/** A 429 for a request: the allowance is new requests a day. */
export const REQUEST_TOO_MANY = "Too many tries. Try again tomorrow.";
/** A 503 `account_deletion_unavailable` for a request or its cancel: this server can't take either yet. */
export const REQUEST_UNAVAILABLE = `You can’t do this in the app yet. Email ${SUPPORT_EMAIL} instead.`;
export const CANCEL_TRY_AGAIN = "Couldn’t cancel your request just now. Try again in a few seconds.";
/** Delete mode with a request still open (support has closed the host page, not yet the account). */
export const OPEN_REQUEST_HEADING = "Your deletion request";
export const OPEN_REQUEST_NOTE = "Your host page is closed, so you can also delete your account yourself, below.";

/**
 * The requested block's two lines, from `requestedAt` (ISO 8601): when it was made, and when we'll reply by.
 * `hostPage` false: support has closed it already, so only the account is left.
 */
export function requestedLines(requestedAt: string, hostPage = true): { title: string; body: string } {
  const meanwhile = hostPage ? "Until then your account and host page work as normal." : "Until then your account works as normal.";
  return {
    title: `Deletion requested on ${formatLongDate(requestedAt)}`,
    body: `We’ll reply by ${formatLongDateAfterDays(requestedAt, HOST_REPLY_DAYS)}. ${meanwhile}`,
  };
}

/** Support mode (private.account_closed_by_support): one neutral line, the web's own, never why. */
export const SUPPORT_HEADING = "Contact support";
export const SUPPORT_BODY = SUPPORT_CLOSES_ACCOUNT;

export const ADMIN_HEADING = "Admin account";
export const ADMIN_BODY = `Admin accounts can’t be deleted here. Email ${SUPPORT_EMAIL} and we’ll remove your admin access, then delete the account.`;
/** Said after a 409 `admin_account` (a deletion's, or a host request's) moves focus to the admin heading. */
export const ADMIN_REFUSED = "Admin accounts can’t be deleted here.";
/** Step 5's line after the app went to the background with a confirmation held (it's ended, as it could be anyone's). */
export const LEFT_APP_LINE = "You left the app, so confirm it’s you again.";

export const DELETED_TITLE = "Your account is deleted";
export const DELETED_BODY = "We’ve deleted your Sheltüh account and signed you out on every device.";
export const DELETED_TICKETS = "Tickets you’ve bought still work. Use the QR codes in your emails.";
/** The account had Apple and no Apple code went with the deletion: Apple wasn't asked to forget Sheltüh. */
export const DELETED_APPLE =
  "Sheltüh may still be listed under Sign in with Apple in your Apple Account settings. You can remove it there.";
/**
 * Apple's code went with the deletion: the API asks Apple to revoke it after answering, so whether Apple did can't be
 * told here.
 */
export const DELETED_APPLE_ASKED =
  "We’ve asked Apple to remove Sheltüh from Sign in with Apple. If it’s still listed in your Apple Account settings, you can remove it there.";

/** The API refused the deletion outright (a 400, say): nothing changed. Never after a 5xx or no answer. */
export const NOT_DELETED = "Couldn’t delete your account. Nothing was deleted. Try again.";
/** The Apple path failed: another way to confirm (the account has a password). */
export const USE_PASSWORD_INSTEAD = "Use your password instead";
/** The Apple path failed and the account has no password: support deletes it. */
export const APPLE_FALLBACK_SUPPORT = "Still stuck?";
/**
 * No clear answer, and the account may or may not be gone: no answer at all (the deletion may still be going
 * through, even when the account's still there just after), or a check that got none either.
 */
export const MAYBE_DELETED =
  "Couldn’t reach Sheltüh, so we can’t tell whether your account was deleted. Check your connection, then try again.";

/**
 * A 5xx, whose deletion may have gone through (Supabase Auth didn't say it had). Trying again finds out: a deleted
 * account's try is a 401, and Supabase Auth is asked again. Shown with the support email (offersSupport).
 */
export const UNSURE_DELETED = "Something went wrong, so we can’t tell whether your account was deleted. Try again to check, or email us.";

/** A 503 `account_deletion_unavailable` once the screen had loaded. Shown with the support email (offersSupport). */
export const DELETION_UNAVAILABLE = "You can’t delete your account in the app yet, so nothing was deleted. Email us to have it deleted.";

/** The error lines that say to email us: the support email goes under them. */
export function offersSupport(line: string | null): boolean {
  return line === UNSURE_DELETED || line === DELETION_UNAVAILABLE;
}

/** What to say after no clear answer (`status` 0: none at all; else the 5xx it was), the account not known to be gone. */
export function unclearLine(status: number): string {
  return status >= 500 ? UNSURE_DELETED : MAYBE_DELETED;
}

/** Step 5's line after no clear answer, when the confirmation can't be used again. */
export const UNSURE_CONFIRM = "We can’t tell whether your account was deleted. Confirm it’s you again to check.";

/** The error line for a refused deletion that the screen doesn't answer by changing step (429, 503, 400). */
export function deleteFailureLine(error: Pick<AccountDeletionError, "kind" | "retryAfterMs">): string {
  if (error.kind === "rate-limited") {
    if (error.retryAfterMs === null) return "Too many tries. Wait an hour, then try again.";
    const minutes = Math.max(1, Math.ceil(error.retryAfterMs / 60_000));
    return `Too many tries. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  }
  if (error.kind === "try-again") return "Your account was busy with something else, so nothing was deleted. Try again in a few seconds.";
  if (error.kind === "unavailable") return DELETION_UNAVAILABLE;
  return NOT_DELETED;
}

/**
 * When the Apple path fails, the other way this account can confirm on this phone: the password (with Google too when
 * it has it and this phone offers it). Null without a password: support deletes it.
 */
export function passwordFallback(
  providers: readonly string[] | undefined,
  offered: readonly OAuthProvider[],
): { kind: "confirm"; google: boolean; password: true } | null {
  const has = accountProviders(providers);
  if (!has.includes("email")) return null;
  return { kind: "confirm", google: has.includes("google") && offered.includes("google"), password: true };
}

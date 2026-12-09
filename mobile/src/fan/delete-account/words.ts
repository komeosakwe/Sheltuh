import type { AccountDeletionError } from "~/api/account";
import type { OAuthProvider } from "~/auth/social-sign-in";
import { RECENT_SIGN_IN_MINUTES, SUPPORT_EMAIL } from "~/shared";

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
 * The method for an account's `providers` (Supabase's app_metadata.providers; an account without the list is an
 * email account, as every account was before Google and Apple) and what this phone offers (useOfferedProviders).
 */
export function confirmMethodFor(providers: readonly string[] | undefined, offered: readonly OAuthProvider[], platform: string): ConfirmMethod {
  const has = providers && providers.length > 0 ? providers : ["email"];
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
export const SUPPORT_LINK = `Email ${SUPPORT_EMAIL}`;
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;
export const LOAD_FAILED = "Couldn’t load your account";
export const NO_API = "This build has no Sheltüh address to load your account from.";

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

/** The Alert behind "Forgot password?" (§5.6, proposal 1): signs out here, then opens the reset. */
export const RESET_QUESTION = {
  title: "Reset your password?",
  message:
    "We’ll sign you out on this phone and email you a code. Once you’ve set a new password, sign in and come back to Me, then Delete account.",
  confirm: "Sign out and reset",
} as const;

/** Step 5's line, by what's offered. */
export function confirmIntro(method: { google: boolean; password: boolean }): string {
  const then = `You’ll then have ${RECENT_SIGN_IN_MINUTES} minutes.`;
  if (method.google && method.password) return `Sign in with Google or your password to delete your account. ${then}`;
  if (method.google) return `Sign in with Google again to delete your account. ${then}`;
  return `Enter your password to delete your account. ${then}`;
}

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

export function upcomingNote(email: string): string {
  return `They stay valid. Their QR codes were emailed to ${email}. Once your account is deleted you can’t see them in the app, so keep those emails.`;
}

/** The host's section (the request queue isn't built yet: support takes host deletions by email). */
export function hostHeading(name: string | undefined): string {
  return name ? `Your host page: ${name}` : "Your host page";
}
export const HOST_WHY = "Because you host on Sheltüh, we close your account for you. That way ticket buyers, refunds and payouts are looked after first.";
export function hostHow(email: string): string {
  return `Email ${SUPPORT_EMAIL} from ${email} and we’ll close your host page and delete your account. If you have upcoming events with tickets sold, we’ll contact you first about them.`;
}
export const HOST_REFUSED = "This account has a host page, so you can’t delete it yourself.";

export const ADMIN_HEADING = "Admin account";
export const ADMIN_BODY = `Admin accounts can’t be deleted here. Email ${SUPPORT_EMAIL} and we’ll remove your admin access, then delete the account.`;

export const DELETED_TITLE = "Your account is deleted";
export const DELETED_BODY = "We’ve deleted your Sheltüh account and signed you out on every device.";
export const DELETED_TICKETS = "Tickets you’ve bought still work. Use the QR codes in your emails.";
export const DELETED_APPLE =
  "Sheltüh may still be listed under Sign in with Apple in your Apple Account settings. You can remove it there.";

/** The deletion didn't happen, and nothing changed. */
export const NOT_DELETED = "Couldn’t delete your account. Nothing was deleted. Try again.";
/** No answer, and the account is still there (the session is good). */
export const NOT_DELETED_OFFLINE = "Couldn’t reach Sheltüh, so your account wasn’t deleted. Check your connection, then try again.";
/** No answer, and whether the account is still there can't be told. */
export const MAYBE_DELETED =
  "Couldn’t reach Sheltüh, so we can’t tell whether your account was deleted. Check your connection, then try again.";

/** The error line for a refused deletion that the screen doesn't answer by changing step (429, 503, 400, 5xx). */
export function deleteFailureLine(error: Pick<AccountDeletionError, "kind" | "retryAfterMs">): string {
  if (error.kind === "rate-limited") {
    if (error.retryAfterMs === null) return "Too many tries. Wait an hour, then try again.";
    const minutes = Math.max(1, Math.ceil(error.retryAfterMs / 60_000));
    return `Too many tries. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  }
  if (error.kind === "try-again") return "Your account was busy with something else, so nothing was deleted. Try again in a few seconds.";
  return NOT_DELETED;
}

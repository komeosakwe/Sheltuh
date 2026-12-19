import type { MemberErrorKind } from "~/api/member";
import type { MemberAction } from "./member-store";

/**
 * What the sign-in prompt is about: a save or follow, joining a sold-out event's waitlist (app-fan-b4 §5.6), or
 * saying "I'm going" (App v8's Going button).
 */
export type MemberReason = MemberAction | "waitlist" | "going";

/** The sign-in prompt's title. */
export function signInPromptTitle(reason: MemberReason): string {
  switch (reason) {
    case "save":
      return "Sign in to save events";
    case "follow":
      return "Sign in to follow hosts";
    case "waitlist":
      return "Sign in to join the waitlist";
    case "going":
      return "Sign in to say you’re going";
  }
}

/** The line under it. */
export function signInPromptBody(reason: MemberReason): string {
  switch (reason) {
    case "save":
      return "Keep the events you like in Saved, on this phone and on sheltuh.com.au.";
    case "follow":
      return "Follow hosts to keep up with what they put on next.";
    case "waitlist":
      return "We’ll email you if tickets come up for this event.";
    case "going":
      return "Mark the nights you’re going to, so they add to the count.";
  }
}

/**
 * What a settled toggle says (once, by MemberProvider): "Saved", "Removed from Saved", "Following {host}",
 * "Unfollowed {host}" (just "Following" / "Unfollowed" when the host's name isn't known).
 */
export function settledWords(action: MemberAction, on: boolean, name?: string): string {
  if (action === "save") return on ? "Saved" : "Removed from Saved";
  const word = on ? "Following" : "Unfollowed";
  return name ? `${word} ${name}` : word;
}

export const CONFIRM_EMAIL_TO_FOLLOW = "Confirm your email to follow hosts";
export const CONFIRM_EMAIL_TO_SAVE = "Confirm your email to save events";
/** The email gate's titles (docs/design/app-fan-b4.md §5.6): checkout, and the waitlist. */
export const CONFIRM_EMAIL_TO_BUY = "Confirm your email to get tickets";
export const CONFIRM_EMAIL_TO_WAITLIST = "Confirm your email to join the waitlist";
export const SESSION_ENDED = "You’ve been signed out. Sign in again.";
/** A 403's line: its alert offers "Send code" (MemberProvider). */
export const CONFIRM_EMAIL_MESSAGE = "We’ll email you a code. Enter it, then try again.";

/** A toggle that was undone: the alert's title and line. */
export interface FailureWords {
  title: string;
  message: string;
}

/**
 * What an undone save or follow says. `on`: it was a save or a follow (not a removal). `serverMessage`: the API's
 * own words, used for a limit (they carry the number). `signedOut`: a 401 whose session check found it over.
 */
export function failureWords(action: MemberAction, on: boolean, kind: MemberErrorKind, serverMessage: string, signedOut = false): FailureWords {
  const title =
    action === "save" ? (on ? "Couldn’t save the event" : "Couldn’t remove the event") : on ? "Couldn’t follow the host" : "Couldn’t unfollow the host";
  switch (kind) {
    case "signed-out":
      return signedOut ? { title, message: SESSION_ENDED } : { title, message: "Sheltüh couldn’t check your sign-in. Try again." };
    case "unverified":
      return {
        title: action === "follow" ? CONFIRM_EMAIL_TO_FOLLOW : CONFIRM_EMAIL_TO_SAVE,
        message: CONFIRM_EMAIL_MESSAGE,
      };
    case "limit":
      return {
        title,
        message:
          serverMessage ||
          (action === "save" ? "You’ve saved the most events you can. Remove some to save more." : "You’re following the most hosts you can. Unfollow some first."),
      };
    case "rate-limited":
      return { title, message: "Too many tries in a few minutes. Wait a little, then try again." };
    case "not-found":
      return { title, message: action === "save" ? "This event isn’t on Sheltüh any more." : "This host isn’t on Sheltüh any more." };
    case "refused":
      return { title, message: serverMessage || "Sheltüh didn’t accept that. Try again." };
    case "failed":
      return { title, message: serverMessage || "Something went wrong. Try again." };
  }
}

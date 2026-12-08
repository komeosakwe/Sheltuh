/**
 * Account deletion (docs/architecture.md, "Account deletion"), as the API
 * enforces it and as the web page, the app and the privacy policy say it, so
 * the three say the same thing. No imports: the native app shares this file
 * (mobile/shared-modules.json). The day counts in the lists are
 * lib/retention.ts's (tests/account-deletion-copy.test.ts keeps them equal).
 */

/**
 * DELETE /api/me needs this session to have signed in within this many
 * minutes (the access token's `amr` time, which a token refresh keeps): an
 * old session on a shared or stolen device can't delete the account.
 */
export const RECENT_SIGN_IN_MINUTES = 10;

/** What DELETE /api/me must be sent as `confirm`: `{"confirm": "DELETE"}`. */
export const DELETE_ACCOUNT_CONFIRM = "DELETE";

/** What goes, straight away, when a member deletes their account. */
export const DELETED_WITH_ACCOUNT: readonly string[] = [
  "Your sign-in, on every device.",
  "Your profile, profile photo and other photos.",
  "Your messages and conversations (the other person loses them too), and your blocks.",
  "Your saved events, follows, Who's Going and \"I'm going\" taps.",
  "Your waitlist places.",
  "An organiser application with no events.",
];

/** What's kept after a deletion, and for how long. */
export const KEPT_AFTER_DELETION: readonly string[] = [
  "Your orders, with your email and the amounts, as financial records. Organisers no longer see your name or email.",
  "Your tickets still work: their QR codes are in your email.",
  "Your username is held for 30 days so no one else can take it straight away.",
  "Reports by or about you are kept for safety until 2 years after they're resolved, without your account.",
  "A record that the account was deleted (its id and the time, nothing else) for 35 days.",
];

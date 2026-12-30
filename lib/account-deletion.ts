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

/**
 * A host's deletion request (POST /api/me/account-deletion) is answered by
 * support within this many days of being made. A reply, never a deletion by
 * then: a host with events or sales can't be deleted as a member is, and how
 * their page is closed isn't settled. The delete page, the privacy policy,
 * the app and the admins' email (lib/server/admin-review-email.ts) state it.
 */
export const HOST_REPLY_DAYS = 30;

/** Why a host's account isn't simply deleted: said wherever a host asks for it. */
export const SALES_RECORDS_KEPT = "Some records of sales must be kept by law.";

/**
 * Said, in these words and no others, when our support team has to close an
 * account that isn't a host's or an admin's (AccountDeletionState.mode
 * "support", and DELETE /api/me's 409 `needs_support`). It never says why.
 */
export const SUPPORT_CLOSES_ACCOUNT =
  "We need to close this account for you. Email support@sheltuh.com.au from the address on your account.";

/** What DELETE /api/me must be sent as `confirm`: `{"confirm": "DELETE"}`. */
export const DELETE_ACCOUNT_CONFIRM = "DELETE";

/**
 * deletedWithAccount's last line. A host's account (support's to close, with its host page) leaves it out: what
 * happens to the host page is HOST_KEPT_ITEM.
 */
export const ORGANISER_APPLICATION_ITEM = "An organiser application with no events.";

/** Host mode only (AccountDeletionState.mode "host"), after keptAfterDeletion: the host page, which support replies about. */
export const HOST_KEPT_ITEM = `Your host page, events and payout account, until we’ve replied to you about closing them. ${SALES_RECORDS_KEPT}`;

/**
 * Deleting the Who's Going profile is not deleting the account: Settings, the delete page and the app say which
 * does what (docs/design/account-deletion.md §5.1).
 */
export const PROFILE_VS_ACCOUNT = {
  profile: "Removes your Who’s Going profile and conversations. Your account, tickets and saves stay.",
  account: "Deletes your whole Sheltüh account and signs you out everywhere. Tickets you’ve bought still work from your emails.",
} as const;

/**
 * What goes, straight away, when a member deletes their account.
 * `withdrawsBuyerDetails` is AccountDeletionState's: whether the account's
 * email is confirmed, so that the deletion also reaches what was done with
 * that exact address (not a Gmail dot or +tag variant of it, nor any other
 * address the person uses).
 */
export function deletedWithAccount(withdrawsBuyerDetails: boolean): readonly string[] {
  return [
    "Your sign-in, on every device.",
    "Your profile, profile photo and other photos.",
    "Your messages and conversations (the other person loses them too), and your blocks.",
    "Your saved events, follows, Who’s Going and “I’m going” taps.",
    withdrawsBuyerDetails ? "Waitlist places joined with this account or its email." : "Waitlist places joined with this account.",
    ORGANISER_APPLICATION_ITEM,
  ];
}

/**
 * What goes once support has closed a host's account (a host's request, POST
 * /api/me/account-deletion): deletedWithAccount without the organiser
 * application line (what happens to a host's page is HOST_KEPT_ITEM).
 */
export function deletedWithHostAccount(withdrawsBuyerDetails: boolean): readonly string[] {
  return deletedWithAccount(withdrawsBuyerDetails).filter((item) => item !== ORGANISER_APPLICATION_ITEM);
}

/** What's kept after a deletion, and for how long (`withdrawsBuyerDetails`: as deletedWithAccount). */
export function keptAfterDeletion(withdrawsBuyerDetails: boolean): readonly string[] {
  return [
    ...(withdrawsBuyerDetails
      ? [
          "Orders bought with this account’s email, with the email and the amounts, as financial records. Organisers no longer see your name or email on them.",
          "Orders bought with another email address keep your name and email for their organisers. Our support team can withdraw them for each address you ask about.",
        ]
      : [
          "Your orders, with the email and the amounts, as financial records.",
          "Your email isn’t confirmed, so organisers still see your name and email on orders bought with it. Confirm your email before deleting your account, or ask our support team to withdraw them.",
        ]),
    "Tickets passed on that were accepted, by you or from you, keep both people’s names and emails with the order.",
    "If we invited you to make an account, the email we invited is kept for up to 90 days after the invite was used or ran out.",
    "Your tickets still work: their QR codes are in your email.",
    "Your username is held for 30 days so no one else can take it straight away.",
    "Reports by or about you are kept for safety until 2 years after they’re resolved, without your account.",
    "A record that the account was deleted (its id and the time, nothing else) for 35 days.",
  ];
}

/** deletedWithAccount for a confirmed email, the usual case (the privacy policy's wording). */
export const DELETED_WITH_ACCOUNT: readonly string[] = deletedWithAccount(true);

/** keptAfterDeletion for a confirmed email, the usual case (the privacy policy's wording). */
export const KEPT_AFTER_DELETION: readonly string[] = keptAfterDeletion(true);

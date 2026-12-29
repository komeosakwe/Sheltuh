/**
 * Settings and Profile are flat (the owner's picture, Dec 2026): one reading column (672) of sections, each under a 1px
 * border/subtle line, with no boxes. Plain strings, so a loading.tsx can use them too.
 */
export const SETTINGS_COLUMN = "flex w-full max-w-2xl min-w-0 flex-col";
export const settingsSectionClass = "flex min-w-0 flex-col gap-2 border-t border-surface-border pt-4 pb-6";

/**
 * The account pages' title blocks (AccountPageHead), shared by each page and its loading.tsx, so the
 * title is already in place while the page loads and doesn't move when it arrives.
 */
export const SETTINGS_HEAD = { title: "Settings", intro: "Your profile, privacy and sign-in.", regularIntro: true } as const;
export const MY_TICKETS_HEAD = { title: "My tickets", intro: "Tickets you’ve bought or been sent." } as const;
export const SAVED_HEAD = { title: "Saved", intro: "Events you’ve saved for later." } as const;

/** /account/delete signed out (the Google Play deletion URL) and in the demo: the public explainer. */
export const DELETE_PUBLIC_HEAD = {
  title: "Delete your Sheltüh account",
  intro: "How to delete your account, and what happens to your information.",
} as const;
/** /account/delete signed in, in every state but deleted. */
export const DELETE_HEAD = { title: "Delete your account", intro: "What’s deleted, what’s kept, and how to do it." } as const;

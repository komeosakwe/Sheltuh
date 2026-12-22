/**
 * The account pages' title blocks (AccountPageHead), shared by each page and its loading.tsx, so the
 * title is already in place while the page loads and doesn't move when it arrives.
 */
export const SETTINGS_HEAD = { title: "Settings", intro: "Your profile, privacy and sign-in.", tall: true } as const;
export const MY_TICKETS_HEAD = { title: "My tickets", intro: "Tickets you’ve bought or been sent." } as const;
export const SAVED_HEAD = { title: "Saved", intro: "Events you’ve saved for later." } as const;

/** /account/delete signed out (the Google Play deletion URL) and in the demo: the public explainer. */
export const DELETE_PUBLIC_HEAD = {
  title: "Delete your Sheltüh account",
  intro: "How to delete your account in the Sheltüh app or on sheltuh.com.au, and what happens to your information.",
} as const;
/** /account/delete signed in, in every state but deleted. */
export const DELETE_HEAD = { title: "Delete your account", intro: "What’s deleted, what’s kept, and how to do it." } as const;

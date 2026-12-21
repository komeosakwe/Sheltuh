/**
 * The weekly "what's on" email's consent wording (docs/architecture.md,
 * "Weekly email (beehiiv)"). Browser-safe: the sign-up forms, the footer and
 * Settings show `label` and `hint` from here, and the API stores `text` with
 * every opt-in (private.newsletter_consents), so what's on record is exactly
 * what the person saw.
 *
 * Append-only. Never edit or remove an entry once it has shipped: consent
 * rows name their version, and the version must keep meaning the words it
 * was given with. To change the wording, add a new version (`<source>-YYYY-MM`)
 * and point NEWSLETTER_CURRENT_VERSIONS at it; the old one stays here, and
 * the API keeps accepting it (a page cached before the change still sends it).
 */

/** Where an opt-in or opt-out came from (the database's `source` check). */
export type NewsletterSource = "web_signup" | "footer" | "app_signup" | "settings" | "support";

/** One version of the wording, as shown and as stored. */
export interface NewsletterConsentWording {
  readonly source: Exclude<NewsletterSource, "support">;
  /** The tick box's or switch's label. */
  readonly label: string;
  /** The line under it. */
  readonly hint: string;
  /** What's stored with the opt-in: the label and the hint, as shown. */
  readonly text: string;
}

const LABEL = "Send me what's on each week";
const HINT = "One email a week. Unsubscribe any time.";

function wording(source: NewsletterConsentWording["source"], label: string, hint: string): NewsletterConsentWording {
  return Object.freeze({ source, label, hint, text: `${label}. ${hint}` });
}

/** Every version ever shipped, by version id. Append only. */
export const NEWSLETTER_CONSENTS: Readonly<Record<string, NewsletterConsentWording>> = Object.freeze({
  "web_signup-2026-12": wording("web_signup", LABEL, HINT),
  "app_signup-2026-12": wording("app_signup", LABEL, HINT),
  "footer-2026-12": wording("footer", LABEL, HINT),
  "settings-2026-12": wording("settings", LABEL, HINT),
});

/** The version each surface shows now. */
export const NEWSLETTER_CURRENT_VERSIONS = Object.freeze({
  web_signup: "web_signup-2026-12",
  app_signup: "app_signup-2026-12",
  footer: "footer-2026-12",
  settings: "settings-2026-12",
} as const satisfies Record<NewsletterConsentWording["source"], string>);

/** The wording of `version`, or undefined for anything that isn't one of ours. */
export function newsletterConsent(version: unknown): NewsletterConsentWording | undefined {
  if (typeof version !== "string" || !Object.prototype.hasOwnProperty.call(NEWSLETTER_CONSENTS, version)) return undefined;
  return NEWSLETTER_CONSENTS[version];
}

/** The footer form's versions: the only ones POST /api/newsletter/subscribe takes (double opt-in by email). */
export function isFooterConsentVersion(version: unknown): version is string {
  return newsletterConsent(version)?.source === "footer";
}

/**
 * Versions a signed-in, verified account may opt in with (PUT
 * /api/me/newsletter): sign-up on the web or in the app, and Settings. Never
 * the footer's: that one is confirmed by email.
 */
export function isSignedInConsentVersion(version: unknown): version is string {
  const source = newsletterConsent(version)?.source;
  return source === "web_signup" || source === "app_signup" || source === "settings";
}

/** The current wording for a surface (what to show). */
export function currentNewsletterConsent(source: NewsletterConsentWording["source"]): { version: string } & NewsletterConsentWording {
  const version = NEWSLETTER_CURRENT_VERSIONS[source];
  return { version, ...NEWSLETTER_CONSENTS[version] };
}

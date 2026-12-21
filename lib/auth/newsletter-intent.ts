import { isSignedInConsentVersion } from "@/lib/newsletter";

/**
 * The sign-up form's "Send me what's on each week" tick, carried to the
 * verify step (docs/architecture.md, "Weekly email (beehiiv)"). The account
 * can't opt in until its email is verified, so components/auth/SignupForm.tsx
 * notes the tick here and components/auth/VerifyForm.tsx acts on it once the
 * code is confirmed (PUT /api/me/newsletter, for the account's own verified
 * address only).
 *
 * In sessionStorage (this tab only, gone when it closes), never in the URL or
 * Supabase's user_metadata. Read once: whoever reads it clears it. It counts
 * only for the address it was ticked for, and for 24 hours.
 */

const KEY = "sheltuh:newsletter-intent";

/** How long a tick stays good for: a code confirmed later than this opts in to nothing. */
export const NEWSLETTER_INTENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** What's stored: the address it was ticked for, the consent version shown, and when (ms since the epoch). */
export interface NewsletterIntent {
  email: string;
  version: string;
  at: number;
}

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * This tab's storage, or null where the browser refuses it (storage turned
 * off, some private modes throw on access). Without it the tick is simply not
 * carried over: the person can still turn the email on in Settings.
 */
function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    console.warn("Weekly email: this browser's session storage isn't available, so the sign-up tick isn't kept.");
    return null;
  }
}

function parse(raw: string | null): NewsletterIntent | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { email, version, at } = value as Record<string, unknown>;
    if (typeof email !== "string" || typeof version !== "string" || typeof at !== "number") return null;
    return { email, version, at };
  } catch {
    // Not ours, or damaged: treated as no tick.
    return null;
  }
}

/** A ticked sign-up for `email`, with the version of the wording it showed. */
export function rememberNewsletterIntent(email: string, version: string, now: number = Date.now()): void {
  const intent: NewsletterIntent = { email: email.trim(), version, at: now };
  try {
    storage()?.setItem(KEY, JSON.stringify(intent));
  } catch {
    console.warn("Weekly email: the sign-up tick couldn't be kept in this browser.");
  }
}

/** An unticked sign-up (or one that's been acted on): no opt-in is carried over. */
export function forgetNewsletterIntent(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    console.warn("Weekly email: the sign-up tick couldn't be cleared in this browser.");
  }
}

/**
 * The consent version to opt `email` in with, if this tab's sign-up was
 * ticked for that address (ignoring case) under 24 hours ago with a version a
 * signed-in account may use; otherwise null. Clears the tick either way.
 */
export function takeNewsletterIntent(email: string, now: number = Date.now()): string | null {
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(KEY) ?? null;
  } catch {
    console.warn("Weekly email: the sign-up tick couldn't be read in this browser.");
  }
  forgetNewsletterIntent();
  const intent = parse(raw);
  if (!intent || !sameEmail(intent.email, email)) return null;
  const age = now - intent.at;
  if (age < 0 || age >= NEWSLETTER_INTENT_MAX_AGE_MS) return null;
  return isSignedInConsentVersion(intent.version) ? intent.version : null;
}

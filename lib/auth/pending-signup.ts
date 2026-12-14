/**
 * The sign-up email's Verify email button works only in the browser that signed up (security review: anyone can
 * sign up someone else's address with their own password, and one tap on "Confirm your email" would hand them a
 * confirmed account that sees that address's ticket orders). SignupForm leaves a marker here: a SHA-256 of the
 * lower-cased address (never the address itself) and when. /verify offers the button only while a fresh marker is
 * here, and after confirming checks that the confirmed address is the marked one. Elsewhere it's the code form.
 * Storage that can't be used (private mode, blocked) just means the code form.
 */
const KEY = "sheltuh.pendingSignup";

/** A little longer than a code lasts (lib/auth/code-expiry.ts), in case Supabase's own expiry is longer. */
const FRESH_MS = 60 * 60 * 1000;

async function addressHash(email: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase()));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

function read(): { h: string; at: number } | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (value && typeof value === "object" && typeof (value as { h?: unknown }).h === "string" && typeof (value as { at?: unknown }).at === "number") {
      return value as { h: string; at: number };
    }
  } catch {
    // Unreadable or blocked: no marker.
  }
  return null;
}

/** After a sign-up that sent a code: this browser signed `email` up, now. */
export async function rememberPendingSignup(email: string, now: number = Date.now()): Promise<void> {
  try {
    localStorage.setItem(KEY, JSON.stringify({ h: await addressHash(email), at: now }));
  } catch {
    // No storage (or no crypto.subtle): the link falls back to the code form.
  }
}

/** Whether this browser signed someone up within the last hour. */
export function hasFreshPendingSignup(now: number = Date.now()): boolean {
  const marker = read();
  return marker !== null && now - marker.at >= 0 && now - marker.at < FRESH_MS;
}

/** Whether `email` is the address this browser signed up (freshly). */
export async function isPendingSignupFor(email: string, now: number = Date.now()): Promise<boolean> {
  const marker = read();
  if (!marker || !hasFreshPendingSignup(now)) return false;
  try {
    return marker.h === (await addressHash(email));
  } catch {
    return false;
  }
}

export function clearPendingSignup(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

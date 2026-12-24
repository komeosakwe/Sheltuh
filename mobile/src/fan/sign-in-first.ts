import type { Href } from "expo-router";
import type { AuthState } from "~/auth/AuthProvider";

/**
 * Sign-in first (App v8's note on A1: "No browsing without an account"). The fan side's screens show only to an
 * account: signed in, or signed in but offline (the session is kept, the network isn't there). Signed out, or while
 * the sign-in is still being read, only A1 Welcome and the account screens (src/app/(fan)/_layout.tsx).
 */
export function canBrowse(status: AuthState["status"]): boolean {
  return status === "signed-in" || status === "offline";
}

/** Whether the fan side's screens are open right now (set by the fan layout as the sign-in changes). */
let gateOpen = false;
/** A link that came in while they were shut: opened once an account is in. */
let pending: string | null = null;

export function setGateOpen(open: boolean): void {
  gateOpen = open;
}

/**
 * Every link that opens the app (src/app/+native-intent.tsx), already through the allowlist: one that came while
 * the screens are shut (signed out, or the sign-in not read yet at launch) is kept, the newest only, for after the
 * sign-in. Scene ("/") needs keeping: it's where a sign-in lands anyway.
 */
export function notePendingLink(path: string): void {
  if (!gateOpen && path !== "/") pending = path;
}

/**
 * The kept link, once: the fan layout opens it as the screens open. It's a path the allowlist made (an event, its
 * seat picker or a host page, src/fan/deep-link.ts), so it's one of the app's routes.
 */
export function takePendingLink(): Href | null {
  const link = pending;
  pending = null;
  return link === null ? null : (link as Href);
}

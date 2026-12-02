"use client";

import { useCallback, useRef, useState } from "react";
import { SessionAlreadyEndedError, SignOutEverywhereError, type AuthContextValue } from "./AuthContext";
import { beginSignOutAttempt, showSignOutNotice, useLatestSignOutAttempt } from "./sign-out-notice";

/** Anything else going wrong (not expected: `signOut()` rejects with SignOutEverywhereError or SessionAlreadyEndedError). */
export const SIGN_OUT_FAILED = "Couldn’t sign out. Try again.";

export interface SignOutEverywhere {
  /** Signs out everywhere (`auth.signOut()`), then calls `onSignedOut`; a press while one is under way does nothing. */
  signOut: () => Promise<void>;
  /**
   * "Sign out of this device only" (`auth.signOutThisDevice`, for the account whose sign-out failed), then
   * `onSignedOut`: offered with `error`.
   */
  signOutThisDevice: () => Promise<void>;
  /** Under way: the button says so. */
  pending: boolean;
  /** Why the last try failed, the person still signed in, for the button's surroundings to show; null otherwise. */
  error: string | null;
  /** Puts `error` away. The same function on every render (AccountMenu's effect depends on it). */
  dismiss: () => void;
}

/**
 * The person's own Sign out / Log out button (the avatar menu, the account
 * and organiser sidebars, Settings): ends every session of the account
 * (AuthContext's `signOut()`, "global"), then `onSignedOut` (e.g. going home).
 *
 * - It fails, still signed in (SignOutEverywhereError, or anything
 *   unexpected): `error` says so, for the button's surroundings to show with
 *   role="alert" and "Sign out of this device only" (`signOutThisDevice`);
 *   pressing it again tries again. With `notice` (the organiser rail, too
 *   narrow for words) it's said in the page's sign-out notice instead. Only
 *   the latest attempt's failure shows: pressing another Sign out / Log out
 *   button (the sidebar, then Settings) takes this one's words away, and an
 *   earlier attempt failing after that doesn't put up the page's notice. The
 *   failure is the account's that pressed it: it goes once another account
 *   is signed in here, and "Sign out of this device only" never signs that
 *   other account out (AuthContext's `signOutThisDevice(account)`).
 * - This browser's session had already ended (SessionAlreadyEndedError): the
 *   person is now signed out here, so the button's surroundings are gone;
 *   the page's sign-out notice (components/auth/SignOutNotice.tsx) says it,
 *   and `onSignedOut` isn't called (the page they're on shows signed out,
 *   with its way to sign in again).
 */
export function useSignOutEverywhere(
  auth: Pick<AuthContextValue, "signOut" | "signOutThisDevice" | "userId">,
  onSignedOut: () => void,
  { notice = false }: { notice?: boolean } = {},
): SignOutEverywhere {
  const [pending, setPending] = useState(false);
  // This button's last failure, with the attempt and account it belongs to: shown only while that's the latest
  // attempt and that account is the one signed in here.
  const [failure, setFailure] = useState<{ attempt: number; text: string; account: string | undefined } | null>(null);
  const latest = useLatestSignOutAttempt();
  const running = useRef(false);
  const dismiss = useCallback(() => setFailure(null), []);
  // Another account is signed in here now (another tab): this account's failure is put away, not just hidden.
  if (failure !== null && failure.account !== auth.userId) setFailure(null);

  /** "Sign out of this device only", for `account` (whose sign-out failed). */
  async function endThisDevice(account: string | undefined) {
    const mine = beginSignOutAttempt();
    try {
      await auth.signOutThisDevice(account);
    } catch {
      setFailure({ attempt: mine, text: SIGN_OUT_FAILED, account });
      return;
    }
    onSignedOut();
  }

  async function signOut() {
    if (running.current) return;
    running.current = true;
    // The account signing out: its failure, and its "Sign out of this device only", are for it alone.
    const account = auth.userId;
    // Where focus was (the button): the page's notice gives it back on Dismiss.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const mine = beginSignOutAttempt();
    setPending(true);
    try {
      await auth.signOut();
    } catch (err) {
      if (err instanceof SessionAlreadyEndedError) {
        showSignOutNotice(mine, { kind: "already-ended", text: err.message, opener });
        return;
      }
      const text = err instanceof SignOutEverywhereError ? err.message : SIGN_OUT_FAILED;
      if (notice) {
        showSignOutNotice(mine, { kind: "still-signed-in", text, account, thisDeviceOnly: () => void endThisDevice(account), opener });
      } else {
        setFailure({ attempt: mine, text, account });
      }
      return;
    } finally {
      running.current = false;
      setPending(false);
    }
    onSignedOut();
  }

  const error = failure && failure.attempt === latest ? failure.text : null;
  const signOutThisDevice = () => endThisDevice(failure ? failure.account : auth.userId);
  return { signOut, signOutThisDevice, pending, error, dismiss };
}

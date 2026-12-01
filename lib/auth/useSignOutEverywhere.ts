"use client";

import { useCallback, useRef, useState } from "react";
import { SignOutEverywhereError, type AuthContextValue } from "./AuthContext";

/** Anything else going wrong (not expected: `signOut()` rejects with SignOutEverywhereError). */
const SIGN_OUT_FAILED = "Couldn’t sign out. Try again.";

export interface SignOutEverywhere {
  /** Signs out everywhere (`auth.signOut()`), then calls `onSignedOut`; a second press while one is under way does nothing. */
  signOut: () => Promise<void>;
  /** Under way: the button says so. */
  pending: boolean;
  /** Why the last try failed (the person is still signed in), for the page to show; null otherwise. */
  error: string | null;
  /** Puts `error` away (a notice's Dismiss). */
  dismiss: () => void;
}

/**
 * The person's own Sign out / Log out button (the avatar menu, the account
 * and organiser sidebars, Settings): ends every session of the account
 * (AuthContext's `signOut()`, "global"). When that fails the person is still
 * signed in, everywhere: `error` says so, for the button's surroundings to
 * show (with role="alert"), and nothing else happens; pressing it again
 * tries again. On success, `onSignedOut` (e.g. going home).
 */
export function useSignOutEverywhere(signOut: AuthContextValue["signOut"], onSignedOut: () => void): SignOutEverywhere {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError(null);
    try {
      await signOut();
    } catch (err) {
      setError(err instanceof SignOutEverywhereError ? err.message : SIGN_OUT_FAILED);
      return;
    } finally {
      running.current = false;
      setPending(false);
    }
    onSignedOut();
  }, [signOut, onSignedOut]);

  const dismiss = useCallback(() => setError(null), []);
  return { signOut: run, pending, error, dismiss };
}
